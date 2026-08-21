/**
 * Append-only audit trail for financially/administratively sensitive actions (refunds, voids,
 * deletions, corrections). One doc per action, never updated, never deleted — the per-document
 * stamps (voidedBy, refunds[]) say WHERE a record stands; the audit stream says WHO moved it, WHEN,
 * and from what to what.
 *
 * Deliberately non-fatal: the audited action itself (the refund, the void) is the record of truth,
 * so a failed audit write logs an error but never blocks or rolls back the action.
 */
const { v4: uuidv4 } = require("uuid");
const { logError } = require("./logger");

const actorOf = (user) => ({
  id: user?._id || "",
  name: user?.name || user?.fullName || user?.username || user?.email || "",
  role: user?.role === "admin" ? "superadmin" : user?.staffRole || user?.role || "",
});

/**
 * Append one audit entry.
 * @param {object} p
 * @param {string} p.adminId  tenant scope
 * @param {object} p.user     req.user (actor)
 * @param {string} p.action   e.g. "transaction.refund", "transaction.void", "refund.void"
 * @param {object} p.target   { type, id, ref } — what was acted on (ref = human number, e.g. receipt)
 * @param {string} [p.reason] the operator-entered reason
 * @param {object} [p.before] relevant fields before the change (small summary, not the whole doc)
 * @param {object} [p.after]  relevant fields after the change
 * @param {object} [p.meta]   any extra structured context (amounts, method, …)
 */
const appendAudit = async ({ adminId, user, action, target, reason = "", before = null, after = null, meta = null }) => {
  try {
    const { dbAudit } = require("../db/config");
    await dbAudit.put({
      _id: uuidv4(),
      type: "audit",
      adminId,
      action,
      actor: actorOf(user),
      target: target || null,
      reason: `${reason || ""}`,
      before,
      after,
      meta,
      at: new Date().toISOString(),
    });
  } catch (err) {
    logError(`AUDIT: failed to record "${action}": ${err.message}`);
  }
};

module.exports = { appendAudit };
