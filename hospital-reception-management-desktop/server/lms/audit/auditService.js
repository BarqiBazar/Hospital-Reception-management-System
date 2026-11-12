/**
 * @module LMS/Audit
 * Append-only LMS audit trail, stored in the `labtests` database as `lms:audit:*` documents (NOT in the shared
 * `audit` database, which synchronises to every HMS machine). There is deliberately no update or delete function:
 * an entry can only be added. The actor always comes from the authenticated HMS session (`req.user`), never from
 * client input.
 */
const crypto = require("crypto");

const MAX_TEXT = 500;
const clip = (v) => (typeof v === "string" ? v.slice(0, MAX_TEXT) : v);

const createAuditService = ({ store, now = () => new Date() }) => {
  const record = async ({ hospitalId, user, action, target, detail }) => {
    const at = now().toISOString();
    const doc = {
      _id: `lms:audit:${at}:${crypto.randomUUID().slice(0, 8)}`,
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
    return store.create(doc);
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
