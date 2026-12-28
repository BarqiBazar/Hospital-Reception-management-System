/**
 * RESPONSIVE PRINT ENGINE — the single source of truth for how a document adapts to the paper.
 *
 * One document, four physical outputs: 58mm roll, 80mm roll, A5 and A4 (plus Legal for the long
 * government reports). Instead of maintaining a hand-tuned layout per paper, every print path wraps
 * its HTML with `withPrintTheme(html, format)`: a <style> block that
 *
 *   1. sets the FORMAT TOKENS — CSS variables the shared print components consume
 *      (font sizes, cell padding, section spacing, logo sizes, line height), so the SAME markup
 *      renders as a dense 48mm column, a compact A5 form, or a full A4 sheet, and
 *   2. states the PAGE-FLOW RULES — repeated table headers, rows/images/totals that never split
 *      across a page break, and word wrapping so nothing overflows the printable width.
 *
 * The physical page box (@page size/margins) stays where it always was — in the offscreen
 * renderers (main.js print-html / renderPageWindow) — because an injected stylesheet takes no part
 * in Chromium's page-box resolution. What THIS module owns is everything inside that box.
 *
 * Page FITTING (shrink a near-miss onto one page, never emit an almost-blank trailing page) also
 * lives in main.js `renderPageWindow`: it needs to measure the laid-out document, which only the
 * offscreen window can do. The engine here is deliberately measurement-free.
 */

import { THERMAL_TOKENS } from "./thermalPrintTheme";

/** Thermal roll geometry per stock width. `printableMm` is what the head can actually reach. */
export const ROLLS = {
  58: { widthMm: 58, printableMm: 48, cols: 32 },
  80: { widthMm: 80, printableMm: 72, cols: 42 },
};

/** Coerce any stored value to a supported roll width. 80mm is the deployed default. */
export const normalizeRollWidth = (v) => (Number(v) === 58 ? 58 : 80);

/** This machine's roll width, from its saved client settings. */
export const getRollWidthMm = async () => {
  try {
    const cs = await window.electronAPI?.getClientSettings?.();
    return normalizeRollWidth(cs?.rollWidthMm);
  } catch {
    return 80;
  }
};

/** Map the UI's page-size strings ("A4", "Thermal"…) to engine format keys. */
export const formatKeyOf = (pageSize) => {
  const k = `${pageSize || ""}`.toLowerCase();
  if (k === "a5") return "a5";
  if (k === "legal") return "legal";
  if (k.startsWith("thermal")) return "thermal";
  return "a4";
};

/**
 * FORMAT TOKENS — the typography/spacing scale for each paper, stated once.
 *
 * These are not "the A4 look shrunk": each set is chosen for its paper. A5 rows are genuinely
 * shorter and tighter (a compact form, still ≥8.5px), thermal collapses padding to almost nothing
 * because a 48–72mm column has no width to spend, and A4 keeps a comfortable financial-report
 * density without stretching sparse content across the sheet. Thermal's own scale is deliberately
 * kept in its own file (thermalPrintTheme.js, imported above as THERMAL_TOKENS) — its own hardware-
 * verified numbers (see that file), editable without any risk of touching A4/A5/Legal next to it.
 *
 * Consumed via var(--pr-*) by ReportSheet/sheetStyles (and any other print component that opts
 * in). Every var() use carries the A4 value as its fallback, so markup rendered OUTSIDE a themed
 * print document (on-screen previews) still looks right.
 */
const TOKENS = {
  a4: {
    base: "11px", sec: "9.5px", cell: "5px 8px", title: "16px", badge: "12px",
    lbl: "10.5px", logo: "42px", sig: "10px", line: "1.45", gap: "8px", sigSpace: "20px",
  },
  legal: {
    base: "11px", sec: "9.5px", cell: "5px 8px", title: "16px", badge: "12px",
    lbl: "10.5px", logo: "42px", sig: "10px", line: "1.45", gap: "8px", sigSpace: "20px",
  },
  a5: {
    base: "9.5px", sec: "8.5px", cell: "2.5px 4.5px", title: "13px", badge: "10px",
    lbl: "9px", logo: "30px", sig: "8.5px", line: "1.32", gap: "5px", sigSpace: "12px",
  },
  // The thermal roll's own scale lives in its own module — see thermalPrintTheme.js for why.
  thermal: THERMAL_TOKENS,
};

const tokensCss = (format) => {
  const t = TOKENS[format] || TOKENS.a4;
  return `:root{--pr-base:${t.base};--pr-sec:${t.sec};--pr-cell:${t.cell};--pr-title:${t.title};` +
    `--pr-badge:${t.badge};--pr-lbl:${t.lbl};--pr-logo:${t.logo};--pr-sig:${t.sig};` +
    `--pr-line:${t.line};--pr-gap:${t.gap};--pr-sig-space:${t.sigSpace};}`;
};

/**
 * PAGE-FLOW RULES — how content behaves at a page break, identical for every format.
 *
 *  • a table that spans pages repeats its header row (thead → table-header-group)
 *  • a table ROW never splits mid-row across two pages
 *  • `.print-keep` marks any block that must stay whole (totals, signature block, the meta table,
 *    an entire short invoice) — the break moves BEFORE it instead of through it
 *  • `.print-doc` ends a document: each one starts its own page and never bleeds into the next
 *  • long words/numbers wrap inside their cell instead of pushing past the printable width
 */
const FLOW_CSS =
  "*{-webkit-print-color-adjust:exact;print-color-adjust:exact;}" +
  "table{border-collapse:collapse;}" +
  "thead{display:table-header-group;}" +
  "tfoot{display:table-footer-group;}" +
  "tr{page-break-inside:avoid;break-inside:avoid;}" +
  "img,svg{page-break-inside:avoid;break-inside:avoid;}" +
  ".print-keep{page-break-inside:avoid;break-inside:avoid;}" +
  ".print-doc{page-break-after:always;break-after:page;}" +
  ".print-doc:last-child{page-break-after:auto;break-after:auto;}" +
  "td,th{overflow-wrap:break-word;word-wrap:break-word;}";

/** The <style> content a print document carries: its format tokens + the shared flow rules. */
export const printThemeCss = (format) => tokensCss(formatKeyOf(format)) + FLOW_CSS;

/**
 * Wrap ready-to-print inner HTML with its format theme. The offscreen renderers keep owning the
 * page box; this owns everything inside it. Each print path wraps exactly once, right before
 * handing the HTML to the transport.
 */
export const withPrintTheme = (innerHTML, format) =>
  `<style>${printThemeCss(format)}</style>${innerHTML || ""}`;
