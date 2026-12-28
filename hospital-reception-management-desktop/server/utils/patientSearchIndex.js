/**
 * Patient search index — a compact in-memory list of what people search for, built once and then kept
 * up to date from the database's change feed (the same idea as the "Everything" file search tool).
 *
 *   • It holds ONLY the searchable fields (name, father/husband, patient ID, phone, CNIC, card, district
 *     and the registration time), lower-cased, one line per patient, in ONE big Buffer. 80 lakh patients
 *     are a few hundred MB, outside the JS heap.
 *   • A search is a native Buffer.indexOf over that list, so it does not depend on PouchDB map/reduce
 *     views. Those views take hours to build at 80 lakh patients and block the server while they do.
 *   • The first build reads every patient once (in small pages, so the server keeps answering). After
 *     that the list is saved to disk; a restart loads it in seconds and only replays the changes made
 *     since. Edits and deletions made after the snapshot live in a small "delta" and are merged back
 *     into the big list when the delta grows.
 *
 * It is OFF until `enable()` is called (tests and tools keep using the old views).
 */
const fs = require("fs");
const path = require("path");

const FIELD = { name: 0, father: 1, patientId: 2, phone: 3, cnic: 4, card: 5, district: 6, phoneDigits: 7, cnicDigits: 8 };
const UNDASHED_AT = 9;   // field 9 + n is the dash-free copy of field n (n = 0..5)
const SEP = "\x1f";            // between fields of one patient (cannot appear in typed text)
const EOL = "\n";              // end of one patient
const VERSION = 2;           // 2: lines carry a dash-free copy of their text, so a dash typed or missed never stops a match
const PAGE = 2000;             // patients read per request while building
const DELTA_LIMIT = 20000;     // merge the delta back into the big list past this many entries
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;

const lower = (v) => `${v === undefined || v === null ? "" : v}`.toLowerCase().replace(/[\x1f\n\r]/g, " ").trim();
const digits = (v) => `${v || ""}`.replace(/\D/g, "");
const ownerOf = (doc) => doc.admin || doc.createdBy || "";

/** One patient → [line text, createdAt ms]. Field order: name, father, patient_id, phone, cnic, card, district, phoneDigits. */
/** The same text with every dash removed ("thq-kh-aaa-0003" -> "thqkhaaa0003"). Empty when there was no dash to remove. */
const undashed = (text) => { const t = String(text); return t.indexOf("-") < 0 ? "" : t.replace(/-/g, ""); };
/** A search word without dashes, so "AAA-0003", "AAA0003" and "A-AA-00-03" are all the same search. */
const flatWord = (w) => String(w).replace(/-/g, "");

const lineOf = (doc) => {
  const parts = [lower(doc.name), lower(doc.fatherHusbandName), lower(doc.patient_id), lower(doc.phone), lower(doc.cnic), lower(doc.cardNumber),
    lower(doc.location && doc.location.district), digits(doc.phone), digits(doc.cnic)];     // last two: so "03001234567" / a bare CNIC number are found too
  // Then each of the first six fields again with its dashes taken out (empty when it has none), in the same order: a dash typed
  // or left out never hides a patient ("aaa0003" finds "thq-kh-aaa-0003"; "hc1001" finds "hc-1001"). Kept per field so a search
  // limited to name and patient ID still only looks at those.
  for (let i = 0; i < 6; i += 1) parts.push(undashed(parts[i]));
  return parts.join(SEP) + SEP + EOL;
};
const createdMs = (doc) => { const t = doc.createdAt ? Date.parse(doc.createdAt) : NaN; return Number.isFinite(t) ? t : 0; };
const searchable = (doc) => !!(doc && !doc._deleted && doc.patient_id && ownerOf(doc) && !`${doc._id}`.startsWith("_design/"));

/**
 * Parse the numbered fields back out of a line: [name, father, patient_id, phone, cnic, card, district, phoneDigits, cnicDigits, then the dash-free copy of fields 0-5].
 */
