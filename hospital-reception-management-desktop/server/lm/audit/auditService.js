/**
 * @module LM/Audit
 * Append-only LM audit trail, stored in the `labtests` database as `lms:audit:*` documents (NOT in the shared
 * `audit` database, which synchronises to every HMS machine). There is deliberately no update or delete function:
 * an entry can only be added. The actor always comes from the authenticated HMS session (`req.user`), never from
 * client input.
 */
const crypto = require("crypto");

const MAX_TEXT = 500;
const clip = (v) => (typeof v === "string" ? v.slice(0, MAX_TEXT) : v);

// Entries written in the same millisecond must still sort in call order: a random id suffix would let them
// land in either order, which silently reshuffles which entry is "the first draft" vs "the second" wherever
// code (or a test) relies on _id order within a timestamp. A per-process monotonic counter fixes that.
let auditSeq = 0;

const createAuditService = ({ store, now = () => new Date() }) => {
  const record = async ({ hospitalId, user, action, target, detail, key, at: eventAt }) => {
    // `eventAt` (recovery only): the ORIGINAL time of the event, taken from the stored record, so a repaired entry sits where it belongs.
    const at = typeof eventAt === "string" && !Number.isNaN(Date.parse(eventAt)) ? eventAt : now().toISOString();
    auditSeq += 1;
    const doc = {
      // `key` (recovery only) makes the id deterministic, so an entry that must exist exactly once cannot be written twice.
      _id: key ? `lms:audit:k:${String(key).slice(0, 80)}` : `lms:audit:${at}:${String(auditSeq).padStart(10, "0")}:${crypto.randomUUID().slice(0, 8)}`,
      type: "lms_audit",
      schemaVersion: 1,
      hospitalId,
      at,
      lmsCreatedAt: at,
      actor: user
        ? { id: user._id || "", role: user.role === "admin" ? "superadmin" : user.staffRole || "staff", name: clip(user.name || user.username || "") }
        : { id: "system", role: "system", name: "system" },
      action: clip(String(action || "")),
      target: target ? { type: clip(String(target.type || "")), id: clip(String(target.id || "")), ref: clip(String(target.ref || "")) } : null,
      detail: detail && typeof detail === "object" ? JSON.parse(JSON.stringify(detail)) : clip(detail) || null,
    };
    if (!key) return store.create(doc);
    try { return await store.create(doc); } catch (e) { if (e && e.code === "LMS_DUPLICATE") return null; throw e; }   // keyed entries exist exactly once
  };

  /** Newest first. */
  const list = async ({ hospitalId, limit = 100, skip = 0 }) => {
    const rows = await store.query("auditByTime", {
      startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true,
      limit: Math.min(Math.max(1, Number(limit) || 100), 500), skip: Math.max(0, Number(skip) || 0),
    });
    return rows.map((r) => r.doc);
  };

  return { record, list };
};

module.exports = { createAuditService };
