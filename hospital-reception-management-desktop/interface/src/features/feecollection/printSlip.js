import { printElement, printEscpos, escposLayout } from "@/utils/printReceipt";
import { escposForTransaction } from "./escposSlips";

/**
 * PRINTING ONE VISIT'S SLIP — the single path, shared by the desk and the print dialog.
 *
 * Raw ESC/POS is tried first: the receipt printer runs on the Generic / Text Only driver, which cannot
 * render the HTML slip (no QR, no boxes, no cut). The HTML page is the fallback for a desk whose
 * printer has a proper graphical driver, or when no printer is selected.
 *
 * A failure to COMPOSE the ESC/POS is never swallowed — it used to fall through to the HTML page,
 * which that driver mangles, so the desk saw a broken slip and no explanation.
 */
export const slipDocLabel = (txn) => {
  const code = txn?.category?.code;
  return code === "emergency" ? "Patient History Sheet"
    : code === "laboratory" ? "Laboratory Receipt"
      : "Out-Door Patient Ticket";
};

/** What the print button should say at this desk. */
export const slipPrintLabel = (txn) => {
  const code = txn?.category?.code;
  return code === "emergency" ? "Print Sheet" : code === "laboratory" ? "Print Receipt" : "Print Ticket";
};

/**
 * @param txn       the SAVED transaction (it carries the receipt number and token the slip prints)
 * @param settings  hospital settings (header, footer, logos)
 * @param opts.htmlEl  the rendered slip element, used only if thermal printing is unavailable
 * @param opts.onFallbackWarn  called when ESC/POS composition failed and we fell back to the page
 * @returns {Promise<boolean>} true when something was actually sent to a printer
 */
export const printTransactionSlip = async (txn, settings, { htmlEl, onFallbackWarn } = {}) => {
  if (!txn) return false;
  try {
    if (await printEscpos(escposForTransaction(txn, settings, await escposLayout()))) return true;
  } catch (e) {
    console.error("ESC/POS compose failed:", e);
    onFallbackWarn?.(e);
  }
  if (!htmlEl) return false;
  printElement(htmlEl, slipDocLabel(txn));
  return true;
};
