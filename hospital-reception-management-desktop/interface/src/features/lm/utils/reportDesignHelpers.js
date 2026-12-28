/**
 * Pure helpers for the outer report-design screens (no React, no network). Presentation only: nothing here reads or
 * changes a clinical value.
 */
export const DESIGN_IDS = ["blue-classic", "blue-modern", "blue-corporate", "blue-premium", "blue-clinical"];

export const designName = (designs, id) => ((designs || []).find((d) => d.id === id) || {}).name || id || "";

/** Turn one design on/off in the active list. Order stays canonical; at least one design always stays active. */
export const toggleActive = (enabled, id, on) => {
  const set = new Set(enabled || []);
  if (on) set.add(id); else set.delete(id);
  const list = DESIGN_IDS.filter((x) => set.has(x));
  return list.length ? list : (enabled || []).slice();
};

/** The default must be an active design: when the default is switched off, fall back to the first active one. */
export const defaultAfter = (defaultDesign, enabled) => ((enabled || []).includes(defaultDesign) ? defaultDesign : (enabled || [])[0] || DESIGN_IDS[0]);

/** Why the settings cannot be saved, or "". Mirrors the server (the server decides). */
export const designProblem = ({ defaultDesign, enabledDesigns }) => {
  if (!enabledDesigns || !enabledDesigns.length) return "At least one report design must stay active.";
  if (!enabledDesigns.includes(defaultDesign)) return "The default design must be one of the active designs.";
  return "";
};

export const designPdfName = (row, design) => `report-${String((row && row.orderNumber) || "order").replace(/[^A-Za-z0-9-]/g, "")}-${(row && row.lineNo) || 1}-${design || "design"}.pdf`;
export const rowKey = (row) => `${row.transactionId}:${row.lineNo}`;
