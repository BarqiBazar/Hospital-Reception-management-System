/**
 * Laboratory screens: the pure logic behind them. Fixtures are obviously fake; nothing medical is invented.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ACTION_LABEL, classifyScan, commonTypes, isSelectable, linesNeedingReplacement, missingTypes, sampleActions } from "../src/features/lm/utils/sampleHelpers.js";
import { buildTestBody, fromUiFieldConfig, fromUiFieldConfigs, toUiFieldConfig } from "../src/features/lm/utils/testConfigHelpers.js";
import { allFieldCodes, compactRange, newField, newSection, nextCode, numOrUndef, optionsText, parseOptions, rangeText } from "../src/features/lm/utils/templateHelpers.js";
import { MAX_DEPTH, descendantsOf, flattenTree } from "../src/features/lm/utils/categoryTree.js";

// ---- samples ---------------------------------------------------------------------------------------------------
const line = (lineNo, types, over = {}) => ({ lineNo, name: `Test ${lineNo}`, configStatus: "configured", test: { code: `T${lineNo}`, sampleRequirements: types.map((t) => ({ sampleTypeCode: t })) }, ...over });
const sample = (id, type, lineNos, status = "collected") => ({ sampleId: id, sampleTypeCode: type, lineNos, status });

test("a line is offered for a new sample only while it still needs a sample type", () => {
  const l1 = line(1, ["A"]);
  assert.deepEqual(missingTypes(l1, []), ["A"]);
  assert.equal(isSelectable(l1, []), true);
  assert.equal(isSelectable(l1, [sample("S1", "A", [1])]), false, "already covered");
  assert.equal(isSelectable(l1, [sample("S1", "A", [1], "rejected")]), true, "a rejected sample does not cover it");
  assert.deepEqual(missingTypes(line(2, ["A", "B"]), [sample("S1", "A", [2])]), ["B"]);
});

test("unconfigured or inactive tests are never offered", () => {
  assert.deepEqual(missingTypes(line(1, ["A"], { configStatus: "not_configured", test: null }), []), []);
  assert.deepEqual(missingTypes(line(1, ["A"], { configStatus: "inactive" }), []), []);
  assert.equal(isSelectable(line(1, ["A"], { configStatus: "inactive" }), []), false);
});

test("one sample for several tests: only sample types shared by EVERY ticked test are offered", () => {
  const a = line(1, ["A"]); const b = line(2, ["A"]); const c = line(3, ["B"]); const d = line(4, ["A", "B"]);
  assert.deepEqual(commonTypes([a, b], []), ["A"]);
  assert.deepEqual(commonTypes([a, c], []), [], "no shared type");
  assert.deepEqual(commonTypes([a, d], []), ["A"]);
  assert.deepEqual(commonTypes([c, d], []).sort(), ["B"]);
  assert.deepEqual(commonTypes([], []), []);
  // line 4 already has an A sample, so it only needs B; line 1 needs A: nothing is shared any more
  assert.deepEqual(commonTypes([a, d], [sample("S1", "A", [4])]), []);
  assert.deepEqual(commonTypes([c, d], [sample("S1", "A", [4])]), ["B"]);
});

test("the actions offered follow the sample status and the technician's flags", () => {
  const full = { create: true, edit: true }; const viewOnly = {}; const createOnly = { create: true };
  assert.deepEqual(sampleActions({ status: "collected" }, full), ["receive", "reject"]);
  assert.deepEqual(sampleActions({ status: "received" }, full), ["start", "reject"]);
  assert.deepEqual(sampleActions({ status: "processing" }, full), ["complete", "reject"]);
  assert.deepEqual(sampleActions({ status: "completed" }, full), []);
  assert.deepEqual(sampleActions({ status: "rejected" }, full), []);
  assert.deepEqual(sampleActions({ status: "collected" }, viewOnly), []);
  assert.deepEqual(sampleActions({ status: "collected" }, createOnly), [], "create alone cannot receive");
  assert.deepEqual(Object.keys(ACTION_LABEL).sort(), ["complete", "receive", "reject", "start"]);
});

test("replacement offers exactly the tests that still wait for a recollection", () => {
  const lines = [{ lineNo: 1, needsRecollection: true }, { lineNo: 2, needsRecollection: false }, { lineNo: 3, needsRecollection: true }];
  assert.deepEqual(linesNeedingReplacement({ lineNos: [1, 2] }, lines), [1]);
  assert.deepEqual(linesNeedingReplacement({ lineNos: [1, 3] }, lines), [1, 3]);
  assert.deepEqual(linesNeedingReplacement({ lineNos: [2] }, lines), []);
});

test("the scan box tells a sample barcode from an order number", () => {
  assert.deepEqual(classifyScan("L-261112-0001"), { kind: "sample", value: "L-261112-0001" });
  assert.deepEqual(classifyScan("  L-261112-0001\n"), { kind: "sample", value: "L-261112-0001" }, "scanner whitespace is trimmed");
  assert.deepEqual(classifyScan("R-1001"), { kind: "order", value: "R-1001" });
  assert.deepEqual(classifyScan("l-261112-0001"), { kind: "sample", value: "L-261112-0001" }, "typed in lower case still finds the sample");
  assert.deepEqual(classifyScan("   "), { kind: "empty", value: "" });
  assert.deepEqual(classifyScan(null), { kind: "empty", value: "" });
});

// ---- test configuration: nothing is invented ---------------------------------------------------------------------
const F = (type, code = "F") => ({ code, label: "Field", type, required: true });

test("NOTHING IS INVENTED: empty boxes stay empty and are left out of the request", () => {
  for (const type of ["numeric", "decimal", "percentage", "text", "dropdown", "multiselect", "posneg"]) {
    assert.deepEqual(fromUiFieldConfig(F(type), toUiFieldConfig({})), {}, type);
    assert.deepEqual(fromUiFieldConfig(F(type), undefined), {}, type);
  }
  assert.deepEqual(fromUiFieldConfigs([F("decimal", "A"), F("text", "B")], {}), {});
});

test("what the Super Admin types is converted exactly: unit, decimals, limits, options, ranges", () => {
  const ui = { label: " My label ", unit: " u ", precision: "2", min: "0", max: "10.5", quickValuesText: "5.0\n 5.5 \nabc\n5.5", maxLength: "", optionsText: "", referenceText: " note ",
    ranges: [{ gender: "male", ageMinYears: "0", ageMaxYears: "18", low: "1", high: "2", text: "" }, { gender: "any", ageMinYears: "", ageMaxYears: "", low: "", high: "9", text: "t" }] };
  assert.deepEqual(fromUiFieldConfig(F("decimal"), ui), {
    label: "My label", referenceText: "note", unit: "u", precision: 2, quickValues: ["5.0", "5.5"],      // no lowest/highest allowed value; non-numbers dropped; duplicates removed
    referenceRanges: [{ gender: "male", ageMinYears: 0, ageMaxYears: 18, low: 1, high: 2 }, { gender: "any", high: 9, text: "t" }],
  });
  assert.deepEqual(fromUiFieldConfig(F("numeric"), { ...ui, precision: "5" }).precision, undefined, "a whole-number field sends no decimals");
  assert.equal(fromUiFieldConfig(F("percentage"), ui).precision, 2);
});

test("type-specific boxes only travel for their own field type", () => {
  const ui = { unit: "u", precision: "2", min: "1", max: "2", maxLength: "50", optionsText: "a\n b \n\nc", ranges: [] };
  assert.deepEqual(fromUiFieldConfig(F("text"), ui), { maxLength: 50 });
  assert.deepEqual(fromUiFieldConfig(F("dropdown"), ui), { options: ["a", "b", "c"] });
  assert.deepEqual(fromUiFieldConfig(F("multiselect"), ui), { options: ["a", "b", "c"] });
  assert.deepEqual(fromUiFieldConfig(F("posneg"), ui), {});
});

test("stored settings round-trip through the editor unchanged", () => {
  const cfg = { label: "L", unit: "u", precision: 3, quickValues: ["1", "2.5"], referenceText: "r", referenceRanges: [{ gender: "female", ageMinYears: 12, low: 1, high: 2 }] };
  assert.deepEqual(fromUiFieldConfig(F("decimal"), toUiFieldConfig(cfg)), cfg);
  const opts = { options: ["x", "y"], referenceText: "n" };
  assert.deepEqual(fromUiFieldConfig(F("dropdown"), toUiFieldConfig(opts)), opts);
});

test("the request body: hmsTestId and code only on create, expectedVersion only on update, template version pinned", () => {
  const fields = [F("decimal", "FA")];
  const create = buildTestBody({ isNew: true, code: "TA", name: "N", description: "", categoryCode: "C", hmsTestId: "i-x", sampleTypeCodes: ["SA"], templateCode: "TP", templateVersion: 2, ui: { FA: { precision: "1" } }, active: false }, fields);
  assert.equal(create.code, "TA"); assert.equal(create.hmsTestId, "i-x"); assert.equal(create.expectedVersion, undefined); assert.equal(create.templateVersion, 2);
  assert.deepEqual(create.sampleRequirements, [{ sampleTypeCode: "SA" }]); assert.deepEqual(create.fieldConfig, { FA: { precision: 1 } }); assert.equal(create.active, false);
  const update = buildTestBody({ isNew: false, code: "TA", name: "N", categoryCode: "C", hmsTestId: "i-x", sampleTypeCodes: [], templateCode: "", templateVersion: null, ui: {}, active: true, version: 4 }, []);
  assert.equal(update.code, undefined); assert.equal(update.hmsTestId, undefined); assert.equal(update.expectedVersion, 4);
  assert.equal(update.templateCode, undefined); assert.equal(update.templateVersion, undefined); assert.deepEqual(update.fieldConfig, {});
});

// ---- template editor helpers -----------------------------------------------------------------------------------
test("new sections and fields always get unique codes", () => {
  assert.equal(nextCode("F", []), "F1"); assert.equal(nextCode("F", ["F1", "F2"]), "F3"); assert.equal(nextCode("F", ["f1"]), "F2", "case-insensitive");
  const s = newSection(["S1"], ["F1"]);
  assert.equal(s.code, "S2"); assert.equal(s.fields.length, 1); assert.notEqual(s.fields[0].code, "F1");
  assert.deepEqual(allFieldCodes({ sections: [{ fields: [{ code: "A" }, { code: "B" }] }, { fields: [{ code: "C" }] }] }), ["A", "B", "C"]);
  assert.equal(newField(["F1", "F2"]).code, "F3");
  assert.equal(newField([]).type, "text");
});

test("range text, option lists and number boxes", () => {
  assert.equal(rangeText({ gender: "male", ageMinYears: 0, ageMaxYears: 18, low: 1, high: 2 }), "male, 0-18 y: 1 - 2");
  assert.equal(rangeText({ gender: "any", low: 3 }), ">= 3");
  assert.equal(rangeText({ gender: "any", high: 3 }), "<= 3");
  assert.equal(rangeText({ gender: "female", ageMinYears: 12, text: "note" }), "female, 12-up y: note");
  assert.equal(rangeText(null), "");
  assert.deepEqual(parseOptions(" a \r\n\r\n b\n"), ["a", "b"]); assert.deepEqual(parseOptions(""), []); assert.equal(optionsText(["a", "b"]), "a\nb"); assert.equal(optionsText(undefined), "");
  assert.equal(numOrUndef(""), undefined); assert.equal(numOrUndef(null), undefined); assert.equal(numOrUndef("0"), 0); assert.equal(numOrUndef("2.5"), 2.5); assert.ok(Number.isNaN(numOrUndef("abc")));
  assert.deepEqual(compactRange({ gender: "", ageMinYears: "", low: "5", high: "", text: " " }), { gender: "any", low: 5 });
});

// ---- category tree -----------------------------------------------------------------------------------------------
const cat = (code, parentCode = null, active = true) => ({ code, name: code, parentCode, active });

test("the category tree lists parents first with their depth, sorted by code", () => {
  const rows = flattenTree([cat("B2", "A"), cat("A"), cat("C3", "B2"), cat("B1", "A"), cat("Z")]);
  assert.deepEqual(rows.map((r) => [r.code, r.depth]), [["A", 1], ["B1", 2], ["B2", 2], ["C3", 3], ["Z", 1]]);
  assert.equal(MAX_DEPTH, 3);
  assert.deepEqual(descendantsOf("A", [cat("A"), cat("B", "A"), cat("C", "B"), cat("D")]).sort(), ["B", "C"]);
});

test("a corrupt cycle in the data never hangs the screen", () => {
  const rows = flattenTree([cat("A", "B"), cat("B", "A"), cat("C")]);
  assert.deepEqual(rows.map((r) => r.code), ["C"], "cyclic nodes are unreachable from the top and are simply not listed");
});

// ---- tests that are no longer in Hospital Setup ---------------------------------------------------------------------
import { filterTests as _filterTests, joinTests as _joinTests, notInHospitalSetup, removable } from "../src/features/lm/utils/priceListHelpers.js";

test("a laboratory test whose Hospital Setup test is gone is detected; only ACTIVE ones can be removed", () => {
  const tests = [
    { code: "A", name: "Alive", hmsTestId: "i-a", active: true, categoryCode: "c" },
    { code: "B", name: "Gone", hmsTestId: "i-b", active: true, categoryCode: "c" },
    { code: "C", name: "Gone and already removed", hmsTestId: "i-c", active: false, categoryCode: "c" },
    { code: "D", name: "Draft, still in Hospital Setup", hmsTestId: "i-d", active: false, categoryCode: "c" },
  ];
  const rows = _joinTests(tests, [{ id: "i-a", price: 100 }, { id: "i-d", price: 50 }]);
  assert.deepEqual(rows.filter(notInHospitalSetup).map((t) => t.code), ["B", "C"]);
  assert.deepEqual(removable(rows).map((t) => t.code), ["B"], "an already-removed test is not offered again");
});

test("a removed test leaves the normal lists but is still found under Draft / inactive (so it can be restored)", () => {
  const rows = _joinTests([
    { code: "A", name: "Alive", hmsTestId: "i-a", active: true }, { code: "C", name: "Removed", hmsTestId: "i-c", active: false }, { code: "D", name: "Draft", hmsTestId: "i-d", active: false },
  ], [{ id: "i-a", price: 100 }, { id: "i-d", price: 50 }]);
  const codes = (status) => _filterTests(rows, [], { status }).map((t) => t.code);
  assert.deepEqual(codes("all"), ["A", "D"], "removed C is hidden, an ordinary draft D is not");
  assert.deepEqual(codes("inactive"), ["C", "D"], "but the inactive filter still lists it");
  assert.deepEqual(codes("active"), ["A"]);
});
