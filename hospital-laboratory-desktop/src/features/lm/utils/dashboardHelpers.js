import { fmtDateTime } from "./labFormat.js";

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

export const formatTime = (iso) => fmtDateTime(iso, "never");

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

/**
 * The work pipeline, in the order a test travels through the laboratory. Each stage is one card on the dashboard:
 * the number waiting, where to go to do that work (a deep link that opens the right screen already filtered), and a tone.
 * `urgent` stages turn amber when something is waiting; a stage with nothing waiting is shown calm ("all clear").
 * Missing numbers (an older server) count as 0, never NaN.
 */
export const pipelineStages = (queues) => {
  const n = (v) => Math.max(0, Number(v) || 0);
  const w = (queues && queues.work) || {}; const sm = (queues && queues.samples) || {}; const rs = (queues && queues.results) || {}; const na = (queues && queues.needsAction) || {};
  return [
    { key: "awaitingSample", step: 1, icon: "pi-clock", label: "Waiting for a sample", hint: "Orders with no sample yet", value: n(w.awaitingSample), to: "/lms/orders?status=received", urgent: false },
    { key: "toReceive", step: 2, icon: "pi-qrcode", label: "Collected, to receive", hint: "Samples not yet received", value: n(sm.collected), to: "/lms/samples?status=collected", urgent: false },
    { key: "readyForResult", step: 3, icon: "pi-pencil", label: "Ready for result entry", hint: "Sample is in, result not submitted", value: n(w.readyForResult), to: "/lms/results", urgent: true },
    { key: "drafts", step: 4, icon: "pi-file-edit", label: "Drafts and corrections", hint: "Saved but not submitted", value: n(rs.drafts) + n(rs.openCorrections), to: "/lms/results", urgent: false },
    { key: "withReception", step: 5, icon: "pi-inbox", label: "Published, with reception", hint: "Reception has not confirmed yet", value: n(na.waitingForReception), to: "/lms/reports?tab=approved", urgent: false, info: true },
  ];
};

/** Work the technician still has to do. "Published, with reception" is reception's move, so it is not counted. */
export const attentionTotal = (stages) => (stages || []).filter((s) => !s.info).reduce((sum, s) => sum + s.value, 0);

/** Today against yesterday for one figure of the 7-day trend: { today, yesterday, diff, direction }. */
export const trendDelta = (trend, key) => {
  const rows = Array.isArray(trend) ? trend : [];
  const today = Number(rows.length ? rows[rows.length - 1][key] : 0) || 0;
  const yesterday = Number(rows.length > 1 ? rows[rows.length - 2][key] : 0) || 0;
  const diff = today - yesterday;
  return { today, yesterday, diff, direction: diff > 0 ? "up" : diff < 0 ? "down" : "same" };
};

/** "Mon", "Tue"... for a "YYYY-MM-DD" day key (local date, so no time-zone shift). */
export const weekdayLabel = (dayKey) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(`${dayKey || ""}`);
  if (!m) return "";
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("en-GB", { weekday: "short" });
};
