const { test } = require("node:test");
const assert = require("node:assert");
const { evaluate, structuralProblems, normalize } = require("../../lm/results/validator");

/** Result validation. Fixtures are obviously fake; the rules come from the configuration passed in, never from this file. */
const fields = [
  { code: "N", label: "Whole", type: "numeric", required: true },
  { code: "D", label: "Dec", type: "decimal", required: true },
  { code: "P", label: "Pct", type: "percentage", required: false },
  { code: "T", label: "Text", type: "text", required: false },
  { code: "DD", label: "Drop", type: "dropdown", required: true },
  { code: "MS", label: "Multi", type: "multiselect", required: false },
  { code: "PN", label: "Pos", type: "posneg", required: false },
];
const cfg = {
  N: { validation: { min: 0, max: 10 } },
  D: { unit: "u", precision: 2, validation: { min: 0, max: 100 }, referenceRanges: [
    { gender: "male", ageMinYears: 0, ageMaxYears: 18, low: 1, high: 2 }, { gender: "male", ageMinYears: 18, low: 3, high: 4 }, { gender: "female", low: 5, high: 6 }] },
  P: { precision: 1 }, T: { maxLength: 10 }, DD: { options: ["One", "Two"] }, MS: { options: ["x", "y", "z"] },
};
const good = { N: "5", D: "3.5", DD: "One" };
const run = (values, patient = { age: 40, gender: "male" }, fc = cfg) => evaluate({ fields, fieldConfig: fc, values, patient });
const errOf = (r, code) => (r.errors.find((e) => e.fieldCode === code) || {}).message;

test("a complete valid result has no errors, and values are kept exactly as typed", () => {
  const r = run({ ...good, D: "3.50", T: "  note  " });
  assert.deepEqual(r.errors, []);
  assert.equal(r.values.D, "3.50", "trailing zero preserved");
  assert.equal(r.values.T, "note", "text is trimmed");
});

test("numbers sent as JSON numbers are accepted and stored as text", () => {
  const r = run({ N: 5, D: 3.5, DD: "One" });
  assert.deepEqual(r.errors, []); assert.equal(r.values.N, "5"); assert.equal(r.values.D, "3.5");
});

test("REQUIRED fields are reported (submission); optional empty fields are not", () => {
  const r = run({});
  assert.deepEqual(r.errors.map((e) => e.fieldCode).sort(), ["D", "DD", "N"]);
  assert.match(errOf(r, "N"), /required/i);
  for (const empty of ["", "   ", null, undefined, []]) assert.ok(errOf(run({ ...good, DD: empty }), "DD"), `empty ${JSON.stringify(empty)}`);
  assert.equal(run(good).errors.length, 0);
});

test("whole-number fields accept integers only", () => {
  for (const ok of ["0", "7", "-3", "+4", "007"]) assert.deepEqual(run({ ...good, N: ok }).errors.filter((e) => e.fieldCode === "N" && /whole/.test(e.message)), [], ok);
  for (const bad of ["1.5", "abc", "1e3", "5 ", "0x10", "1,5", "."]) {
    const m = errOf(run({ ...good, N: bad.trim() === bad ? bad : bad }), "N");
    if (bad.trim() === bad) assert.match(m, /whole number/, bad);
  }
  assert.match(errOf(run({ ...good, N: "1.5" }), "N"), /whole number/);
});

test("decimal fields: numeric text, and PRECISION is checked on the typed text, never on a float", () => {
  for (const ok of ["1", "1.5", "1.50", "0.25", "+2.5", "10"]) assert.equal(errOf(run({ ...good, D: ok }), "D"), undefined, ok);
  assert.equal(errOf(run({ ...good, D: "-0.25" }), "D"), undefined, "a negative number is well-formed, and there are no configurable limits");
  for (const bad of ["1.", ".5", "1.2.3", "abc", "1e2", "NaN", "Infinity", "--1", "1 000"]) assert.ok(errOf(run({ ...good, D: bad }), "D"), bad);
  assert.match(errOf(run({ ...good, D: "1.234" }), "D"), /at most 2 decimal places/);
  assert.equal(errOf(run({ ...good, D: "1.20" }), "D"), undefined, "exactly the configured places is fine");
  assert.match(errOf(run({ ...good, P: "5.55" }), "P"), /at most 1 decimal place\b/, "singular wording for 1");
  assert.equal(errOf(run({ ...good, P: "5.5" }), "P"), undefined);
  assert.equal(errOf(run({ ...good, D: "0.1" }), "D"), undefined);
  assert.match(errOf(run({ ...good, D: "0.30000000000000004" }), "D"), /decimal place/, "a float artefact is a typed-text error");
});

