import { printEscpos, printElement, printPage, downloadPdf, escposLayout } from "./printReceipt";

/**
 * THE one print pipeline — Document → Format → Printer/PDF.
 *
 * Every screen used to hand-copy the same dance: try raw ESC/POS (the thermal receipt printer runs a
 * Generic/Text-Only driver that cannot render HTML), and if that is unavailable or fails to compose,
 * fall back to printing the rendered HTML element. Six copies of that logic had already drifted in
 * their error handling. This module owns it once:
 *
 *   printThermalDoc({ build, htmlEl, label })       → 80mm roll (raw ESC/POS → HTML fallback)
 *   printPageDoc({ innerHTML|htmlEl, pageSize })    → real paper A4/A5/Legal (silent, chosen printer)
 *   downloadPdfDoc({ innerHTML|htmlEl, pageSize })  → the same page, saved as a PDF
 *
 * `build` receives the per-machine ESC/POS layout (paper columns, QR placement…) and returns the
 * byte stream; screens keep composing their own documents (they have the data), the transport and
 * fallback live here. Page/PDF geometry stays in the main process (`print-page` / `save-pdf`).
 */
export const printThermalDoc = async ({ build, htmlEl, label = "Document", onFallbackWarn } = {}) => {
  if (build) {
    try {
      if (await printEscpos(await build(await escposLayout()))) return true;
    } catch (e) {
      // A failure to COMPOSE is never swallowed silently — falling back to the HTML page on a
      // text-only driver prints garbage, so the screen gets to warn the operator.
      console.error(`${label}: ESC/POS compose/print failed:`, e);
      onFallbackWarn?.(e);
    }
  }
  if (!htmlEl) return false;
  printElement(htmlEl, label);
  return true;
};

const htmlOf = ({ innerHTML, htmlEl }) => innerHTML ?? htmlEl?.innerHTML ?? "";

export const printPageDoc = async ({ innerHTML, htmlEl, deviceName, pageSize = "A4", landscape = false, copies = 1, marginMm } = {}) =>
  printPage(htmlOf({ innerHTML, htmlEl }), { deviceName, pageSize, landscape, copies, marginMm });

export const downloadPdfDoc = async ({ innerHTML, htmlEl, pageSize = "A4", filename = "report.pdf", landscape = false, marginMm } = {}) =>
  downloadPdf(htmlOf({ innerHTML, htmlEl }), { pageSize, filename, landscape, marginMm });
