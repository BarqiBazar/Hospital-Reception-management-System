import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { printThermalDoc, printPageDoc } from "@/utils/printDocument";
import { withPrintTheme } from "@/utils/printEngine";
import { escposForTransaction } from "./escposSlips";
import { ROLL_PRINTABLE_MM } from "@/components/common/thermalSlip";
import { PageSlip } from "./components/PageSlip";

/**
 * PHYSICAL PAGE GEOMETRY — the single source of truth for A5/A4 slip printing AND its previews.
 *
 * Everything is computed in REAL MILLIMETRES from the ISO paper sizes down. When the operator (or
 * the desk's configured policy) selects A5 or A4 instead of Thermal, the DEDICATED page form
 * (components/PageSlip) prints: a bordered label-and-value document in a small sans face with a
 * compact QR — never the 72mm thermal column zoomed up. The page's content box is sized exactly
 * (paper minus margins) and the wrapper is clamped to it, so one ticket is one sheet — never a
 * spill onto a second page.
 */
export const PAGE_MM = { a5: [148, 210], a4: [210, 297] };
// Physical printers cannot reach the paper edge; even a "no margins" policy keeps content inside
// this safe band so nothing is clipped by the printer's non-printable area.
const MIN_PAGE_MARGIN_MM = 3;

/** Exact mm geometry for one printed page: paper, orientation, margins, content box. */
export const pageLayoutOf = (format, prefs) => {
  const [w, h] = PAGE_MM[format] || PAGE_MM.a4;
  const marginMm = Math.max(MIN_PAGE_MARGIN_MM, prefs?.marginMm ?? 10);
  const [pageW, pageH] = prefs?.landscape ? [h, w] : [w, h];
  const contentW = pageW - 2 * marginMm;
  const contentH = pageH - 2 * marginMm;
  return { pageW, pageH, marginMm, contentW, contentH };
};

/**
 * The page's content box (0.6mm under its exact height, so rounding can never push a phantom
 * second page). The slip inside is in `fill` mode: its writing area absorbs the leftover page
 * height, so the footer sits at the bottom of the sheet and nothing overflows.
 */
const pageContentBox = (innerHTML, layout) =>
  `<div style="width:${layout.contentW}mm;height:${(layout.contentH - 0.6).toFixed(1)}mm;` +
  `overflow:hidden;display:flex;flex-direction:column;align-items:center;box-sizing:border-box;">` +
  innerHTML + `</div>`;

/**
 * Render one visit's slip AS an A5/A4 page document — the dedicated PageSlip form, composed fresh
 * from the transaction (independent of whatever preview happens to be on screen). Returns the
 * complete themed HTML for the page pipeline.
 *
 * PageSlip is hook- and context-free by design, so a synchronous static render here needs no
 * provider. `writingInches` is passed in because the machine-settings read is asynchronous and
 * cannot happen inside the render.
 */
export const composePageSlipHtml = (txn, settings, format, layout, { writingInches } = {}) => {
  const el = createElement(PageSlip, { transaction: txn, settings, format, fill: true, writingInches });
  return withPrintTheme(pageContentBox(renderToStaticMarkup(el), layout), format);
};

/**
 * LEGACY fallback — wrap an already-rendered (thermal-design) slip element for the page pipeline
 * by zooming its 72mm layout. Only used if the dedicated page render throws; kept so a desk still
 * gets a printable page rather than nothing.
 */
export const buildPageSlipHtml = (htmlEl, layout) => {
  const scale = Math.min(128, layout.contentW) / ROLL_PRINTABLE_MM;
  return `<div style="width:${layout.contentW}mm;height:${(layout.contentH - 0.6).toFixed(1)}mm;` +
    `overflow:hidden;display:flex;justify-content:center;box-sizing:border-box;">` +
    `<div style="zoom:${scale};width:${ROLL_PRINTABLE_MM}mm;` +
    `height:${((layout.contentH - 0.6) / scale).toFixed(1)}mm;">${htmlEl.innerHTML}</div>` +
    `</div>`;
};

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
export const SLIP_FORMATS = ["thermal", "a5", "a4"];

