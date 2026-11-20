/**
 * Attribute-priced laboratory test: what the patient is charged for ONE test (reception preview).
 *
 *   Full Test Price      = sum of ALL active attribute prices of the test
 *   Minimum Test Price   = Full Test Price x the test's Admin-configured minimum percentage
 *   Selected Total       = sum of the attributes the doctor advised
 *   Final Patient Price  = max(Selected Total, Minimum Test Price)
 *
 * MIRROR of server/utils/labCharge.js. The server owns the rule and bills with its own result; this copy only lets the desk show
 * the same figures while the receptionist ticks attributes. test/labChargeParity.test.js runs both on the same inputs and requires
 * identical output. Money is handled in whole paisa.
 */
const toPaisa = (n) => Math.round((Number(n) || 0) * 100);
const fromPaisa = (p) => p / 100;
const roundPaisa = (x) => Math.round(Number.isFinite(x) ? x + 1e-9 : 0);

export const MAX_PERCENT = 100;

/** Validate an Admin-entered percentage: returns the number (at most 2 decimals) or throws a RangeError with a message to show. */
export const parsePercent = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const n = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new RangeError("Enter the minimum price as a percentage number, for example 40.");
  if (n < 0 || n > MAX_PERCENT) throw new RangeError(`The minimum price percentage must be between 0 and ${MAX_PERCENT}.`);
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-7) throw new RangeError("Use at most two decimal places for the percentage.");
  return Math.round(n * 100) / 100;
};

export const percentOf = (value) => { try { return parsePercent(value); } catch (e) { return 0; } };

/** Full / minimum prices of a test from its ACTIVE attributes and percentage. */
export const testPrices = (activeAttributes, minPercent) => {
  const pct = percentOf(minPercent);
  const fullP = (activeAttributes || []).reduce((s, a) => s + toPaisa(a && a.price), 0);
  const minP = roundPaisa((fullP * pct) / 100);
  return { fullPrice: fromPaisa(fullP), minPercent: pct, minPrice: fromPaisa(minP) };
};

/** The charge for one test given the ticked attribute ids (same result shape as the server). */
export const chargeFor = ({ attributes, selectedIds, minPercent }) => {
  const list = Array.isArray(attributes) ? attributes : [];
  const { fullPrice, minPercent: pct, minPrice } = testPrices(list, minPercent);
  const wanted = [...new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String))];
  const chosen = []; const missing = [];
  for (const id of wanted) {
    const a = list.find((x) => x.id === id);
    if (a) chosen.push(a); else missing.push(id);
  }
  const selP = chosen.reduce((s, a) => s + toPaisa(a.price), 0);
  const finalP = chosen.length ? Math.max(selP, toPaisa(minPrice)) : 0;
  return {
    chosen, missing, selectedTotal: fromPaisa(selP), fullPrice, minPercent: pct, minPrice,
    minimumApplied: chosen.length > 0 && finalP > selP, finalPrice: fromPaisa(finalP),
  };
};

/** The charge of one catalogue row (attribute-priced test) for the ticked attribute ids; uses the row's own percentage. */
export const chargeForRow = (row, ids) => chargeFor({ attributes: (row && row.attributes) || [], selectedIds: ids, minPercent: row && row.minPercent });

/** The snapshot kept on a billed test line (`fee.tests[i].pricing`); the desk's preview carries the same shape as the server's stored one. */
export const snapshotOf = (c) => ({
  model: "attributes", selectedTotal: c.selectedTotal, fullPrice: c.fullPrice, minPercent: c.minPercent,
  minPrice: c.minPrice, minimumApplied: c.minimumApplied, finalPrice: c.finalPrice,
});

/** Rebuild a `chargeFor`-shaped object from a billed/preview test line (attributes + pricing snapshot), for display. */
export const chargeOfLine = (line) => (line && line.pricing && Array.isArray(line.attributes) ? { chosen: line.attributes, missing: [], ...line.pricing } : null);
