/**
 * @module LM/Migration/ConfigMigration
 *
 * Moves the laboratory CONFIGURATION (categories, tests + versions, result templates + versions, sample types, rejection
 * reasons, report/label settings) from the local `labtests` database into the shared, replicated `labconfig` database, and
 * reports problems that only appear once several installations share it.
 *
 * Guarantees:
 *   - NOTHING IS DELETED OR CHANGED in the source. The old copies stay in `labtests` (ignored from now on, kept as a safety
 *     net and covered by nothing else touching them).
 *   - NOTHING IS OVERWRITTEN in the shared database. A document that is already there (for example pulled from the central
 *     database before this ran) is left as it is; if the local copy differs it is reported, never forced.
 *   - IDEMPOTENT: running it again copies only what is still missing.
 *   - NO DUPLICATES BY CONSTRUCTION: documents are keyed by code (\`lms:test:<CODE>\`, \`lms:tpl:<CODE>\`, ...), so a test or
 *     template exists once per hospital however many installations share the database.
 *   - NO CONFLICT FOR IDENTICAL DATA: a copied document gets a revision derived from its CONTENT, so two computers that
 *     migrate the same data produce the very same revision and replication has nothing to reconcile.
 *   - PATIENT DATA IS NEVER COPIED: only ids with a configuration prefix (see lmStore.CONFIG_ID_PREFIXES).
 *
 * Pure with respect to the HMS server: it receives two PouchDB-like handles and has no other dependency.
 */
const crypto = require("crypto");
const { CONFIG_ID_PREFIXES, isConfigId } = require("../database/lmStore");

const LMS = "lms:";
const OMIT = new Set(["_rev", "_revisions", "_attachments", "_conflicts", "_deleted_conflicts", "_local_seq"]);

/** Canonical JSON (sorted keys) so the same content always hashes the same. */
const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v === undefined ? null : v);
};
const bodyOf = (doc) => { const o = {}; for (const [k, v] of Object.entries(doc)) if (!OMIT.has(k)) o[k] = v; return o; };
const contentHash = (doc) => crypto.createHash("md5").update(canonical(bodyOf(doc))).digest("hex");
const sameContent = (a, b) => contentHash(a) === contentHash(b);

const typeOfId = (id) => { for (const p of CONFIG_ID_PREFIXES) if (id.startsWith(p)) return p.slice(LMS.length, -1); return "other"; };

/** Every configuration document currently in `db` (id prefix + lms_ type), current revision only. */
const readConfigDocs = async (db) => {
  const out = [];
  for (const prefix of CONFIG_ID_PREFIXES) {
    const res = await db.allDocs({ startkey: prefix, endkey: `${prefix}￿`, include_docs: true });
    for (const r of res.rows) if (r.doc && isConfigId(r.doc._id) && typeof r.doc.type === "string" && r.doc.type.startsWith("lms_")) out.push(r.doc);
  }
  return out;
};

/**
 * Copy missing configuration documents from `source` (labtests) to `target` (labconfig).
 * @param {{source: object, target: object, dryRun?: boolean}} o
 * @returns {Promise<{examined:number, copied:number, alreadyShared:number, differs:string[], byType:object, dryRun:boolean}>}
 */
const migrateConfigToShared = async ({ source, target, dryRun = false }) => {
  const summary = { examined: 0, copied: 0, alreadyShared: 0, differs: [], byType: {}, dryRun: !!dryRun };
  if (!source || !target || source === target) return summary;       // single-database mode: nothing to move
  const docs = await readConfigDocs(source);
  const batch = [];
  for (const doc of docs) {
    summary.examined += 1;
    let existing = null;
    try { existing = await target.get(doc._id); } catch (e) { if (!(e && (e.status === 404 || e.name === "not_found"))) throw e; }
    if (existing) {
      summary.alreadyShared += 1;
      if (!sameContent(existing, doc)) summary.differs.push(doc._id);
      continue;
    }
    const t = typeOfId(doc._id);
    summary.byType[t] = (summary.byType[t] || 0) + 1;
    summary.copied += 1;
    batch.push({ ...bodyOf(doc), _id: doc._id, _rev: `1-${contentHash(doc)}` });
  }
  if (!dryRun && batch.length) {
    // new_edits:false writes the documents with exactly the given revision (no new random one).
    const res = await target.bulkDocs(batch, { new_edits: false });
    const failed = res.filter((r) => r && r.error);
    if (failed.length) throw new Error(`Configuration migration failed for ${failed.length} document(s): ${failed.slice(0, 3).map((f) => `${f.id}: ${f.error}`).join("; ")}`);
  }
  return summary;
};

/**
 * Problems that can appear when several installations edit the same shared configuration:
 *   conflicts   - the same document was changed on two computers before they synced. The database already picked one winner
 *                 (the same on every computer); the other revision is kept, not lost.
 *   duplicates  - two different tests that point at the same HMS catalogue test, or two templates/categories with the same name.
 * Read only.
 */
const inspectSharedConfig = async (target) => {
  const conflicts = [];
  const tests = new Map(); const names = new Map();
  let total = 0;
  for (const prefix of CONFIG_ID_PREFIXES) {
    const res = await target.allDocs({ startkey: prefix, endkey: `${prefix}￿`, include_docs: true, conflicts: true });
    for (const r of res.rows) {
      const d = r.doc; if (!d || !isConfigId(d._id)) continue;
      total += 1;
      if (Array.isArray(d._conflicts) && d._conflicts.length) conflicts.push({ id: d._id, type: d.type, revisions: 1 + d._conflicts.length });
      if (d.type === "lms_test" && d.hmsTestId) { const k = String(d.hmsTestId); tests.set(k, [...(tests.get(k) || []), d.code]); }
      if (["lms_test", "lms_template", "lms_category"].includes(d.type) && d.name) {
        // A subcategory may share its parent's name (Histopathology > Histopathology); only the same name under the SAME parent repeats.
        const k = `${d.type}|${d.hospitalId}|${String(d.name).trim().toLowerCase()}|${d.type === "lms_category" ? d.parentCode || "" : ""}`;
        names.set(k, [...(names.get(k) || []), d.code]);
      }
    }
  }
  const duplicates = [
    ...[...tests.entries()].filter(([, c]) => c.length > 1).map(([hmsTestId, codes]) => ({ kind: "same HMS test", hmsTestId, codes })),
    ...[...names.entries()].filter(([, c]) => c.length > 1).map(([k, codes]) => ({ kind: `same name (${k.split("|")[0].replace("lms_", "")})`, name: k.split("|")[2], codes })),
  ];
  return { documents: total, conflicts, duplicates };
};

module.exports = { migrateConfigToShared, inspectSharedConfig, readConfigDocs, contentHash, sameContent };
