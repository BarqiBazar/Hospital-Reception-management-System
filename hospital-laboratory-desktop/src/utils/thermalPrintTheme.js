/**
 * THERMAL FORMAT TOKENS — the 58/80mm roll's own typography scale, kept in its own module on
 * purpose so it can be tuned (or re-tuned against a real receipt printer) without ever touching the
 * A4/A5/Legal tokens in `printEngine.js`.
 *
 * These feed the HTML/CSS print path only: `printEngine.withPrintTheme(html, "thermal")`, used by
 * the thermal REPORT pipeline (PagePrintDialog) and by the slip's HTML fallback when raw ESC/POS
 * printing is unavailable or disabled for a desk. The RAW ESC/POS byte path (utils/escpos.js,
 * features/feecollection/escposSlips.js) is a completely separate mechanism — it draws the
 * printer's own hardware font and is untouched by this file.
 *
 * These are the ORIGINAL values from commit daac9e4 ("updated the printing flow for thermal
 * printer") — the ones verified against the deployed Sewoo receipt printer. A later attempt to
 * enlarge this scale was a guess made without that hardware to test against, and was reverted:
 * this is the accurate, hardware-checked configuration, moved into its own file so it stays
 * editable without any risk of drifting the A4/A5/Legal tokens next to it.
 */
export const THERMAL_TOKENS = {
  base: "8.5px", sec: "7.5px", cell: "1.5px 2.5px", title: "11px", badge: "9px",
  lbl: "8px", logo: "24px", sig: "7.5px", line: "1.25", gap: "3px", sigSpace: "8px",
};
