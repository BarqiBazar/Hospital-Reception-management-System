/**
 * THE ONE QR CODE ON A LABORATORY RECEIPT. The Super Admin chooses what it holds (Configuration > Receipt Text):
 *
 *   "report"  (default)  the patient's private link to download the report (after payment, once approved)
 *   "patient"            the patient ID, exactly as on the other desks' tickets (reception scans it to load the patient)
 *
 * Either way there is one code, printed in the same place and space. Other desks' tickets always carry the patient ID.
 */
export const labQrMode = (settings) => (settings?.labReceiptQr === "patient" ? "patient" : "report");

/** What the code holds for this visit; "" when there is nothing to draw yet (an unsaved preview, or no link). */
export const labQrValue = (t, settings) => (labQrMode(settings) === "patient" ? t?.patient_ref : t?._reportUrl) || "";

/** Stands in on printer test slips (never saved), so the layout prints at its real size. It leads nowhere. */
export const SAMPLE_REPORT_LINK = `HTTPS://SAMPLE.INVALID/R/${"SAMPLE".repeat(9).slice(0, 52)}`;