test("a percentage outside 0-100 is a gentle warning, never an error", () => {
  assert.equal(errOf(run({ ...good, P: "0" }), "P"), undefined); assert.equal(errOf(run({ ...good, P: "100" }), "P"), undefined);
  for (const v of ["100.1", "-0.1"]) {
    const r = run({ ...good, P: v });
    assert.equal(errOf(r, "P"), undefined, "does not block");
    assert.ok(r.warnings.some((w) => w.fieldCode === "P" && w.kind === "unusual_percentage" && /normally between 0 and 100/.test(w.message)), v);
  }
});

test("there are NO lowest/highest allowed values: a legacy `validation` setting is ignored, any well-formed number is accepted", () => {
  for (const v of ["-1", "0", "10", "11", "99999"]) assert.equal(errOf(run({ ...good, N: v }), "N"), undefined, v);
  for (const v of ["100.01", "-5", "1000.5"]) assert.equal(errOf(run({ ...good, D: v }), "D"), undefined, v);
  const r = run({ ...good, N: "11" }); assert.equal(r.warnings.length, 0, "and it is not even a warning");
});

test("a missing required value is tagged kind=required (the screen asks for it kindly); real format errors are not", () => {
  const miss = run({ ...good, N: "" }); const e = miss.errors.find((x) => x.fieldCode === "N");
  assert.equal(e.kind, "required"); assert.match(e.message, /required/);
  const fmt = run({ ...good, N: "1.5" }).errors.find((x) => x.fieldCode === "N");
  assert.ok(fmt && fmt.kind === undefined, "a format problem is a real error");
});

test("a field with no limit configured accepts any number; limits only apply to numeric types", () => {
  assert.equal(errOf(run({ ...good, P: "50" }), "P"), undefined);
  assert.equal(errOf(evaluate({ fields, fieldConfig: { ...cfg, N: {} }, values: { ...good, N: "999999" }, patient: {} }), "N"), undefined);
});

test("text fields respect the maximum length", () => {
  assert.equal(errOf(run({ ...good, T: "1234567890" }), "T"), undefined);
  assert.match(errOf(run({ ...good, T: "12345678901" }), "T"), /at most 10 characters/);
  assert.equal(errOf(evaluate({ fields, fieldConfig: { ...cfg, T: {} }, values: { ...good, T: "x".repeat(500) }, patient: {} }), "T"), undefined, "no limit configured: no error");
});

test("dropdown, multi-select and positive/negative only accept configured values", () => {
  assert.match(errOf(run({ ...good, DD: "Three" }), "DD"), /listed options/);
  assert.match(errOf(run({ ...good, DD: "one" }), "DD"), /listed options/, "options are exact");
  assert.equal(errOf(run({ ...good, MS: ["x", "y"] }), "MS"), undefined);
  assert.match(errOf(run({ ...good, MS: ["x", "q"] }), "MS"), /only listed/);
  assert.match(errOf(run({ ...good, MS: ["x", "x"] }), "MS"), /twice/);
  assert.equal(errOf(run({ ...good, PN: "positive" }), "PN"), undefined); assert.equal(errOf(run({ ...good, PN: "negative" }), "PN"), undefined);
  assert.match(errOf(run({ ...good, PN: "Positive" }), "PN"), /positive or negative/); assert.match(errOf(run({ ...good, PN: "maybe" }), "PN"), /positive or negative/);
  assert.equal(errOf(run({ ...good, MS: [] }), "MS"), undefined, "an empty optional multi-select is simply empty");
  assert.match(errOf(evaluate({ fields, fieldConfig: { ...cfg, DD: {} }, values: good, patient: {} }), "DD"), /listed options/, "a dropdown with no options accepts nothing");
});

