/**
 * Result entry form: a missing required value is asked for kindly (never a red error line), real problems stay errors,
 * and there are no lowest/highest allowed values in the editor's conversion.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { groupMessages, missingRequired, realProblemCount } from "../src/features/lm/utils/resultHelpers.js";
import { fromUiFieldConfig, toUiFieldConfig } from "../src/features/lm/utils/testConfigHelpers.js";

const errors = [
  { fieldCode: "A", label: "Alpha", kind: "required", message: "This field is required." },
  { fieldCode: "B", label: "Beta", message: "Enter a whole number." },
];

test("a required-but-empty value is `missing`, not an error line; a real problem stays an error", () => {
  const m = groupMessages({ errors });
  assert.equal(m.A.missing, true);
  assert.deepEqual(m.A.errors, [], "no red 'This field is required.' under the field");
  assert.deepEqual(m.B.errors, ["Enter a whole number."]);
  assert.equal(m.B.missing, undefined);
});

test("missingRequired lists the empty required fields in form order; realProblemCount counts only real problems", () => {
  const m = groupMessages({ errors: [...errors, { fieldCode: "C", kind: "required", message: "This field is required." }] });
  assert.deepEqual(missingRequired(m, [{ code: "C" }, { code: "A" }, { code: "B" }]), ["C", "A"]);
  assert.equal(realProblemCount(m), 1);
  assert.deepEqual(missingRequired({}, [{ code: "A" }]), []);
  assert.equal(realProblemCount(undefined), 0);
});

test("only-required answers leave nothing to flash: zero real problems", () => {
  const m = groupMessages({ errors: [errors[0]] });
  assert.equal(realProblemCount(m), 0);
});

test("the editor no longer offers or sends lowest/highest allowed values; quick values travel for number fields only", () => {
  const ui = toUiFieldConfig({ unit: "u", precision: 1, validation: { min: 4, max: 9 }, quickValues: ["5.0", "5.5"] });
  assert.equal("min" in ui, false); assert.equal("max" in ui, false);
  assert.equal(ui.quickValuesText, "5.0\n5.5");
  const out = fromUiFieldConfig({ code: "PH", type: "decimal" }, { ...ui, min: "4", max: "9" });
  assert.equal(out.validation, undefined, "a stored legacy limit is dropped on the next save");
  assert.deepEqual(out.quickValues, ["5.0", "5.5"]);
  assert.equal(fromUiFieldConfig({ code: "T", type: "text" }, ui).quickValues, undefined);
});
