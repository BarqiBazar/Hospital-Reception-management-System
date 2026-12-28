/**
 * @module LM/Database/LmStore
 *
 * THE ONLY door LM code uses to reach the database. It wraps the existing `labtests` PouchDB handle
 * (db/config -> dbLabTests) and enforces, on every call:
 *   - `_id` starts with "lms:"           (LM documents are namespaced; legacy labtests documents are never read or written)
 *   - `type` starts with "lms_"
 *   - a `hospitalId` (the HMS Super Admin _id) is present
 *   - none of the field names HMS views key on (admin, adminId, createdBy, createdAt, category, customer,
 *     patient_ref) is used, so an LM document can never be picked up by an HMS view or report
 *
 * TWO databases, split by what the document IS (never by who wrote it):
 *   - SHARED CONFIGURATION  -> `labconfig` (dbLabConfig): categories, tests, templates (and their immutable versions),
 *                              sample types, rejection reasons and the report/label settings. No patient data. This database
 *                              is replicated with the central HMS CouchDB like every other shared HMS database, so every
 *                              installation of the same hospital loads the same laboratory catalogue.
 *   - PATIENT-RELATED DATA  -> `labtests` (dbLabTests): orders, samples, results, reports, audit, events, recovery journal.
 *                              Deliberately NOT replicated: it stays on the Server PC (own LM backup).
 * Routing is by document id prefix (see CONFIG_ID_PREFIXES) and, for queries, by view name, so no LM service needs to know
 * which database a document lives in. Without a separate config handle everything uses the one handle (older tests).
 *
 * It never opens any other database. A static test (test/lm/lmGuards.test.js) forbids any other LM file from
 * requiring db/config.
 */
const { LmError, isConflict, isNotFound } = require("../common/errors");

const ID_PREFIX = "lms:";
const TYPE_PREFIX = "lms_";
const DESIGN_ID = "_design/lms";
// Documents that belong to the SHARED laboratory configuration (see header). Version documents are included: a result
// refers to the test and template VERSION it was entered against, so every installation must hold the same versions.
const CONFIG_ID_PREFIXES = ["lms:cat:", "lms:test:", "lms:testver:", "lms:tpl:", "lms:tplver:", "lms:stype:", "lms:reason:", "lms:tech:", "lms:pathologist:", "lms:cfg:", "lms:attr:"];
const CONFIG_VIEWS = ["configByType"];
const isConfigId = (id) => typeof id === "string" && CONFIG_ID_PREFIXES.some((p) => id.startsWith(p));
const FORBIDDEN_FIELDS = ["admin", "adminId", "createdBy", "createdAt", "category", "customer", "patient_ref"];

const isLmId = (id) => typeof id === "string" && id.startsWith(ID_PREFIX);

// Prices belong to HMS Hospital Setup only. No LM document may carry a money-like field, at any depth.
const MONEY_KEY_RE = /^(price|prices|fee|fees|amount|cost|charge|charges)$/i;
// Exception (attribute pricing): ONLY a laboratory test attribute document (`lms_attribute`) carries a price of its own.
const PRICED_TYPES = new Set(["lms_attribute"]);
const findMoneyKey = (value, depth = 0) => {
  if (depth > 8 || !value || typeof value !== "object") return null;
  for (const [k, v] of Object.entries(value)) {
    if (MONEY_KEY_RE.test(k)) return k;
    const inner = findMoneyKey(v, depth + 1);
    if (inner) return inner;
  }
  return null;
};

