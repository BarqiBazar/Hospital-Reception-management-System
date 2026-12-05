/**
 * "Approval done - release": the three report steps that follow a submitted result, run in order from one click.
 *
 *   awaiting_approval -> approve (records that the manual approval was completed) -> generate (the PDF) -> publish (to reception)
 *
 * Nothing is merged on the server: each step is the ordinary call with its own lock, recovery journal and audit entry, and the approval is
 * only ever RECORDED (the pathologist's approval happens outside the software; the person pressing the button confirms it was done).
 * The chain stops at the first failure and says exactly what was and was not done, so a half-released report is never silent: it simply
 * shows up as "approved" or "generated" in Reports and the "Finish release" button runs the remaining steps.
 * Pure (the API object is passed in) so it is unit-tested without a server or a screen.
 */

/** Which steps are still to do for a report in this stage. A stage past `generated` has nothing left. */
export const releaseSteps = (stage) => ({
  awaiting_approval: ["approve", "generate", "publish"],
  approved: ["generate", "publish"],
  generated: ["publish"],
}[stage] || []);

export const STEP_DONE = { approve: "manual approval recorded", generate: "PDF generated", publish: "published to reception" };
export const STEP_NAME = { approve: "Recording the approval", generate: "Generating the PDF", publish: "Publishing to reception" };

/**
 * @param api            the report API: approve(tx, line, expectedVersion, note, pathologistCode), generate(tx, line, design), publish(tx, line)
 * @param txId, lineNo   the test line
 * @param resultVersion  the submitted result version the approval is bound to (required to approve)
 * @param stage          the report's current stage (default: awaiting approval)
 * @param note           optional approval note
 * @param pathologistCode optional verifying pathologist, by code
 * @param design         optional report design id (the order's saved design is used by the server when omitted)
 * @returns { ok, done: [steps completed], failedAt: step | null, error }
 */
export const releaseReport = async ({ api, txId, lineNo, resultVersion, stage = "awaiting_approval", note, pathologistCode, design }) => {
  const todo = releaseSteps(stage);
  const done = [];
  for (const key of todo) {
    try {
      if (key === "approve") await api.approve(txId, lineNo, resultVersion, note || undefined, pathologistCode || undefined);
      else if (key === "generate") await api.generate(txId, lineNo, design || undefined);
      else await api.publish(txId, lineNo);
      done.push(key);
    } catch (error) {
      return { ok: false, done, failedAt: key, error };
    }
  }
  return { ok: true, done, failedAt: null, error: null };
};

/** The message for the technician after a release attempt. `reason` is the failure text (already made readable). */
export const releaseSummary = (r, reason = "") => {
  if (!r || (r.ok && !r.done.length)) return { severity: "info", summary: "Nothing to release", detail: "This report has already been released." };
  if (r.ok) return { severity: "success", summary: "Released to reception", detail: r.done.includes("approve") ? "Approval recorded, PDF generated and published." : "PDF generated and published." };
  const upTo = r.done.length ? `Done: ${r.done.map((k) => STEP_DONE[k]).join(", ")}. ` : "Nothing was changed. ";
  return { severity: "warn", summary: `Release stopped: ${STEP_NAME[r.failedAt].toLowerCase()} did not complete`, detail: `${upTo}${reason ? `${reason} ` : ""}Finish it from Reports > Approved (Finish release).` };
};