test("STRUCTURAL problems (refused even for a draft): unknown fields, wrong kinds of data", () => {
  assert.equal(structuralProblems(fields, good).length, 0);
  assert.match(structuralProblems(fields, { ZZ: "1" })[0].message, /no field ZZ/);
  assert.equal(structuralProblems(fields, { N: { a: 1 } }).length, 1);
  assert.equal(structuralProblems(fields, { N: true }).length, 1);
  assert.equal(structuralProblems(fields, { N: [1] }).length, 1);
  assert.equal(structuralProblems(fields, { MS: "x" }).length, 1);
  assert.equal(structuralProblems(fields, { MS: [1] }).length, 1);
  assert.equal(structuralProblems(fields, { D: Infinity }).length, 1);
  assert.equal(structuralProblems(fields, { D: NaN }).length, 1);
  assert.equal(structuralProblems(fields, { T: "x".repeat(5001) }).length, 1);
  for (const notObject of [null, undefined, "x", 5, [], [1]]) assert.equal(structuralProblems(fields, notObject).length, 1, JSON.stringify(notObject));
  assert.equal(structuralProblems(fields, { N: null, D: undefined }).length, 0, "null/undefined mean 'empty'");
});

test("normalize drops empty values, trims text, turns numbers into text and ignores nothing else", () => {
  assert.deepEqual(normalize(fields, { N: 5, T: "  hi ", DD: "", MS: [" x ", ""], PN: null }), { N: "5", T: "hi", MS: ["x"] });
});

// ---- reference ranges: WARNINGS, never errors, never a diagnosis -----------------------------------------------------
test("REFERENCE RANGE: a value outside the range is a WARNING (it never blocks) with neutral wording", () => {
  const above = run({ ...good, D: "9" }, { age: 40, gender: "male" });
  assert.deepEqual(above.errors, []);
  assert.equal(above.warnings.length, 1);
  const w = above.warnings[0];
  assert.equal(w.kind, "above"); assert.equal(w.fieldCode, "D"); assert.equal(w.value, "9");
  assert.match(w.message, /Outside the reference range \(above\)\. Reference: male, 18-up y: 3 - 4\./);
  assert.ok(!/(abnormal|disease|diagnos|critical|high risk|sick)/i.test(JSON.stringify(above.warnings)), "no diagnostic wording");
  assert.equal(run({ ...good, D: "1" }, { age: 40, gender: "male" }).warnings[0].kind, "below");
});

test("values on the edge of a range are within it (inclusive low and high)", () => {
  for (const v of ["3", "3.5", "4", "4.00"]) assert.equal(run({ ...good, D: v }, { age: 40, gender: "male" }).warnings.length, 0, v);
  assert.equal(run({ ...good, D: "4.01" }, { age: 40, gender: "male" }).warnings.length, 1);
  assert.equal(run({ ...good, D: "2.99" }, { age: 40, gender: "male" }).warnings.length, 1);
});

test("the range is chosen by the patient's gender and age (age maximum exclusive)", () => {
  assert.equal(run({ ...good, D: "1.5" }, { age: 5, gender: "male" }).warnings.length, 0, "child male range 1-2");
  assert.equal(run({ ...good, D: "1.5" }, { age: 40, gender: "male" }).warnings[0].kind, "below", "adult male range 3-4");
  assert.equal(run({ ...good, D: "3.5" }, { age: 18, gender: "male" }).warnings.length, 0, "18 belongs to the adult range");
  assert.equal(run({ ...good, D: "1.5" }, { age: 17.9, gender: "male" }).warnings.length, 0);
  assert.equal(run({ ...good, D: "5.5" }, { age: 70, gender: "female" }).warnings.length, 0, "female any age 5-6");
  assert.equal(run({ ...good, D: "7" }, { age: 70, gender: "Female" }).warnings[0].kind, "above", "gender is case-insensitive");
  assert.equal(run({ ...good, D: "1.5" }, { age: "5", gender: "male" }).warnings.length, 0, "an age typed as text is understood");
});

test("when age or gender is unknown the value is NOT compared against a range that needs them (a notice instead)", () => {
  for (const patient of [{ age: null, gender: "male" }, { age: 40, gender: "" }, {}, { age: "x", gender: "male" }]) {
    const r = run({ ...good, D: "99" }, patient);
    assert.equal(r.warnings.length, 0, JSON.stringify(patient));
    assert.equal(r.notices[0].kind, "needs_patient_details", JSON.stringify(patient));
    assert.match(r.notices[0].message, /not available, so this value was not compared/);
  }
});