/** Throws unless `doc` is a well-formed LM document. */
const assertLmDoc = (doc) => {
  if (!doc || typeof doc !== "object") throw new LmError("LMS_DOC_INVALID", "LM document is required", 500);
  if (!isLmId(doc._id)) throw new LmError("LMS_DOC_ID", `LM document id must start with "${ID_PREFIX}"`, 500);
  if (typeof doc.type !== "string" || !doc.type.startsWith(TYPE_PREFIX)) throw new LmError("LMS_DOC_TYPE", `LM document type must start with "${TYPE_PREFIX}"`, 500);
  if (typeof doc.hospitalId !== "string" || !doc.hospitalId) throw new LmError("LMS_DOC_HOSPITAL", "LM document needs a hospitalId", 500);
  for (const f of FORBIDDEN_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(doc, f)) throw new LmError("LMS_DOC_FIELD", `LM documents must not use the HMS field "${f}"`, 500);
  }
  // The ONE other place a price may live: `fieldPrices` ({ <field code>: PKR }) on a laboratory test HEAD document (never on its
  // immutable versions, never on a template). It is what makes a test field an orderable "attribute". Checked strictly.
  let checked = doc;
  if (Object.prototype.hasOwnProperty.call(doc, "fieldPrices")) {
    const fp = doc.fieldPrices;
    const wellFormed = fp && typeof fp === "object" && !Array.isArray(fp) && Object.values(fp).every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0);
    if (doc.type !== "lms_test" || !wellFormed) throw new LmError("LMS_DOC_PRICE", `"fieldPrices" is allowed only as a map of numbers on a laboratory test document (not on "${doc.type}")`, 500);
    const { fieldPrices, ...rest } = doc;
    checked = rest;
  }
  const money = PRICED_TYPES.has(doc.type) ? null : findMoneyKey(checked);
  if (money) throw new LmError("LMS_DOC_PRICE", `LM documents must not store prices ("${money}"): prices are read from HMS Hospital Setup`, 500);
};

const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * @param {object} [opts]
 * @param {object} [opts.db]  PouchDB-like handle. Default: the real `dbLabTests` (loaded lazily so merely
 *                            requiring this file never opens a database).
 */
