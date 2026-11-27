/**
 * The patient's report link on a laboratory receipt.
 *
 * The receipt layouts render synchronously, so the link is fetched BEFORE a receipt is rendered or printed and carried on
 * the transaction as `_reportUrl` (screen only, never saved). The server decides who may have it. A receipt is never held
 * back for it: if the link cannot be fetched, the slip prints without the report QR and the desk is told.
 */
import { apiClient } from "./api/apiClient";
import { labQrMode } from "./labReceiptQr";

export const isLabReceipt = (t) => t?.category?.code === "laboratory" || (Array.isArray(t?.fee?.tests) && t.fee.tests.length > 0);

export const REPORT_QR_MISSING = "The report QR could not be created, so this receipt prints without it. Reprint it once the server is reachable.";

const TIMEOUT_MS = 4000;

/**
 * Only when the receipt's QR is the report code (Super Admin's choice); with the patient ID code nothing is fetched.
 * @returns {Promise<{ transaction: object, warning: string|null }>}
 */
export const attachReportLink = async (txn, settings) => {
  if (!txn?._id || txn._reportUrl || !isLabReceipt(txn) || labQrMode(settings) !== "report") return { transaction: txn, warning: null };
  try {
    const response = await apiClient.get(`transactions/${txn._id}/report-link`, { timeout: TIMEOUT_MS });
    const url = response?.data?.url;
    if (!url) return { transaction: txn, warning: REPORT_QR_MISSING };
    return { transaction: { ...txn, _reportUrl: url }, warning: null };
  } catch (e) {
    // Not one of the people who handle this receipt: nothing to tell them.
    const refused = e?.response?.status === 403;
    return { transaction: txn, warning: refused ? null : REPORT_QR_MISSING };
  }
};
