/**
 * Conversion between what the Super Admin types into the test editor (strings, one option per line, empty boxes)
 * and the request body the API validates. Pure functions, no medical values: an empty box stays empty and is simply
 * left out of the request, so nothing is ever invented on the Super Admin's behalf.
 */
import { compactRange, isNumericType, numOrUndef, optionsText, parseOptions } from "./templateHelpers.js";
import { fromUiPrices } from "./fieldPricingHelpers.js";
import { parsePercent } from "./labCharge.js";

/** Stored per-field settings -> editor state (everything a string, ranges as rows). */
export const toUiFieldConfig = (cfg = {}) => ({
  label: cfg.label || "",
  unit: cfg.unit || "",
  precision: cfg.precision === undefined || cfg.precision === null ? "" : String(cfg.precision),
  quickValuesText: optionsText(cfg.quickValues),      // numeric fields: the usual values, one per line (a shortcut, never a limit)
  maxLength: cfg.maxLength === undefined ? "" : String(cfg.maxLength),
  optionsText: optionsText(cfg.options),
  allowCustom: !!cfg.allowCustom,
  defaultValue: cfg.defaultValue || "",
  referenceText: cfg.referenceText || "",
  ranges: (cfg.referenceRanges || []).map((r) => ({
    gender: r.gender || "any",
    ageMinYears: r.ageMinYears === undefined ? "" : String(r.ageMinYears), ageMaxYears: r.ageMaxYears === undefined ? "" : String(r.ageMaxYears),
    low: r.low === undefined ? "" : String(r.low), high: r.high === undefined ? "" : String(r.high), text: r.text || "",
    criticalLow: r.criticalLow === undefined ? "" : String(r.criticalLow), criticalHigh: r.criticalHigh === undefined ? "" : String(r.criticalHigh), provisional: !!r.provisional, basis: r.basis || "",
  })),
});

/** Editor state for one template field -> API settings (only what was entered). */
export const fromUiFieldConfig = (field, ui = {}) => {
  const out = {};
  if (`${ui.label || ""}`.trim()) out.label = ui.label.trim();
  if (`${ui.referenceText || ""}`.trim()) out.referenceText = ui.referenceText.trim();
  if (isNumericType(field.type)) {
    if (`${ui.unit || ""}`.trim()) out.unit = ui.unit.trim();
    if (field.type !== "numeric") { const p = numOrUndef(ui.precision); if (p !== undefined) out.precision = p; }
    // There is no "lowest / highest allowed value" any more. Quick values are the few usual results of a field (urine pH...), offered as a dropdown.
    const quick = parseOptions(ui.quickValuesText).filter((x) => /^[+-]?\d+(\.\d+)?$/.test(x));
    if (quick.length) out.quickValues = [...new Set(quick)];
  }
  if (field.type === "text") { const m = numOrUndef(ui.maxLength); if (m !== undefined) out.maxLength = m; }
  if (field.type === "dropdown" || field.type === "multiselect") { const opts = parseOptions(ui.optionsText); if (opts.length) out.options = opts; }
  if (field.type === "dropdown") {
    if (ui.allowCustom) out.allowCustom = true;
    // A default that is no longer one of the options (the list was edited) is dropped here instead of failing on the server.
    const def = `${ui.defaultValue || ""}`.trim().toLowerCase();
    const match = def ? (out.options || []).find((o) => o.toLowerCase() === def) : undefined;
    if (match) out.defaultValue = match;
  }
  if (field.type === "posneg" && (ui.defaultValue === "positive" || ui.defaultValue === "negative")) out.defaultValue = ui.defaultValue;
  const ranges = (ui.ranges || []).map(compactRange);
  if (ranges.length) out.referenceRanges = ranges;
  return out;
};

/**
 * Shortcuts for the options box: each fills the list in one click and can be edited afterwards. They are conveniences for the Super
 * Admin, never applied on their own and never a result value: a test only has the options its editor saved.
 */
export const OPTION_SHORTCUTS = [
  { key: "grades", label: "Negative, Trace, 1+ to 4+", options: ["Negative", "Trace", "1+", "2+", "3+", "4+"] },
  { key: "present", label: "Absent / Present", options: ["Absent", "Present"] },
  { key: "amount", label: "Nil, Few, Moderate, Plenty", options: ["Nil", "Few", "Moderate", "Plenty"] },
  { key: "detected", label: "Not detected / Detected", options: ["Not detected", "Detected"] },
];
/** The options text after a shortcut: it REPLACES the list (the Super Admin sees the result and can edit or undo it). */
export const applyOptionShortcut = (key) => optionsText((OPTION_SHORTCUTS.find((s) => s.key === key) || { options: [] }).options);

export const toUiFieldConfigs = (fieldConfig = {}) => Object.fromEntries(Object.entries(fieldConfig).map(([code, cfg]) => [code, toUiFieldConfig(cfg)]));

/** Whole editor field map -> API `fieldConfig`: one entry per template field that has any setting. */
export const fromUiFieldConfigs = (fields, uiByCode = {}) => {
  const out = {};
  for (const f of fields) { const cfg = fromUiFieldConfig(f, uiByCode[f.code]); if (Object.keys(cfg).length) out[f.code] = cfg; }
  return out;
};

/** The request body for creating or updating a test. `hmsTestId` is only sent on create (it cannot change). */
export const buildTestBody = (form, fields) => {
  const body = {
    name: form.name, description: form.description, container: form.container || "", collectionInstructions: form.collectionInstructions || "",
    processingMethod: form.processingMethod || "", turnaroundHours: `${form.turnaroundHours ?? ""}`.trim() === "" ? undefined : Number(form.turnaroundHours), categoryCode: form.categoryCode || undefined,
    sampleRequirements: (form.sampleTypeCodes || []).map((c) => ({ sampleTypeCode: c })),
    templateCode: form.templateCode || undefined,
    fieldConfig: fromUiFieldConfigs(fields, form.ui),
    // Pricing (not versioned content): the price of every priced field of the template in use. A blank box = no price = not orderable.
    fieldPrices: fromUiPrices(fields, form.prices),
    active: !!form.active,
  };
  // The Administrator's minimum percentage: a blank box leaves the stored value alone (the server treats "omitted" as unchanged).
  if (String(form.minPct ?? "").trim() !== "") body.minPricePercent = parsePercent(form.minPct);
  if (form.templateCode && form.templateVersion) body.templateVersion = form.templateVersion;
  if (form.isNew) { body.code = form.code; body.hmsTestId = form.hmsTestId; } else if (form.version) body.expectedVersion = form.version;
  return body;
};
