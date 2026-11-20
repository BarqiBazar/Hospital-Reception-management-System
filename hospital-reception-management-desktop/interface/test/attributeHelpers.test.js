import test from "node:test";
import assert from "node:assert/strict";
import { suggestCode, attributeSummary, selectedSum, validateAttributeForm, r2 } from "../src/features/lm/utils/attributeHelpers.js";
import { testLabel } from "../src/utils/testLabel.js";

test("suggestCode builds a valid short code", () => {
  assert.equal(suggestCode("Hemoglobin (Hb)"), "HEMOGLOBIN_HB");
  assert.equal(suggestCode("  "), "");
  assert.ok(suggestCode("x".repeat(80)).length <= 32);
});
test("summary counts only active attributes and totals them", () => {
  const s = attributeSummary([{ active: true, price: 100.1 }, { active: true, price: 50.2 }, { active: false, price: 999 }]);
  assert.deepEqual(s, { count: 3, activeCount: 2, total: 150.3, byAttribute: true });
  assert.equal(attributeSummary([]).byAttribute, false);
});
test("selectedSum adds only the ticked attributes", () => {
  const row = { attributes: [{ id: "T:A", price: 10 }, { id: "T:B", price: 20.5 }, { id: "T:C", price: 5 }] };
  assert.equal(selectedSum(row, ["T:A", "T:B"]), 30.5);
  assert.equal(selectedSum(row, []), 0);
  assert.equal(selectedSum({}, ["x"]), 0);
});
test("form validation", () => {
  assert.deepEqual(Object.keys(validateAttributeForm({ name: "", code: "", price: null, active: true, fieldCodes: [] })).sort(), ["code", "fieldCodes", "name", "price"]);
  assert.deepEqual(validateAttributeForm({ name: "Hb", code: "HB", price: 0, active: true, fieldCodes: ["N"] }), {});
  assert.equal(validateAttributeForm({ name: "Hb", price: -1, active: false, fieldCodes: [] }, { editing: true }).price, "The price cannot be negative.");
  assert.equal(r2(1.005 * 100) > 0, true);
});
test("testLabel appends ordered attributes", () => {
  assert.equal(testLabel({ name: "CBC" }), "CBC");
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }, { name: "WBC" }] }), "CBC (Hb, WBC)");
});

test("describeAttributeFields reads type, unit and reference range from the mapped template fields", async () => {
  const { describeAttributeFields } = await import("../src/features/lm/utils/attributeHelpers.js");
  const fields = [{ code: "HB", label: "Hemoglobin", type: "decimal" }, { code: "RH", label: "Rh factor", type: "dropdown" }, { code: "N", label: "Note", type: "text" }];
  const cfg = { HB: { unit: "g/dL", referenceRanges: [{ gender: "male", low: 13, high: 17 }, { gender: "female", low: 12, high: 15 }] }, RH: { options: ["Positive", "Negative"], referenceText: "Rh typed" } };
  const out = describeAttributeFields({ fieldCodes: ["HB", "RH", "N", "GONE"] }, fields, cfg);
  assert.deepEqual(out.map((o) => o.code), ["HB", "RH", "N", "GONE"]);
  assert.equal(out[0].typeLabel, "Decimal number"); assert.equal(out[0].unit, "g/dL"); assert.equal(out[0].range, "male: 13 - 17; female: 12 - 15");
  assert.equal(out[1].typeLabel, "Dropdown (one choice)"); assert.deepEqual(out[1].options, ["Positive", "Negative"]); assert.equal(out[1].range, "Rh typed");
  assert.equal(out[2].typeLabel, "Text"); assert.equal(out[2].unit, ""); assert.equal(out[2].range, "");
  assert.equal(out[3].label, "GONE", "a field missing from the template falls back to its code");
});

test("testLabel marks a charge lifted to the Administrator's minimum", () => {
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }], pricing: { minimumApplied: true, minPercent: 40 } }), "CBC (Hb) [min 40%]");
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }], pricing: { minimumApplied: false, minPercent: 40 } }), "CBC (Hb)");
  assert.equal(testLabel({ name: "ESR", pricing: { minimumApplied: true, minPercent: 40 } }), "ESR", "only attribute lines carry the marker");
});
