/**
 * @module LM/Recovery/Handlers
 * Maps each journal `kind` to the service function that safely finishes (or compensates) it. A handler gets
 * `{ op, hospitalId, user }` and returns `{ outcome: "completed" | "compensated" | "unresolved", note? }`, or throws
 * (a temporary error is retried with backoff, any other error makes the operation unresolved). Handlers are idempotent
 * and take the same per-record locks as the normal workflow.
 */
const registerRecoveryHandlers = ({ handlers, auditBuilders = {}, samples, results, reports, orders, fetchTransaction }) => {
  handlers["sample.register"] = samples.recoverRegistration;
  handlers["sample.transition"] = samples.recoverTransition;
  handlers["result.submit"] = results.recoverSubmission;
  handlers["report.generate"] = reports.recoverGeneration;
  handlers["report.publish"] = reports.recoverPublish;
  for (const kind of ["report.approve", "report.revoke", "report.view", "report.confirm"]) handlers[kind] = reports.recoverMarker;
  // Missing audit entries are rebuilt from the STORED records (never from the journal, which holds no free text).
  auditBuilders["sample.register"] = samples.auditFor; auditBuilders["sample.transition"] = samples.auditFor;
  auditBuilders["result.submit"] = results.auditFor;
  for (const kind of ["report.generate", "report.publish", "report.approve", "report.revoke", "report.view", "report.confirm"]) auditBuilders[kind] = reports.auditFor;
  // HMS -> LM order creation: fetch the HMS transaction again and run the same idempotent sync.
  handlers["order.sync"] = async ({ op }) => {
    const tx = await fetchTransaction(op.checkpoint && op.checkpoint.txId);
    if (!tx) return { outcome: "compensated", note: "the HMS transaction no longer exists" };
    const r = await orders.syncFromTransaction(tx);
    return { outcome: "completed", note: r.result };
  };
  return handlers;
};

module.exports = { registerRecoveryHandlers };