test("a gender with no matching range gets a notice, not a guess", () => {
  const r = run({ ...good, D: "99" }, { age: 40, gender: "other" });
  assert.equal(r.warnings.length, 0); assert.equal(r.notices[0].kind, "no_applicable_range");
});

test("an 'any gender, any age' range applies to everyone; fields without ranges produce no warning", () => {
  const fc = { ...cfg, D: { precision: 2, referenceRanges: [{ gender: "any", low: 1, high: 2 }] } };
  assert.equal(evaluate({ fields, fieldConfig: fc, values: { ...good, D: "5" }, patient: {} }).warnings[0].kind, "above");
  assert.equal(evaluate({ fields, fieldConfig: fc, values: { ...good, D: "1.5" }, patient: {} }).warnings.length, 0);
  const none = evaluate({ fields, fieldConfig: { ...cfg, D: { precision: 2 } }, values: { ...good, D: "5000" }, patient: { age: 40, gender: "male" } });
  assert.equal(none.warnings.length, 0); assert.equal(none.evaluations.find((e) => e.fieldCode === "D").outcome, "no_range");
});

test("ranges with only a low or only a high value, and text-only ranges", () => {
  const lowOnly = evaluate({ fields, fieldConfig: { ...cfg, D: { precision: 2, referenceRanges: [{ gender: "any", low: 3 }] } }, values: { ...good, D: "2" }, patient: {} });
  assert.equal(lowOnly.warnings[0].kind, "below"); assert.match(lowOnly.warnings[0].message, />= 3/);
  const highOnly = evaluate({ fields, fieldConfig: { ...cfg, D: { precision: 2, referenceRanges: [{ gender: "any", high: 3 }] } }, values: { ...good, D: "4" }, patient: {} });
  assert.equal(highOnly.warnings[0].kind, "above");
  const textOnly = evaluate({ fields, fieldConfig: { ...cfg, D: { precision: 2, referenceRanges: [{ gender: "any", text: "see note" }] } }, values: { ...good, D: "4" }, patient: {} });
  assert.equal(textOnly.warnings.length, 0); assert.equal(textOnly.evaluations.find((e) => e.fieldCode === "D").outcome, "no_numeric_range");
});

test("evaluations record the outcome of every numeric field (within / below / above) for the stored version", () => {
  const r = run({ ...good, D: "3.5", N: "5", P: "50" }, { age: 40, gender: "male" });
  const by = Object.fromEntries(r.evaluations.map((e) => [e.fieldCode, e.outcome]));
  assert.deepEqual(by, { N: "no_range", D: "within", P: "no_range" });
});

test("a value that fails a format or limit check is not also compared with a range", () => {
  const r = run({ ...good, D: "abc" }); assert.equal(r.warnings.length, 0); assert.equal(r.evaluations.find((e) => e.fieldCode === "D"), undefined);
  const r2 = run({ ...good, D: "1.234" }); assert.ok(errOf(r2, "D")); assert.equal(r2.warnings.length, 0);
});

test("labels shown in messages are the test-specific label when one is configured", () => {
  const fc = { ...cfg, N: { ...cfg.N, label: "Custom label" } };
  const r = evaluate({ fields, fieldConfig: fc, values: { D: "1", DD: "One" }, patient: {} });
  assert.equal(r.errors.find((e) => e.fieldCode === "N").label, "Custom label");
});

test("the evaluation never mutates its inputs", () => {
  const values = { ...good, MS: ["x"] }; const snapshot = JSON.stringify([values, cfg, fields]);
  run(values); assert.equal(JSON.stringify([values, cfg, fields]), snapshot);
});

test("a large template evaluates quickly (200 fields)", () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ code: `F${i}`, label: `F${i}`, type: "decimal", required: true }));
  const fc = Object.fromEntries(many.map((f) => [f.code, { precision: 2, validation: { min: 0, max: 100 }, referenceRanges: [{ gender: "any", low: 1, high: 90 }] }]));
  const values = Object.fromEntries(many.map((f, i) => [f.code, String(i % 100)]));
  const t0 = Date.now(); const r = evaluate({ fields: many, fieldConfig: fc, values, patient: { age: 30, gender: "male" } });
  assert.equal(r.errors.length, 0); assert.ok(Date.now() - t0 < 500, `took ${Date.now() - t0} ms`);
});