const fieldsOf = (line) => line.split(SEP);

class PatientSearchIndex {
  /**
   * @param {object} opts
   * @param {object} opts.db        the patients PouchDB
   * @param {string} [opts.file]    snapshot file path (no snapshot when omitted)
   * @param {function} [opts.log]
   */
  constructor({ db, file, log = console.log }) {
    this.db = db; this.file = file; this.log = log;
    this.state = "idle";              // idle | loading | building | ready | error
    this.error = null;
    this.built = 0; this.expected = 0;
    this.lines = Buffer.alloc(0);     // the big list (immutable between merges)
    this.lineStart = new Uint32Array(0);   // byte offset of each line
    this.ids = [];                    // doc id per line (array of strings; compact enough at snapshot-time, see _rebuildIds)
    this.owners = [""];               // owner table
    this.ownerOf = new Uint8Array(0); // owner table index per line
    this.created = new Float64Array(0);
    this.count = 0;
    this.changed = new Map();         // doc id -> { owner, line, created } | null (deleted); overrides the big list
    this._changes = null; this._timer = null; this._dirty = false; this._lastSeq = 0;
  }

  /** @returns {{state:string, built:number, expected:number, percent:number, error:?string}} */
  status() {
    const percent = this.state === "ready" ? 100 : this.expected ? Math.min(99, Math.floor((this.built / this.expected) * 100)) : 0;
    return { state: this.state, built: this.built, expected: this.expected, percent, error: this.error, patients: this.count + this._deltaAdds() };
  }
  isReady() { return this.state === "ready"; }
  _deltaAdds() { let n = 0; for (const v of this.changed.values()) if (v) n += 1; return n; }

  // ---------------------------------------------------------------- start / build

  async start() {
    if (this.state === "loading" || this.state === "building" || this.state === "ready") return;
    try {
      this.state = "loading";
      const loaded = await this._loadSnapshot();
      const info = await this.db.info();
      if (loaded) {
        this.log(`[PatientIndex] snapshot loaded: ${this.count.toLocaleString()} patients, replaying changes since ${this._lastSeq}`);
        await this._catchUp(this._lastSeq);
      } else {
        this.state = "building";
        this.expected = Math.max(0, (info.doc_count || 0) - 1);
        const startSeq = info.update_seq;
        await this._buildFromScratch();
        this._lastSeq = startSeq;
        await this._catchUp(startSeq);                 // anything written while we were reading
        await this._saveSnapshot();
      }
      this.state = "ready";
      this._follow();
      this._timer = setInterval(() => { if (this._dirty) this._saveSnapshot().catch((e) => this.log(`[PatientIndex] snapshot failed: ${e.message}`)); }, SNAPSHOT_EVERY_MS);
      if (this._timer.unref) this._timer.unref();
      this.log(`[PatientIndex] ready: ${this.count.toLocaleString()} patients`);
    } catch (e) {
      this.state = "error"; this.error = e.message;
      this.log(`[PatientIndex] failed: ${e.stack || e.message}`);
    }
  }

  stop() {
    if (this._changes) { try { this._changes.cancel(); } catch (e) { /* already closed */ } this._changes = null; }
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }

