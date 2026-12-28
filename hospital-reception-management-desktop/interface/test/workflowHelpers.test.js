/**
 * Shorter laboratory workflow: which tests are ticked for a new sample when an order opens. Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { defaultPick } from "../src/features/lm/utils/sampleHelpers.js";

const line = (lineNo, types, over = {}) => ({ lineNo, configStatus: "configured", test: { sampleRequirements: types.map((t) => ({ sampleTypeCode: t })) }, ...over });

test("every test that still needs a sample and shares a sample type is ticked, so Register is one click", () => {
  assert.deepEqual(defaultPick([line(1, ["EDTA"]), line(2, ["EDTA"])], []), [1, 2]);
  assert.deepEqual(defaultPick([line(1, ["EDTA"])], []), [1]);
});

test("tests that need a different tube are left for a separate registration", () => {
  assert.deepEqual(defaultPick([line(1, ["EDTA"]), line(2, ["SERUM"]), line(3, ["EDTA"])], []), [1, 3]);
});

test("a test that already has a sample, or is not configured, is not ticked", () => {
  const samples = [{ status: "received", lineNos: [1], sampleTypeCode: "EDTA" }];
  assert.deepEqual(defaultPick([line(1, ["EDTA"]), line(2, ["EDTA"]), line(3, ["EDTA"], { configStatus: "not_configured" })], samples), [2]);
  assert.deepEqual(defaultPick([line(1, ["EDTA"])], samples), [], "everything already has a sample");
});

test("a rejected sample frees its test for a new one; nothing is ticked when registering is not possible", () => {
  assert.deepEqual(defaultPick([line(1, ["EDTA"])], [{ status: "rejected", lineNos: [1], sampleTypeCode: "EDTA" }]), [1]);
  assert.deepEqual(defaultPick([line(1, ["EDTA"])], [], false), [], "cancelled order / walk-in / no permission");
});

test("a test that needs two sample types ticks only when the types are common to the whole selection", () => {
  assert.deepEqual(defaultPick([line(1, ["EDTA", "SERUM"]), line(2, ["EDTA"])], []), [1, 2], "EDTA serves both");
  assert.deepEqual(defaultPick([line(1, ["EDTA", "SERUM"]), line(2, ["URINE"])], []), [1]);
});
