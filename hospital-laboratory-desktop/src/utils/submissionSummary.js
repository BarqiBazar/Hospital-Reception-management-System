/**
 * Laboratory SUBMISSION summary for the patient token. Pure.
 *
 * "Submitted" comes only from the real sample workflow (a sample registered for the test and not rejected), delivered by
 * GET /lms/orders/:id/token-status as `status.lines`. It is NEVER derived from payment. Prices are the snapshots stored on the
 * transaction when it was billed (`fee.tests`), not the current catalogue price.
 *
 * `status` may be null (not loaded, or no laboratory order yet): every test is then "Not submitted".
 */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const submissionSummary = (tests, status) => {
  const lines = Array.isArray(status && status.lines) ? status.lines : [];
  const used = new Set();
  const pick = (t, i) => {
    const hit = lines.find((l) => !used.has(l.lineNo) && ((t.id && l.hmsTestId === t.id) || (!t.id && l.name === t.name))) || lines.find((l) => !used.has(l.lineNo) && l.lineNo === i + 1 && l.name === t.name);
    if (hit) used.add(hit.lineNo);
    return hit || null;
  };
  const rows = (Array.isArray(tests) ? tests : []).map((t, i) => {
    const l = pick(t, i);
    return { name: String(t.name || ""), price: r2(t.price), group: (l && l.group) || "", subgroup: (l && l.subgroup) || "", submitted: !!(l && l.submitted), submittedAt: (l && l.submittedAt) || null };
  });
  const submitted = rows.filter((r) => r.submitted);
  const notSubmitted = rows.filter((r) => !r.submitted);
  const sum = (a) => r2(a.reduce((s, r) => s + r.price, 0));
  return {
    rows, submitted, notSubmitted,
    totalTests: rows.length, submittedCount: submitted.length, notSubmittedCount: notSubmitted.length,
    submittedValue: sum(submitted), notSubmittedValue: sum(notSubmitted), live: !!status,
  };
};
