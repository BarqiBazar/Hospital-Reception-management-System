/** Plain names for the dashboard figures (kept out of the component so they can be tested). */
export const dashboardLabels = {
  activity: {
    ordersReceived: "Orders received",
    samplesRegistered: "Samples registered",
    samplesReceived: "Samples received",
    samplesRejected: "Samples rejected",
    resultsSubmitted: "Results submitted",
    correctionsSubmitted: "Corrections submitted",
    approvalsRecorded: "Manual approvals recorded",
    reportsGenerated: "PDF reports generated",
    reportsPublished: "Reports published",
    receiptsConfirmed: "Receipts confirmed by reception",
  },
};

/** CSS width for a bar: 0 stays 0, any positive value is at least 2% so it stays visible. */
export const barWidth = (value, max) => {
  const v = Number(value) || 0;
  const m = Number(max) || 0;
  if (v <= 0 || m <= 0) return "0%";
  return `${Math.min(100, Math.max(2, Math.round((v / m) * 100)))}%`;
};

export const formatTime = (iso) => {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "never" : d.toLocaleString();
};

/**
 * Super Admin card "Background recovery": how many operations the system could not finish by itself (their details are in
 * the audit trail as "recovery.unresolved") and how many are waiting for an automatic retry. Missing data = nothing to show.
 */
export const recoveryStatus = (recovery) => {
  const unresolved = Math.max(0, Number(recovery && recovery.unresolved) || 0);
  const retrying = Math.max(0, Number(recovery && recovery.retrying) || 0);
  if (!recovery) return { available: false, unresolved: 0, retrying: 0, severity: "info", label: "Not available", hint: "" };
  if (unresolved > 0) return { available: true, unresolved, retrying, severity: "warning", label: `${unresolved} need attention`, hint: "The system stopped these safely and kept all data. See the audit trail (recovery.unresolved)." };
  if (retrying > 0) return { available: true, unresolved, retrying, severity: "info", label: "Retrying automatically", hint: `${retrying} waiting for an automatic retry.` };
  return { available: true, unresolved, retrying, severity: "success", label: "Nothing waiting", hint: "" };
};
