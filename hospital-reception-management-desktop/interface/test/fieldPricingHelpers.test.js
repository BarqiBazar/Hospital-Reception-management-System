import test from "node:test";
import assert from "node:assert/strict";
import { parseFieldPrice, toUiPrices, fromUiPrices, validateFieldPrices, pricingSummary, toUiMinPercent } from "../src/features/lm/utils/fieldPricingHelpers.js";
import { buildTestBody } from "../src/features/lm/utils/testConfigHelpers.js";
import { allAttributeIds } from "../src/features/lm/utils/registrationCatalogue.js";
import { chargeForRow } from "../src/features/lm/utils/labCharge.js";

const FIELDS = [{ code: "HGB", label: "Hemoglobin", type: "decimal" }, { code: "RBC", label: "RBC", type: "decimal" }, { code: "WBC", label: "WBC", type: "decimal" }, { code: "NOTE", label: "Comments", type: "text" }];

test("a price box: blank = not priced, 0 = free, numbers only, 0..10,000,000, two decimals", () => {
  assert.deepEqual(parseFieldPrice(""), { blank: true, ok: true });
  assert.deepEqual(parseFieldPrice("   "), { blank: true, ok: true });
  assert.deepEqual(parseFieldPrice(undefined), { blank: true, ok: true });
  assert.deepEqual(parseFieldPrice("0"), { blank: false, ok: true, value: 0 });
  assert.deepEqual(parseFieldPrice("1,250.5"), { blank: false, ok: true, value: 1250.5 });
  assert.equal(parseFieldPrice("12.345").ok, false);
  for (const bad of ["abc", "-1", "10000001", "1e400", "NaN"]) assert.equal(parseFieldPrice(bad).ok, false, `rejects ${bad}`);
  assert.equal(parseFieldPrice("10000000").ok, true);
});

test("stored prices round-trip through the text boxes; only fields of the template in use are sent; blanks are left out", () => {
  assert.deepEqual(toUiPrices({ HGB: 120, RBC: 0 }), { HGB: "120", RBC: "0" });
  assert.deepEqual(toUiPrices(undefined), {});
  const ui = { HGB: "120", RBC: "", WBC: "0", OLDFIELD: "5", NOTE: "  " };
  assert.deepEqual(fromUiPrices(FIELDS, ui), { HGB: 120, WBC: 0 });                 // RBC blank, NOTE blank, OLDFIELD not in the template
  assert.deepEqual(fromUiPrices(FIELDS, undefined), {});
  assert.deepEqual(fromUiPrices([], ui), {});
});

test("validation points at each bad box; a clean form has no errors", () => {
  assert.deepEqual(validateFieldPrices(FIELDS, { HGB: "120", RBC: "" }), {});
  const errs = validateFieldPrices(FIELDS, { HGB: "abc", RBC: "5", WBC: "-3" });
  assert.deepEqual(Object.keys(errs).sort(), ["HGB", "WBC"]);
});

test("the pricing panel: priced count, full price, minimum percentage and minimum price (same maths the server bills with)", () => {
  const ui = { HGB: "150", RBC: "100", WBC: "50", NOTE: "" };
  const s = pricingSummary(FIELDS, ui, "40");
  assert.deepEqual([s.pricedCount, s.fieldCount, s.byField, s.fullPrice, s.minPercent, s.minPrice, s.minError], [3, 4, true, 300, 40, 120, ""]);
  assert.deepEqual([pricingSummary(FIELDS, ui, "").minPercent, pricingSummary(FIELDS, ui, "").minPrice], [0, 0], "a blank percentage = no minimum");
  assert.match(pricingSummary(FIELDS, ui, "150").minError, /between 0 and 100/);
  const none = pricingSummary(FIELDS, { HGB: "", RBC: "" }, "40");
  assert.deepEqual([none.pricedCount, none.byField, none.fullPrice, none.minPrice], [0, false, 0, 0]);
  assert.equal(pricingSummary(FIELDS, { HGB: "oops", RBC: "100" }, "").pricedCount, 1, "an invalid box is not counted as priced");
  assert.equal(toUiMinPercent(undefined), ""); assert.equal(toUiMinPercent(40), "40"); assert.equal(toUiMinPercent("garbage"), "0");
});

test("the save body carries the field prices and the minimum percentage; a blank percentage is left out (= unchanged)", () => {
  const base = { isNew: false, code: "TA", name: "N", categoryCode: "C", hmsTestId: "i-x", sampleTypeCodes: [], templateCode: "TP", templateVersion: 2, ui: {}, active: true, version: 4 };
  const body = buildTestBody({ ...base, prices: { HGB: "150", RBC: "", WBC: "0" }, minPct: "40" }, FIELDS);
  assert.deepEqual(body.fieldPrices, { HGB: 150, WBC: 0 }); assert.equal(body.minPricePercent, 40);
  const blank = buildTestBody({ ...base, prices: {}, minPct: "" }, FIELDS);
  assert.deepEqual(blank.fieldPrices, {}, "an empty map is sent so clearing every price works");
  assert.equal(Object.prototype.hasOwnProperty.call(blank, "minPricePercent"), false);
  assert.equal(buildTestBody({ ...base, prices: { HGB: "5" }, minPct: "0" }, FIELDS).minPricePercent, 0, "an explicit 0 is sent");
  assert.throws(() => buildTestBody({ ...base, prices: {}, minPct: "150" }, FIELDS), RangeError);
});

test("the picker default: picking a test ticks EVERY field and the price is the sum; unticking one lowers it; unticking all removes the test", () => {
  const row = { pricing: "attributes", minPercent: 0, attributes: [{ id: "T:HGB", price: 150 }, { id: "T:RBC", price: 100 }, { id: "T:WBC", price: 50 }] };
  const ids = allAttributeIds(row);
  assert.deepEqual(ids, ["T:HGB", "T:RBC", "T:WBC"]);
  assert.equal(chargeForRow(row, ids).finalPrice, 300);
  assert.equal(chargeForRow(row, ids.filter((x) => x !== "T:RBC")).finalPrice, 200);
  assert.equal(chargeForRow(row, []).finalPrice, 0);
  // with an Administrator minimum, unticking never takes the price below it
  const withMin = { ...row, minPercent: 80 };
  assert.equal(chargeForRow(withMin, allAttributeIds(withMin)).finalPrice, 300);
  assert.equal(chargeForRow(withMin, ["T:WBC"]).finalPrice, 240);
  // a whole-test row has nothing to tick
  assert.deepEqual(allAttributeIds({ pricing: "test", price: 5, attributes: [] }), []);
  assert.deepEqual(allAttributeIds(null), []);
});