const createLmStore = ({ db, configDb } = {}) => {
  let handle = db || null;
  let cfgHandle = configDb || null;
  const getDb = () => {
    if (!handle) {
      // eslint-disable-next-line global-require
      handle = require("../../db/config").dbLabTests;
    }
    if (!handle) throw new LmError("LMS_DB_UNAVAILABLE", "LM database is not available", 503);
    return handle;
  };

  /** The shared configuration database; the patient-data handle when none was given (single-database mode). */
  const getConfigDb = () => {
    if (!cfgHandle && !db) {
      // eslint-disable-next-line global-require
      cfgHandle = require("../../db/config").dbLabConfig || null;
    }
    return cfgHandle || getDb();
  };
  const dbFor = (id) => (isConfigId(id) ? getConfigDb() : getDb());

  const get = async (id) => {
    if (!isLmId(id)) throw new LmError("LMS_DOC_ID", "Not an LM document id", 400);
    try {
      return await dbFor(id).get(id);
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  };

  /** Counts successful writes, so a cache of derived figures (the dashboard) knows when it is out of date. */
  let writes = 0;
  const writeVersion = () => writes;
  const writeListeners = [];
  const onWrite = (fn) => { writeListeners.push(fn); };
  const wrote = (doc) => { writes += 1; for (const fn of writeListeners) { try { fn(doc); } catch (e) { /* a listener never blocks a write */ } } };

  /** Insert a NEW document. A document with the same _id already existing is reported as `duplicate`. */
  const create = async (doc) => {
    assertLmDoc(doc);
    if (doc._rev) throw new LmError("LMS_DOC_REV", "create() takes a document without _rev", 500);
    try {
      const r = await dbFor(doc._id).put(doc);
      wrote(doc);
      return { ...doc, _rev: r.rev };
    } catch (e) {
      if (isConflict(e)) throw new LmError("LMS_DUPLICATE", "Document already exists", 409);
      throw e;
    }
  };

  /**
   * Read-modify-write with optimistic concurrency. `mutator(current)` returns the next version (or
   * `null`/`undefined` to leave it unchanged). A concurrent write (409) is retried on the fresh revision.
   * Returns { doc, changed }.
   */
  const update = async (id, mutator, { retries = 3 } = {}) => {
    for (let attempt = 0; ; attempt += 1) {
      const current = await get(id);
      if (!current) throw new LmError("LMS_NOT_FOUND", "Document not found", 404);
      // Version documents (template, test and result versions) are history: they can be created, never changed.
      if (typeof current.type === "string" && /_version$/.test(current.type)) throw new LmError("LMS_IMMUTABLE", "Version documents are immutable.", 409);
      // The audit trail and the integration log are append-only (Phase 6 hardening): an entry can be added, never changed.
      if (current.type === "lms_audit" || current.type === "lms_event") throw new LmError("LMS_IMMUTABLE", "Audit and event records are append-only.", 409);
      const next = await mutator(clone(current));
      if (!next) return { doc: current, changed: false };
      next._id = current._id;
      next._rev = current._rev;
      assertLmDoc(next);
      try {
        const r = await dbFor(next._id).put(next);
        wrote(next);
        return { doc: { ...next, _rev: r.rev }, changed: true };
      } catch (e) {
        if (isConflict(e) && attempt < retries) continue;
        if (isConflict(e)) throw new LmError("LMS_CONFLICT", "The record was changed by someone else; reload and retry", 409);
        throw e;
      }
    }
  };

  /** Named view of the LM design document, e.g. query("ordersByTime", {...}). */
  const query = async (view, opts = {}) => {
    const target = CONFIG_VIEWS.includes(view) ? getConfigDb() : getDb();
    const res = await target.query(`lms/${view}`, opts);
    return res.rows || [];
  };

  /**
   * Documents whose patient ID CONTAINS `term` anywhere ("BEU-0800" finds THQ-KH-BEU-0800), newest first, one page of them, plus how many match.
   * The patient IDs of all orders / samples are kept in memory (built once from the index keys, then kept up to date from the changes feed),
   * so a search is a scan of a short list instead of a read of the database. `view` is "ordersByPatientRef" or "samplesByPatientRef".
   */
  const REF_KINDS = {
    ordersByPatientRef: { type: "lms_order",
      row: (r) => ({ hospitalId: r.key[0], ref: String(r.key[1]).toUpperCase(), time: String(r.key[2] || "") }),
      doc: (d) => (d.patient && d.patient.patientRef ? { ref: String(d.patient.patientRef).toUpperCase(), time: String(d.orderedAt || "") } : null) },
    samplesByPatientRef: { type: "lms_sample",
      row: (r) => ({ hospitalId: r.key[0], ref: String(r.key[1]).toUpperCase(), time: String(r.key[2] || "") }),
      doc: (d) => (d.patient && d.patient.patientRef ? { ref: String(d.patient.patientRef).toUpperCase(), time: String(d.collectedAt || "") } : null) },
    // Orders by the account that created them (a receptionist's own list): only counted.
    ordersByCreator: { type: "lms_order",
      row: (r) => ({ hospitalId: r.key[0], ref: String(r.key[1]).toUpperCase(), time: String(r.key[2] || "") }),
      doc: (d) => (d.orderedBy && d.orderedBy.accountId ? { ref: String(d.orderedBy.accountId).toUpperCase(), time: String(d.orderedAt || "") } : null) },
    // Tokens restart every month on every desk, so a token alone points at many orders: the list is searched for an exact token.
    ordersByToken: { type: "lms_order",
      row: (r) => ({ hospitalId: r.key[0], ref: String(r.key[3]).toUpperCase(), time: String(r.key[2] || "") }),
      doc: (d) => (d.hmsTokenNumber !== null && d.hmsTokenNumber !== undefined && typeof d.orderedAt === "string" && d.orderedAt.length >= 7 ? { ref: String(d.hmsTokenNumber).toUpperCase(), time: d.orderedAt.slice(0, 7) } : null) },
  };
  const refLists = new Map();                                        // view -> { seq, map: id -> { hospitalId, ref, time }, building }
  const refEntry = (kind, d) => {
    if (!d || d._deleted || d.type !== kind.type || typeof d._id !== "string" || d._id.indexOf("lms:") !== 0 || !d.hospitalId) return null;
    const v = kind.doc(d);
    return v ? { hospitalId: d.hospitalId, ...v } : null;
  };
  const refList = async (view) => {
    let st = refLists.get(view);
    if (!st) {
      st = { seq: null, map: new Map(), building: null };
      refLists.set(view, st);
      st.building = (async () => {
        const target = getDb();
        const start = (await target.info()).update_seq;              // changes after this point are replayed below
        const rows = await query(view, {});
        for (const r of rows) st.map.set(r.id, REF_KINDS[view].row(r));
        st.seq = start;
      })().catch((e) => { refLists.delete(view); throw e; });
    }
    await st.building;
    // Catch up with what was written since the last look (new orders / samples, edits, deletions).
    const kind = REF_KINDS[view];
    const res = await getDb().changes({ since: st.seq, include_docs: true });
    for (const ch of res.results) {
      const e = ch.deleted ? null : refEntry(kind, ch.doc);
      if (e) st.map.set(ch.id, e); else if (ch.deleted || (ch.doc && ch.doc.type === kind.type)) st.map.delete(ch.id);
    }
    st.seq = res.last_seq;
    return st.map;
  };
  const warmPatientRefs = () => Promise.all(Object.keys(REF_KINDS).map((v) => refList(v)));   // also builds the token list
  /** How many documents carry exactly this value in the named list (e.g. the orders one account created). */
  const countByRef = async (view, hospitalId, value) => {
    const map = await refList(view); const needle = String(value).trim().toUpperCase(); let n = 0;
    for (const e of map.values()) if (e.hospitalId === hospitalId && e.ref === needle) n += 1;
    return n;
  };
  const searchByPatientRef = async (view, hospitalId, term, { limit = 50, skip = 0, filter = null, exact = false } = {}) => {
    const map = await refList(view);
    const needle = String(term).trim().toUpperCase();
    // A part of an ID matches with or without its dashes: "BEU0800", "BEU-0800" and "THQKHBEU0800" all find THQ-KH-BEU-0800.
    const flat = needle.replace(/-/g, "");
    const partial = (e) => e.ref.includes(needle) || (flat.length > 0 && (e.flat === undefined ? (e.flat = e.ref.replace(/-/g, "")) : e.flat).includes(flat));
    const found = [];
    for (const [id, e] of map) if (e.hospitalId === hospitalId && (exact ? e.ref === needle : partial(e))) found.push({ id, time: e.time });
    found.sort((a, b) => (a.time < b.time ? 1 : a.time > b.time ? -1 : 0));
    if (filter) {
      // Only some documents may be shown (e.g. a receptionist sees only their own orders): read the matches in small groups until the page is full.
      const out = []; let passed = 0; let i = 0;
      for (; i < found.length && out.length < limit && i < 2000; i += 50) {
        const group = (await Promise.all(found.slice(i, i + 50).map((r) => get(r.id)))).filter(Boolean);
        for (const d of group) if (filter(d) && passed++ >= skip && out.length < limit) out.push(d);
      }
      return { docs: out, total: undefined, more: i < found.length };
    }
    const docs = (await Promise.all(found.slice(skip, skip + limit).map((r) => get(r.id)))).filter(Boolean);
    return { docs, total: found.length };
  };
  /** How many rows a named view holds (reads the index size, no documents are loaded). Used for the "N of TOTAL" counters. */
  const viewTotal = async (view) => {
    const target = CONFIG_VIEWS.includes(view) ? getConfigDb() : getDb();
    const res = await target.query(`lms/${view}`, { limit: 0 });
    return Number(res.total_rows) || 0;
  };

  const RANGE = { startkey: ID_PREFIX, endkey: `${ID_PREFIX}￰` };
  const separate = () => getConfigDb() !== getDb();

  /** Every LM document (design documents and legacy labtests documents excluded). Used by backup. */
  const allLmDocs = async () => {
    const res = await getDb().allDocs({ ...RANGE, include_docs: true });
    const docs = res.rows.map((r) => r.doc).filter((d) => d && isLmId(d._id));
    if (!separate()) return docs;
    // Two databases: configuration comes ONLY from the shared one (an older copy left behind in labtests is ignored).
    const cfg = await getConfigDb().allDocs({ ...RANGE, include_docs: true });
    return [...docs.filter((d) => !isConfigId(d._id)), ...cfg.rows.map((r) => r.doc).filter((d) => d && isLmId(d._id) && isConfigId(d._id))];
  };

  /** Every configuration document whose id starts with `prefix` (a CONFIG_ID_PREFIXES family), from the shared database. */
  const listConfig = async (prefix) => {
    if (!isConfigId(prefix)) throw new LmError("LMS_DOC_ID", "Not a configuration id prefix", 500);
    const res = await getConfigDb().allDocs({ startkey: prefix, endkey: `${prefix}￰`, include_docs: true });
    return res.rows.map((r) => r.doc).filter(Boolean);
  };

  const countLmDocs = async () => {
    const res = await getDb().allDocs(RANGE);
    if (!separate()) return res.rows.length;
    const cfg = await getConfigDb().allDocs(RANGE);
    return res.rows.filter((r) => !isConfigId(r.id)).length + cfg.rows.filter((r) => isConfigId(r.id)).length;
  };

  /**
   * Housekeeping for the recovery journal ONLY: removes one FINISHED (completed / compensated) `lms_operation` document. Nothing else can be
   * removed through the store (medical records, reports and the audit trail are never deleted).
   */
  const removeOperation = async (id) => {
    const cur = await get(id);
    if (!cur || cur.type !== "lms_operation" || !["completed", "compensated"].includes(cur.status)) return false;
    try { await getDb().remove(cur); return true; } catch (e) { if (isConflict(e) || isNotFound(e)) return false; throw e; }
  };

  /**
   * Permanent removal of a laboratory TEST DEFINITION (`lms_test` head or `lms_test_version`): laboratory SETUP, never a medical record.
   * Nothing else can be removed this way. Only the test service calls it, and only after proving the test is inactive, off the price list
   * and was never used on any order (so no result or report can need it).
   */
  const removeTestDefinition = async (id) => {
    const cur = await get(id);
    if (!cur || (cur.type !== "lms_test" && cur.type !== "lms_test_version")) return false;
    try { await dbFor(id).remove(cur); return true; } catch (e) { if (isConflict(e) || isNotFound(e)) return false; throw e; }
  };

  /**
   * Permanent removal of an admin-maintained CONFIGURATION entry (e.g. a laboratory Technician or Pathologist), never a
   * medical record. `allowedTypes` names the one or two document types the caller may remove this way; the caller (the
   * named-list service) proves first that the entry is inactive and unused before calling this.
   */
  const removeConfigEntry = async (id, allowedTypes) => {
    const cur = await get(id);
    if (!cur || !allowedTypes.includes(cur.type)) return false;
    try { await dbFor(id).remove(cur); return true; } catch (e) { if (isConflict(e) || isNotFound(e)) return false; throw e; }
  };

  return { get, create, update, writeVersion, onWrite, query, viewTotal, searchByPatientRef, countByRef, warmPatientRefs, listConfig, allLmDocs, countLmDocs, removeOperation, removeTestDefinition, removeConfigEntry };
};

module.exports = { createLmStore, assertLmDoc, isLmId, isConfigId, CONFIG_ID_PREFIXES, CONFIG_VIEWS, ID_PREFIX, TYPE_PREFIX, DESIGN_ID, FORBIDDEN_FIELDS };
