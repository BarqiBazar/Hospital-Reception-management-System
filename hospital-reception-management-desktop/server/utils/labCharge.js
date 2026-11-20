/**
 * Attribute-priced laboratory test: what the patient is charged for ONE test.
 *
 *   Full Test Price      = sum of ALL active attribute prices of the test
 *   Minimum Test Price   = Full Test Price x the test's Admin-configured minimum percentage
 *   Selected Total       = sum of the attributes the doctor advised
 *   Final Patient Price  = max(Selected Total, Minimum Test Price)
 *
 * The minimum is worked out PER TEST (never against the combined price of an order) and the percentage is whatever the
 * Administrator configured for that test (0 = no minimum). Money is handled in whole paisa, so 1000 x 40% is exactly 400.
 *
 * Pure (no database, no clock). The reception screen carries a mirror of this file
 * (interface/src/features/lm/utils/labCharge.js); a parity test keeps the two identical. The server's result is the only one billed.
 */

const toPaisa = (n) => Math.round((Number(n) || 0) * 100);
const fromPaisa = (p) => p / 100;
/** Round half up to a whole paisa without floating-point drift (1.005 -> 1.01). */
const roundPaisa = (x) => Math.round(Number.isFinite(x) ? x + 1e-9 : 0);

const MAX_PERCENT = 100;

/**
 * Validate an Admin-entered minimum percentage. Returns the number (at most 2 decimals) or throws a RangeError whose message
 * is shown to the Administrator. `undefined`/`null`/"" mean "not set" = 0.
 */
const parsePercent = (value) => {
  if (value === undefined || value === null || value === "") return 0;
  const n = typeof value === "string" ? Number(value.trim()) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new RangeError("Enter the minimum price as a percentage number, for example 40.");
  if (n < 0 || n > MAX_PERCENT) throw new RangeError(`The minimum price percentage must be between 0 and ${MAX_PERCENT}.`);
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-7) throw new RangeError("Use at most two decimal places for the percentage.");
  return Math.round(n * 100) / 100;
};

/** A percentage stored on a test, read defensively (anything unusable counts as "not set"). */
const percentOf = (value) => {
  try { return parsePercent(value); } catch (e) { return 0; }
};

/**
 * The full / minimum prices of a test (no selection involved).
 * @param {Array<{price:number}>} activeAttributes
 * @param {number} minPercent
 */
const testPrices = (activeAttributes, minPercent) => {
  const pct = percentOf(minPercent);
  const fullP = (activeAttributes || []).reduce((s, a) => s + toPaisa(a && a.price), 0);
  const minP = roundPaisa((fullP * pct) / 100);
  return { fullPrice: fromPaisa(fullP), minPercent: pct, minPrice: fromPaisa(minP) };
};

/**
 * The charge for one test.
 * @param {object} p
 * @param {Array<{id:string,price:number}>} p.attributes   every ACTIVE attribute of the test (the Full Test Price is their sum)
 * @param {string[]} p.selectedIds                         attribute ids the doctor advised
 * @param {number} p.minPercent                            the test's configured minimum percentage
 * @returns {{ chosen: object[], missing: string[], selectedTotal: number, fullPrice: number, minPercent: number, minPrice: number,
 *             minimumApplied: boolean, finalPrice: number }}
 *   `missing` = selected ids that are not active attributes of this test (the caller refuses the order). With nothing chosen the
 *   final price is 0: a test is never charged without at least one attribute.
 */
const chargeFor = ({ attributes, selectedIds, minPercent }) => {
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

/** The snapshot stored on the billed test line (`fee.tests[i].pricing`): everything needed to explain the charge later. */
const snapshotOf = (c) => ({
  model: "attributes", selectedTotal: c.selectedTotal, fullPrice: c.fullPrice, minPercent: c.minPercent,
  minPrice: c.minPrice, minimumApplied: c.minimumApplied, finalPrice: c.finalPrice,
});

module.exports = { chargeFor, testPrices, parsePercent, percentOf, snapshotOf, MAX_PERCENT };
