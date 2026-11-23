/**
 * Pure helpers for the report screens (no React, no network). Wording only; nothing medical.
 */
export const STAGES = {
  no_result: { label: "No submitted result", severity: "secondary" },
  awaiting_approval: { label: "Awaiting manual approval", severity: "warning" },
  approved: { label: "Manual approval completed", severity: "info" },
  generated: { label: "Report generated", severity: "info" },
  published: { label: "Published to reception", severity: "success" },
  viewed: { label: "Viewed by reception", severity: "success" },
  confirmed: { label: "Receipt confirmed", severity: "success" },
  superseded: { label: "Replaced by a correction", severity: "danger" },
};

/**
 * The technician's Reports page has TWO tabs. A report moves from the first to the second once its manual approval is recorded and then
 * stays there (generated, published, viewed and confirmed are shown by the row's status tag, not by more tabs). `stage` is what the
 * server's worklist is asked for (`approved_all` = approved, generated, published, viewed or confirmed).
 */
export const WORK_TABS = [
  { label: "Waiting approval", value: "waiting", stage: "awaiting_approval" },
  { label: "Approved", value: "approved", stage: "approved_all" },
];
/** Which tab a report belongs to. */
export const tabOfStage = (stage) => (stage === "awaiting_approval" ? "waiting" : "approved");
export const DESK_FILTERS = [{ label: "To confirm", value: "pending" }, { label: "Published", value: "published" }, { label: "Viewed", value: "viewed" }, { label: "Confirmed", value: "confirmed" }, { label: "All", value: "" }];

/**
 * The ONE main button of a worklist row, or null. Mirrors the server's can* flags (the server decides).
 *   release  a submitted result: confirm the manual approval was completed, then the approval is recorded, the PDF generated and published
 *   finish   a report left half-way (approved or generated, e.g. after an error): run the remaining steps
 */
export const nextStep = (row, can = {}) => {
  if (!can.approveReports) return null;
  if (row.canApprove) return { key: "release", label: "Approval done - release", icon: "pi pi-check-circle" };
  if (row.canGenerate || row.canPublish) return { key: "finish", label: "Finish release", icon: "pi pi-send" };
  return null;
};

export const deskAction = (row, can = {}) => {
  if (!row.canDownload) return { view: false, confirm: false };
  return { view: true, confirm: !!can.confirmReports && row.stage === "viewed" };
};

export const pdfName = (row, n) => `report-${String(row.orderNumber || "order").replace(/[^A-Za-z0-9-]/g, "")}-${row.lineNo}-${n || row.reportNo || 1}.pdf`;

export const approvalText = (a) => (a ? `Manual approval recorded by ${a.by && a.by.name ? a.by.name : "staff"}` : "");

/** Open a PDF Blob in a new tab, or fall back to a download. Returns the object URL (revoke later). */
export const openBlob = (blob, filename) => {
  const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
  const w = typeof window !== "undefined" ? window.open(url, "_blank") : null;
  if (!w) saveBlobUrl(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return url;
};
export const saveBlobUrl = (url, filename) => { const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); };
export const downloadBlob = (blob, filename) => { const url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" })); saveBlobUrl(url, filename); setTimeout(() => URL.revokeObjectURL(url), 10000); };

/** Administrator report filter: the server's real workflow statuses, in the words the laboratory uses. */
export const ADMIN_STATUS_OPTIONS = [
  { label: "All reports", value: "" },
  { label: "Pending (no sample yet)", value: "pending" },
  { label: "In progress (results being entered)", value: "processing" },
  { label: "Completed (awaiting approval)", value: "pending_approval" },
  { label: "Approved", value: "approved" },
  { label: "Delivered (receipt confirmed)", value: "delivered" },
  { label: "Cancelled", value: "cancelled" },
];
export const ADMIN_STATUS_LABEL = { pending: "Pending", processing: "In progress", pending_approval: "Completed - awaiting approval", approved: "Approved", delivered: "Delivered", cancelled: "Cancelled" };

/** How many rows are in each status: { pending: 2, approved: 1, ... } (statuses with no rows are absent). */
export const countByStatus = (rows) => (rows || []).reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});
