import { parsePercent, percentOf, testPrices } from "./labCharge.js";

/**
 * Pure helpers for pricing a test's template fields (Super Admin, Configuration > Tests). A field with a price is an orderable
 * "attribute" of that test; a blank price means the field is not offered at registration and not entered by the technician.
 * Prices are PKR. The server validates everything again (lm/config/tests.js).
 */
export const MAX_FIELD_PRICE = 10000000;

/** The free-text Comments field is never priced or ordered: optional on every test, entered by the lab at result time. */
export const isCommentField = (f) => /^comments?$/i.test(String((f && (f.code || f.label)) || "").trim()) || /^comments?$/i.test(String((f && f.label) || "").trim());

/**
 * One price box. "" = not priced. Otherwise a number from 0 to 10,000,000 with at most two decimals (0 = free but orderable).
 * @returns {{ blank: boolean, ok: boolean, value?: number, error?: string }}
 */
export const parseFieldPrice = (text) => {
  const t = String(text ?? "").trim().replace(/,/g, "");
  if (t === "") return { blank: true, ok: true };
  const n = Number(t);
  if (!Number.isFinite(n)) return { blank: false, ok: false, error: "Enter the price as a number (PKR)." };
  if (n < 0 || n > MAX_FIELD_PRICE) return { blank: false, ok: false, error: `The price must be between 0 and ${MAX_FIELD_PRICE.toLocaleString("en-US")}.` };
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-7) return { blank: false, ok: false, error: "Use at most two decimal places." };
  return { blank: false, ok: true, value: Math.round(n * 100) / 100 };
};

/** Stored `fieldPrices` ({ CODE: 120 }) -> the text boxes ({ CODE: "120" }). */
export const toUiPrices = (fieldPrices) => Object.fromEntries(Object.entries(fieldPrices || {}).filter(([code]) => !isCommentField({ code })).map(([code, v]) => [code, String(v)]));

/** Text boxes -> API `fieldPrices`: only fields of the template in use, blanks left out. Invalid boxes are skipped (see validateFieldPrices). */
export const fromUiPrices = (fields, ui) => {
  const out = {};
  for (const f of fields || []) { if (isCommentField(f)) continue; const p = parseFieldPrice((ui || {})[f.code]); if (p.ok && !p.blank) out[f.code] = p.value; }
  return out;
};

/** { CODE: message } for every price box that is not blank and not a valid price (empty object = fine). */
export const validateFieldPrices = (fields, ui) => {
  const errs = {};
  for (const f of fields || []) { if (isCommentField(f)) continue; const p = parseFieldPrice((ui || {})[f.code]); if (!p.ok) errs[f.code] = p.error; }
  return errs;
};

/** What the Administrator sees above the field list: how many fields are priced, the full price and the minimum it gives. */
export const pricingSummary = (fields, ui, minPercentText) => {
  const priced = (fields || []).filter((f) => !isCommentField(f)).map((f) => ({ code: f.code, p: parseFieldPrice((ui || {})[f.code]) })).filter((x) => x.p.ok && !x.p.blank);
  let typed = null; let minError = "";
  if (String(minPercentText ?? "").trim() !== "") { try { typed = parsePercent(minPercentText); } catch (e) { minError = e.message; } }
  const t = testPrices(priced.map((x) => ({ price: x.p.value })), typed === null ? 0 : typed);
  return { pricedCount: priced.length, fieldCount: (fields || []).length, byField: priced.length > 0, fullPrice: t.fullPrice, minPercent: t.minPercent, minPrice: t.minPrice, minError };
};

/** The minimum percentage text for the form from a stored test ("" when never set). */
export const toUiMinPercent = (stored) => (stored === undefined || stored === null ? "" : String(percentOf(stored)));
