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
 * It never opens another database. A static test (test/lm/lmGuards.test.js) forbids any other LM file from
 * requiring db/config.
 */
const { LmError, isConflict, isNotFound } = require("../common/errors");

const ID_PREFIX = "lms:";
const TYPE_PREFIX = "lms_";
const DESIGN_ID = "_design/lms";
const FORBIDDEN_FIELDS = ["admin", "adminId", "createdBy", "createdAt", "category", "customer", "patient_ref"];

const isLmId = (id) => typeof id === "string" && id.startsWith(ID_PREFIX);

// Prices belong to HMS Hospital Setup only. No LM document may carry a money-like field, at any depth.
const MONEY_KEY_RE = /^(price|prices|fee|fees|amount|cost|charge|charges)$/i;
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
  const money = findMoneyKey(doc);
  if (money) throw new LmError("LMS_DOC_PRICE", `LM documents must not store prices ("${money}"): prices are read from HMS Hospital Setup`, 500);
};

const clone = (o) => JSON.parse(JSON.stringify(o));

/**
 * @param {object} [opts]
 * @param {object} [opts.db]  PouchDB-like handle. Default: the real `dbLabTests` (loaded lazily so merely
 *                            requiring this file never opens a database).
 */
const createLmStore = ({ db } = {}) => {
  let handle = db || null;
  const getDb = () => {
    if (!handle) {
      // eslint-disable-next-line global-require
      handle = require("../../db/config").dbLabTests;
    }
    if (!handle) throw new LmError("LMS_DB_UNAVAILABLE", "LM database is not available", 503);
    return handle;
  };

  const get = async (id) => {
    if (!isLmId(id)) throw new LmError("LMS_DOC_ID", "Not an LM document id", 400);
    try {
      return await getDb().get(id);
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  };

  /** Insert a NEW document. A document with the same _id already existing is reported as `duplicate`. */
  const create = async (doc) => {
    assertLmDoc(doc);
    if (doc._rev) throw new LmError("LMS_DOC_REV", "create() takes a document without _rev", 500);
    try {
      const r = await getDb().put(doc);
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
        const r = await getDb().put(next);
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
    const res = await getDb().query(`lms/${view}`, opts);
    return res.rows || [];
  };

  /** Every LM document (design documents and legacy labtests documents excluded). Used by backup. */
  const allLmDocs = async () => {
    const res = await getDb().allDocs({ startkey: ID_PREFIX, endkey: `${ID_PREFIX}￰`, include_docs: true });
    return res.rows.map((r) => r.doc).filter((d) => d && isLmId(d._id));
  };

  const countLmDocs = async () => {
    const res = await getDb().allDocs({ startkey: ID_PREFIX, endkey: `${ID_PREFIX}￰` });
    return res.rows.length;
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

  return { get, create, update, query, allLmDocs, countLmDocs, removeOperation };
};

module.exports = { createLmStore, assertLmDoc, isLmId, ID_PREFIX, TYPE_PREFIX, DESIGN_ID, FORBIDDEN_FIELDS };
