/**
 * Result entry screens: the pure logic behind them. Fixtures are fake; no medical values.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { RESULT_STATUS, changedFields, currentMonthUtc, groupMessages, isDirty, lineAction, normalizeValues, submitReview, validateTokenInputs, valuesEqual } from "../src/features/lm/utils/resultHelpers.js";

// ---- token search: all three parts, UTC month -------------------------------------------------------------------------
test("the current month is UTC year-month (the basis HMS numbers tokens on)", () => {
  assert.equal(currentMonthUtc(new Date(Date.UTC(2026, 10, 12, 9, 0, 0))), "2026-11");
  assert.equal(currentMonthUtc(new Date(Date.UTC(2026, 9, 31, 23, 59, 59))), "2026-10", "23:59 UTC on the 31st is still October");
  assert.equal(currentMonthUtc(new Date(Date.UTC(2026, 10, 1, 0, 0, 0))), "2026-11");
  assert.equal(currentMonthUtc(new Date(Date.UTC(2027, 0, 5))), "2027-01", "month is zero-padded");
});

test("a token search needs the token number, the desk and a valid month; each missing part is named", () => {
  assert.deepEqual(validateTokenInputs({ token: "7", desk: "opd-laboratory", month: "2026-11" }), { ok: true, errors: {} });
  assert.deepEqual(validateTokenInputs({ token: "7", desk: "default", month: "2026-01" }).ok, true, "the 'default' desk is a valid desk");
  const none = validateTokenInputs({});
  assert.equal(none.ok, false); assert.deepEqual(Object.keys(none.errors).sort(), ["desk", "month", "token"]);
  assert.deepEqual(Object.keys(validateTokenInputs({ token: "7" }).errors).sort(), ["desk", "month"]);
  assert.deepEqual(Object.keys(validateTokenInputs({ token: "7", desk: "d" }).errors), ["month"]);
  assert.deepEqual(Object.keys(validateTokenInputs({ desk: "d", month: "2026-11" }).errors), ["token"]);
  for (const bad of ["2026-13", "2026-00", "11-2026", "2026/11", "2026-1", "202611", "November", "2026-11-05"]) assert.match(validateTokenInputs({ token: "7", desk: "d", month: bad }).errors.month, /year-month/, bad);
  for (const bad of ["7;drop", "7 8", "x".repeat(21), "a/b"]) assert.ok(validateTokenInputs({ token: bad, desk: "d", month: "2026-11" }).errors.token, bad);
  assert.equal(validateTokenInputs({ token: "  7  ", desk: "d", month: " 2026-11 " }).ok, true, "surrounding spaces are ignored");
});

// ---- messages under each field -----------------------------------------------------------------------------------------
test("server messages are grouped per field: errors, warnings and notices", () => {
  const g = groupMessages({ errors: [{ fieldCode: "A", message: "e1" }, { fieldCode: "A", message: "e2" }, { fieldCode: "B", message: "e3" }], warnings: [{ fieldCode: "A", message: "w1" }], notices: [{ fieldCode: "C", message: "n1" }, { fieldCode: null, message: "ignored" }] });
  assert.deepEqual(g.A, { errors: ["e1", "e2"], warnings: ["w1"], notices: [] });
  assert.deepEqual(g.B, { errors: ["e3"], warnings: [], notices: [] });
  assert.deepEqual(g.C, { errors: [], warnings: [], notices: ["n1"] });
  assert.deepEqual(groupMessages(), {}); assert.deepEqual(groupMessages({}), {});
});

// ---- unsaved changes ----------------------------------------------------------------------------------------------------
test("a draft is 'dirty' only when a real value changed (empty boxes and spaces are not changes)", () => {
  assert.equal(isDirty({}, {}), false);
  assert.equal(isDirty({}, { A: "" }), false, "an untouched empty box");
  assert.equal(isDirty({}, { A: "   " }), false);
  assert.equal(isDirty({ A: "1" }, { A: "1" }), false);
  assert.equal(isDirty({ A: "1" }, { A: " 1 " }), false, "trimmed");
  assert.equal(isDirty({ A: "1" }, { A: "2" }), true);
  assert.equal(isDirty({}, { A: "1" }), true);
  assert.equal(isDirty({ A: "1" }, {}), true, "clearing a value is a change");
  assert.equal(isDirty({ M: ["x"] }, { M: ["x"] }), false); assert.equal(isDirty({ M: ["x"] }, { M: ["x", "y"] }), true); assert.equal(isDirty({ M: ["x"] }, { M: [] }), true);
  assert.equal(valuesEqual({ A: "1", B: null }, { A: "1" }), true);
  assert.deepEqual(normalizeValues({ A: " a ", B: "", C: null, D: undefined, E: [], F: ["x"] }), { A: "a", F: ["x"] });
  assert.deepEqual(normalizeValues(null), {});
});

// ---- the correction review ---------------------------------------------------------------------------------------------
test("the correction review lists exactly what changed, with old and new values", () => {
  const rows = changedFields({ A: "1", B: "x", C: ["p"] }, { A: "2", B: "x", C: ["p", "q"], D: "new" }, { A: "Label A", D: "Label D" });
  assert.deepEqual(rows, [
    { code: "A", label: "Label A", from: "1", to: "2" },
    { code: "C", label: "C", from: "p", to: "p, q" },
    { code: "D", label: "Label D", from: "(empty)", to: "new" },
  ]);
  assert.deepEqual(changedFields({ A: "1" }, { A: "1" }), []);
  assert.deepEqual(changedFields({ A: "1" }, {}), [{ code: "A", label: "A", from: "1", to: "(empty)" }]);
});

// ---- what the button of a test line offers ------------------------------------------------------------------------------
test("the line button follows the result status and the technician's permissions", () => {
  const full = { enterResults: true, correctResults: true }; const viewOnly = {};
  assert.deepEqual(lineAction({ resultStatus: "none", ready: true }, full), { label: "Enter result", enabled: true });
  assert.equal(lineAction({ resultStatus: "none", ready: false }, full).enabled, false);
  assert.match(lineAction({ resultStatus: "none", ready: false }, full).why, /sample must be received/);
  assert.equal(lineAction({ resultStatus: "none", ready: true }, viewOnly).enabled, false);
  assert.match(lineAction({ resultStatus: "none", ready: true }, viewOnly).why, /permission/);
  assert.equal(lineAction({ resultStatus: "draft", ready: true }, full).label, "Continue draft");
  assert.equal(lineAction({ resultStatus: "draft", ready: true }, viewOnly).label, "View draft");
  assert.deepEqual(lineAction({ resultStatus: "submitted" }, viewOnly), { label: "View result", enabled: true });
  assert.equal(lineAction({ resultStatus: "correcting" }, full).label, "Continue correction");
  assert.equal(lineAction({ resultStatus: "correcting" }, { enterResults: true }).label, "View result");
  assert.equal(lineAction({ resultStatus: "draft", ready: false }, full).enabled, true, "an existing draft can always be opened");
});

test("status words are plain and neutral", () => {
  assert.deepEqual(Object.keys(RESULT_STATUS).sort(), ["correcting", "draft", "none", "submitted"]);
  for (const s of Object.values(RESULT_STATUS)) assert.ok(!/(abnormal|diagnos|critical|disease)/i.test(s.label));
});

test("the submit review speaks neutrally about reference-range deviations and never diagnoses", () => {
  assert.equal(submitReview({}).summary, "No value is outside its reference range.");
  assert.match(submitReview({ warnings: [{}] }).summary, /^1 value is outside the reference range\. This is information for the report, not a diagnosis\.$/);
  assert.match(submitReview({ warnings: [{}, {}] }).summary, /^2 values are outside the reference range/);
  assert.equal(submitReview({ warnings: [{}], notices: [{}, {}] }).noticeCount, 2);
  for (const n of [0, 1, 5]) assert.ok(!/(abnormal|disease|critical|high risk)/i.test(submitReview({ warnings: Array.from({ length: n }, () => ({})) }).summary));
});

import { flagOf as flagOfEval, groupMessages as groupMsgs } from "../src/features/lm/utils/resultHelpers.js";
test("result flags: H / L / Normal / CRITICAL per field, from the server's evaluation", () => {
  const m = groupMsgs({ evaluations: [
    { fieldCode: "A", outcome: "above", flag: "H" }, { fieldCode: "B", outcome: "below" }, { fieldCode: "C", outcome: "within", flag: "N" },
    { fieldCode: "D", outcome: "critical_above", flag: "H", critical: true }, { fieldCode: "E", outcome: "no_range" } ] });
  assert.equal(m.A.flag.text, "H"); assert.equal(m.B.flag.text, "L"); assert.equal(m.C.flag.text, "Normal");
  assert.equal(m.D.flag.text, "CRITICAL H"); assert.equal(m.D.flag.critical, true);
  assert.equal(m.E, undefined, "no configured range: no flag is shown");
  assert.equal(flagOfEval(null), null);
});