/**
 * Which output THIS visit's slip prints on — resolved from the Super Admin's central per-desk
 * policy (settings.printPolicy.desks), so desks never configure formats themselves. When the
 * policy allows it, a desk's own Printer-screen choice (clientSettings.slipFormat) wins; with no
 * policy at all everything stays "thermal" — exactly the pre-policy behavior.
 */
export const resolveSlipFormat = async (settings, deskCode) => {
  const policy = settings?.printPolicy || null;
  if (policy?.allowDeskOverride) {
    try {
      const cs = await window.electronAPI?.getClientSettings?.();
      const local = `${cs?.slipFormat || ""}`.toLowerCase();
      if (SLIP_FORMATS.includes(local)) return local;
    } catch { /* fall through to the assigned format */ }
  }
  const assigned = `${policy?.desks?.[deskCode] || ""}`.toLowerCase();
  return SLIP_FORMATS.includes(assigned) ? assigned : "thermal";
};

/** The hospital's page-print preferences (orientation / margins / copies) with safe defaults. */
export const pagePrefsOf = (settings) => {
  const p = settings?.printPolicy?.page || {};
  const MARGIN_MM = { none: 0, small: 5, normal: 10 };
  return {
    landscape: p.orientation === "landscape",
    marginMm: MARGIN_MM[p.margin] ?? 10,
    copies: Math.min(5, Math.max(1, parseInt(p.copies, 10) || 1)),
  };
};

export const printTransactionSlip = async (txn, settings, { htmlEl, onFallbackWarn, format: formatOverride } = {}) => {
  if (!txn) return false;
  // A TEMPORARY format (picked in the preview for this one print) wins for this call only — the
  // configured default is never changed by it.
  const format = ["thermal", "a5", "a4"].includes(formatOverride)
    ? formatOverride
    : await resolveSlipFormat(settings, txn?.category?.code || "general");

  // A5 / A4: the SAME government ticket, laid out FOR the real sheet — the dedicated PageSlip form
  // (sheet-scale typography, bordered label/value grid, compact QR), composed fresh from the
  // transaction. Geometry comes from pageLayoutOf (ISO paper mm, orientation, safe margins); the
  // wrapper is clamped to the page's content box, so one ticket is one sheet; the form's fill-mode
  // writing area soaks up the remaining height.
  if (format !== "thermal") {
    let deviceName, writingInches;
    try {
      const cs = await window.electronAPI?.getClientSettings?.();
      deviceName = cs?.defaultPrinter || undefined;
      writingInches = cs?.writingInches ?? 8;
    } catch { /* OS dialog, default writing area */ }
    const prefs = pagePrefsOf(settings);
    const layout = pageLayoutOf(format, prefs);
    let innerHTML = null;
    try {
      innerHTML = composePageSlipHtml(txn, settings, format, layout, { writingInches });
    } catch (e) {
      // The dedicated page render failed — fall back to zooming the on-screen thermal render, so
      // the desk still gets a page in hand.
      console.error("Page slip compose failed, falling back to scaled thermal layout:", e);
      if (htmlEl) innerHTML = withPrintTheme(buildPageSlipHtml(htmlEl, layout), format);
    }
    if (innerHTML) {
      const r = await printPageDoc({
        innerHTML, pageSize: format.toUpperCase(), deviceName,
        landscape: prefs.landscape, copies: prefs.copies, marginMm: layout.marginMm,
      });
      if (r?.success) return true;
      // The page printer failed (offline, wrong name) — fall through to the thermal pipeline so the
      // desk still gets a slip in hand, and say why.
      onFallbackWarn?.(new Error(r?.reason || "page print failed"));
    }
  }

  // Thermal (default): the shared raw-first / HTML-fallback transport (see utils/printDocument).
  return printThermalDoc({
    build: (layout) => escposForTransaction(txn, settings, layout),
    htmlEl,
    label: slipDocLabel(txn),
    onFallbackWarn,
  });
};
