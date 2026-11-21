import test from "node:test";
import assert from "node:assert/strict";
import { testLabel } from "../src/utils/testLabel.js";

test("testLabel appends the ordered fields (attributes)", () => {
  assert.equal(testLabel({ name: "CBC" }), "CBC");
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }, { name: "WBC" }] }), "CBC (Hb, WBC)");
});

test("testLabel marks a charge lifted to the Administrator's minimum", () => {
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }], pricing: { minimumApplied: true, minPercent: 40 } }), "CBC (Hb) [min 40%]");
  assert.equal(testLabel({ name: "CBC", attributes: [{ name: "Hb" }], pricing: { minimumApplied: false, minPercent: 40 } }), "CBC (Hb)");
  assert.equal(testLabel({ name: "ESR", pricing: { minimumApplied: true, minPercent: 40 } }), "ESR", "only lines billed by field carry the marker");
});