  /** Read every patient once, page by page, and make the big list. */
  async _buildFromScratch() {
    // Lines are written straight into big 32 MB staging buffers (never one small Buffer per patient).
    const STAGE = 32 * 1024 * 1024;
    const chunks = []; let stage = Buffer.allocUnsafe(STAGE); let used = 0;
    const starts = []; const ids = []; const ownerIdx = []; const created = [];
    const ownerTable = new Map([["", 0]]); let offset = 0; let startkey;
    for (;;) {
      const page = await this.db.allDocs({ include_docs: true, limit: PAGE, ...(startkey !== undefined ? { startkey, skip: 1 } : {}) });
      if (!page.rows.length) break;
      for (const r of page.rows) {
        const doc = r.doc;
        if (!searchable(doc)) continue;
        const text = lineOf(doc);
        const need = Buffer.byteLength(text, "utf8");
        if (used + need > STAGE) { chunks.push(stage.subarray(0, used)); stage = Buffer.allocUnsafe(Math.max(STAGE, need)); used = 0; }
        stage.write(text, used, "utf8"); used += need;
        starts.push(offset); offset += need;
        ids.push(doc._id); created.push(createdMs(doc));
        const owner = ownerOf(doc);
        if (!ownerTable.has(owner)) { if (ownerTable.size >= 255) throw new Error("more than 255 owners"); ownerTable.set(owner, ownerTable.size); }
        ownerIdx.push(ownerTable.get(owner));
      }
      startkey = page.rows[page.rows.length - 1].id;
      this.built += page.rows.length;
      await new Promise((resolve) => setImmediate(resolve));       // let other requests through
    }
    chunks.push(stage.subarray(0, used));
    this.lines = Buffer.concat(chunks); this.lineStart = Uint32Array.from(starts); this.ids = ids;
    this.owners = [...ownerTable.keys()]; this.ownerOf = Uint8Array.from(ownerIdx); this.created = Float64Array.from(created); this.count = ids.length;
    this.built = this.expected = Math.max(this.expected, this.count);
  }

  /** Apply every change after `since` to the delta (idempotent: the newest version of a doc wins). */
  async _catchUp(since) {
    let seq = since;
    for (;;) {
      const res = await this.db.changes({ since: seq, include_docs: true, limit: PAGE });
      for (const c of res.results) this._apply(c);
      seq = res.last_seq;
      if (res.results.length < PAGE) break;
      await new Promise((resolve) => setImmediate(resolve));
    }
    this._lastSeq = seq;
  }

  _follow() {
    this._changes = this.db.changes({ since: this._lastSeq, live: true, include_docs: true })
      .on("change", (c) => { this._apply(c); this._lastSeq = c.seq; })
      .on("error", (e) => this.log(`[PatientIndex] change feed error: ${e && e.message}`));
  }

  _apply(change) {
    const doc = change.doc;
    if (!doc || `${change.id}`.startsWith("_design/")) return;
    this._dirty = true;
    if (change.deleted || doc._deleted || !searchable(doc)) this.changed.set(change.id, null);
    else this.changed.set(change.id, { owner: ownerOf(doc), line: lineOf(doc), created: createdMs(doc) });
    if (this.changed.size > DELTA_LIMIT && this.state === "ready") this._merge();
  }

