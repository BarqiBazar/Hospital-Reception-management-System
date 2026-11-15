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