  /** Fold the delta into the big list (one pass over the list; rare). */
  _merge() {
    // Which existing lines survive (not edited / deleted since the snapshot)?
    const keep = new Uint8Array(this.count); let kept = 0; let keptBytes = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.changed.has(this.ids[i])) continue;
      keep[i] = 1; kept += 1;
      keptBytes += (i + 1 < this.count ? this.lineStart[i + 1] : this.lines.length) - this.lineStart[i];
    }
    const adds = []; let addBytes = 0;
    for (const [id, v] of this.changed) if (v) { const b = Buffer.from(v.line, "utf8"); adds.push({ id, v, b }); addBytes += b.length; }
    const total = kept + adds.length;
    const lines = Buffer.allocUnsafe(keptBytes + addBytes); const starts = new Uint32Array(total); const ownerIdx = new Uint8Array(total);
    const created = new Float64Array(total); const ids = new Array(total);
    const ownerTable = new Map(this.owners.map((o, i) => [o, i]));
    let n = 0; let off = 0;
    for (let i = 0; i < this.count; i++) {                    // copy the surviving lines, one run at a time
      if (!keep[i]) continue;
      let j = i; while (j + 1 < this.count && keep[j + 1]) j += 1;
      const from = this.lineStart[i]; const to = j + 1 < this.count ? this.lineStart[j + 1] : this.lines.length;
      this.lines.copy(lines, off, from, to);
      for (let k = i; k <= j; k++) { starts[n] = off + (this.lineStart[k] - from); ownerIdx[n] = this.ownerOf[k]; created[n] = this.created[k]; ids[n] = this.ids[k]; n += 1; }
      off += to - from; i = j;
    }
    for (const a of adds) {
      a.b.copy(lines, off); starts[n] = off; off += a.b.length;
      if (!ownerTable.has(a.v.owner)) ownerTable.set(a.v.owner, ownerTable.size);
      ownerIdx[n] = ownerTable.get(a.v.owner); created[n] = a.v.created; ids[n] = a.id; n += 1;
    }
    this.lines = lines; this.lineStart = starts; this.ownerOf = ownerIdx; this.created = created; this.ids = ids;
    this.owners = [...ownerTable.keys()]; this.count = total; this.changed = new Map(); this._dirty = true;
  }

  // ---------------------------------------------------------------- queries

  _ownerIndex(owner) { return this.owners.indexOf(owner); }

  /** Which line (index) holds byte position `pos`? */
  _lineAt(pos) {
    let lo = 0; let hi = this.count - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.lineStart[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  }
  _lineText(i) {
    const end = i + 1 < this.count ? this.lineStart[i + 1] : this.lines.length;
    return this.lines.toString("utf8", this.lineStart[i], end);
  }

  /**
   * Patients whose searchable text contains EVERY term (case-insensitive substring), newest first.
   * @param {string} owner
   * @param {string[]} terms   already lower-cased words
   * @param {number} cap       stop after this many matches
   * @returns {{ ids: string[], capped: boolean }}
   */
  search(owner, terms, cap = 200, fields = null) {
    this._assertReady();
    // Dashes never matter: "aaa0003" and "aaa-0003" are the same search (the line also holds a dash-free copy of its text).
    const words = terms.map((t) => flatWord(lower(t))).filter(Boolean);
    if (!words.length) return { ids: [], capped: false };
    const longest = [...words].sort((a, b) => b.length - a.length)[0];
    const needle = Buffer.from(longest, "utf8");
    const oi = this._ownerIndex(owner);
    const hits = []; let capped = false;
    // `fields` (e.g. FIELD.name, FIELD.patientId) limits WHERE the words may match; null = every searchable field.
    const matches = fields
      ? (text) => { const f = fieldsOf(text); const hay = fields.map((i) => f[i] + (i < 6 ? " " + (f[UNDASHED_AT + i] || "") : "")).join(" "); return words.every((w) => hay.includes(w)); }
      : (text) => words.every((w) => text.includes(w));

    // 1. the big list — walk matches of the longest word with a native search.
    if (oi >= 0) {
      let from = 0; let lastLine = -1;
      while (from < this.lines.length) {
        const pos = this.lines.indexOf(needle, from);
        if (pos < 0) break;
        const i = this._lineAt(pos);
        from = (i + 1 < this.count ? this.lineStart[i + 1] : this.lines.length);   // next line: one hit per patient
        if (i === lastLine || this.ownerOf[i] !== oi || this.changed.has(this.ids[i])) continue;
        lastLine = i;
        if (!matches(this._lineText(i))) continue;
        hits.push({ id: this.ids[i], ms: this.created[i] });
        if (hits.length >= cap * 5) { capped = true; break; }        // plenty to rank; keeps a one-letter search cheap
      }
    }
    // 2. the delta (recent adds / edits).
    for (const [id, v] of this.changed) {
      if (!v || v.owner !== owner || !matches(v.line)) continue;
      hits.push({ id, ms: v.created });
    }
    hits.sort((a, b) => b.ms - a.ms);                                 // newest registrations first
    if (hits.length > cap) capped = true;
    return { ids: hits.slice(0, cap).map((h) => h.id), capped };
  }

  /** Every patient registered on exactly this phone number (digits only). */
  byPhone(owner, phoneDigits, cap = 200) {
    this._assertReady();
    const d = digits(phoneDigits);
    if (!d) return [];
    const out = [];
    const oi = this._ownerIndex(owner);
    const needle = Buffer.from(`${SEP}${d}${SEP}`, "utf8");
    if (oi >= 0) {
      let from = 0;
      while (from < this.lines.length && out.length < cap) {
        const pos = this.lines.indexOf(needle, from);
        if (pos < 0) break;
        const i = this._lineAt(pos);
        from = (i + 1 < this.count ? this.lineStart[i + 1] : this.lines.length);
        if (this.ownerOf[i] !== oi || this.changed.has(this.ids[i])) continue;
        if (fieldsOf(this._lineText(i))[7] === d) out.push(this.ids[i]);       // the phone-digits field, not another field that happens to match
      }
    }
    for (const [id, v] of this.changed) if (v && v.owner === owner && fieldsOf(v.line)[7] === d && out.length < cap) out.push(id);
    return out;
  }

  /**
   * The same answer as byPhone(), but the scan of the big line buffer is done in slices with a pause between them, so a lookup that
   * finds nothing (the usual case at registration) does not freeze every other request on the server for half a second.
   */
  async byPhoneAsync(owner, phoneDigits, cap = 200) {
    this._assertReady();
    const d = digits(phoneDigits);
    if (!d) return [];
    const oi = this._ownerIndex(owner);
    const needle = Buffer.from(`${SEP}${d}${SEP}`, "utf8");
    const lines = this.lines; const count0 = this.count;
    const SLICE = 8 * 1024 * 1024;
    const out = [];
    let from = 0;
    while (oi >= 0 && from < lines.length && out.length < cap) {
      const end = Math.min(lines.length, from + SLICE + needle.length);
      const rel = lines.subarray(from, end).indexOf(needle);
      if (rel < 0) {
        from += SLICE;
        await new Promise((r) => setImmediate(r));                          // let other requests run
        if (this.lines !== lines || this.count !== count0) return this.byPhone(owner, phoneDigits, cap);   // the list was rebuilt meanwhile: answer from the new one
        continue;
      }
      const pos = from + rel;
      const i = this._lineAt(pos);
      from = (i + 1 < this.count ? this.lineStart[i + 1] : lines.length);
      if (this.ownerOf[i] !== oi || this.changed.has(this.ids[i])) continue;
      if (fieldsOf(this._lineText(i))[7] === d) out.push(this.ids[i]);
    }
    for (const [id, v] of this.changed) if (v && v.owner === owner && fieldsOf(v.line)[7] === d && out.length < cap) out.push(id);
    return out;
  }

  /** Patients whose card number is exactly `card` (any case). */
  byCard(owner, card, cap = 20) {
    this._assertReady();
    const token = lower(card);
    if (!token) return [];
    const { ids } = this.search(owner, [token], cap * 10);
    return ids;                                                       // the caller loads the documents and checks the card field exactly
  }

  /** Patients registered between two instants (inclusive), oldest first, for the date-window list. */
  byCreated(owner, fromMs, toMs, cap = 4000) {
    this._assertReady();
    const out = []; const oi = this._ownerIndex(owner);
    if (oi >= 0) {
      for (let i = 0; i < this.count && out.length < cap; i++) {
        const ms = this.created[i];
        if (ms >= fromMs && ms <= toMs && this.ownerOf[i] === oi && !this.changed.has(this.ids[i])) out.push({ id: this.ids[i], ms });
      }
    }
    for (const [id, v] of this.changed) if (v && v.owner === owner && v.created >= fromMs && v.created <= toMs) out.push({ id, ms: v.created });
    out.sort((a, b) => a.ms - b.ms);
    return { ids: out.slice(0, cap).map((x) => x.id), capped: out.length >= cap };
  }

  _assertReady() {
    if (this.state === "ready") return;
    const err = new Error(this.state === "error" ? `Patient search is unavailable: ${this.error}` : `Patient search is being prepared (${this.status().percent}%). Try again in a few minutes.`);
    err.code = "SEARCH_INDEX_BUILDING"; err.statusCode = 503; err.progress = this.status();
    throw err;
  }

  // ---------------------------------------------------------------- snapshot

  async _saveSnapshot() {
    if (!this.file) return;
    if (this.changed.size) this._merge();
    const head = Buffer.from(JSON.stringify({ v: VERSION, count: this.count, owners: this.owners, seq: this._lastSeq, bytes: this.lines.length }), "utf8");
    const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(head.length, 0);
    const idsBuf = Buffer.from(this.ids.join("\n"), "utf8");
    const idsLen = Buffer.alloc(4); idsLen.writeUInt32LE(idsBuf.length, 0);
    const tmp = `${this.file}.tmp`;
    await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
    const fh = await fs.promises.open(tmp, "w");
    try {
      for (const part of [lenBuf, head, this.lines, Buffer.from(this.lineStart.buffer, this.lineStart.byteOffset, this.lineStart.byteLength),
        Buffer.from(this.ownerOf.buffer, this.ownerOf.byteOffset, this.ownerOf.byteLength), Buffer.from(this.created.buffer, this.created.byteOffset, this.created.byteLength), idsLen, idsBuf]) {
        let off = 0; while (off < part.length) { const { bytesWritten } = await fh.write(part, off, Math.min(part.length - off, 64 * 1024 * 1024)); off += bytesWritten; }
      }
    } finally { await fh.close(); }
    await fs.promises.rename(tmp, this.file);
    this._dirty = false;
    this.log(`[PatientIndex] snapshot saved (${this.count.toLocaleString()} patients, ${(this.lines.length / 1048576).toFixed(0)} MB)`);
  }

  async _loadSnapshot() {
    if (!this.file || !fs.existsSync(this.file)) return false;
    try {
      const buf = await fs.promises.readFile(this.file);
      let p = 0;
      const headLen = buf.readUInt32LE(p); p += 4;
      const head = JSON.parse(buf.toString("utf8", p, p + headLen)); p += headLen;
      if (head.v !== VERSION) return false;
      this.lines = buf.subarray(p, p + head.bytes); p += head.bytes;
      const take = (Type, n) => { const bytes = n * Type.BYTES_PER_ELEMENT; const copy = new Uint8Array(buf.subarray(p, p + bytes)); p += bytes; return new Type(copy.buffer); };
      this.lineStart = take(Uint32Array, head.count); this.ownerOf = take(Uint8Array, head.count); this.created = take(Float64Array, head.count);
      const idsLen = buf.readUInt32LE(p); p += 4;
      this.ids = head.count ? buf.toString("utf8", p, p + idsLen).split("\n") : [];
      if (this.ids.length !== head.count) throw new Error("snapshot is incomplete");
      this.owners = head.owners; this.count = head.count; this._lastSeq = head.seq;
      this.built = this.expected = this.count;
      return true;
    } catch (e) {
      this.log(`[PatientIndex] snapshot unusable (${e.message}); rebuilding`);
      this.lines = Buffer.alloc(0); this.count = 0; this.ids = [];
      return false;
    }
  }
}

// ---- shared instance: off until the server enables it -------------------------------------------------
let active = null;
module.exports = {
  PatientSearchIndex,
  lineOf, fieldsOf, SEP,
  /** Positions of the fields in a line (for search(..., fields)). */
  FIELD,
  enable: (index) => { active = index; return index; },
  disable: () => { if (active) active.stop(); active = null; },
  /** The running index, or null (tests / tools: callers then use the PouchDB views as before). */
  get: () => active,
};
