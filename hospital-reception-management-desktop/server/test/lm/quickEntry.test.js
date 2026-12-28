"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { evaluate } = require("../../lm/results/validator");
const { setup, ctx, FIELD_CONFIG, DEFINITION } = require("./phase4Env");

/**
 * Quick-entry settings on a test's field settings: `allowCustom` (a typed "Other" result on a dropdown) and `defaultValue`
 * (pre-selected option). Configuration is validated when the test is saved; the result validator enforces the same limits.
 */

let s;
before(async () => { s = await setup(); });
after(async () => { await s.cleanup(); });

const fields = DEFINITION.sections.flatMap((x) => x.fields);
const save = (fieldConfig) => s.tests.update({ ...ctx, code: "TA", body: { fieldConfig: { ...FIELD_CONFIG, ...fieldConfig } } });
const code = async (p) => { try { await p; return "ok"; } catch (e) { return e.code || e.message; } };

test("config: allowCustom and a default are stored on a dropdown field", async () => {
  const t = await save({ DD: { options: ["One", "Two"], allowCustom: true, defaultValue: "two" } });
  assert.equal(t.version >= 2, true, "a new test version was written");
  const cfg = (await s.tests.get(ctx.hospitalId, "TA")).fieldConfig.DD;
  assert.deepEqual(cfg, { options: ["One", "Two"], allowCustom: true, defaultValue: "Two" }, "the default is stored as the listed option (matched ignoring case)");
});

test("config: a default must be one of the options; allowCustom is for dropdown fields only", async () => {
  assert.equal(await code(save({ DD: { options: ["One", "Two"], defaultValue: "Three" } })), "LMS_VALIDATION");
  assert.equal(await code(save({ DD: { defaultValue: "One" } })), "LMS_VALIDATION", "no options, so nothing to default to");
  assert.equal(await code(save({ MS: { options: ["x", "y"], allowCustom: true } })), "LMS_VALIDATION", "multi-select cannot take a typed value");
  assert.equal(await code(save({ T: { allowCustom: true } })), "LMS_VALIDATION");
  assert.equal(await code(save({ N: { defaultValue: "5" } })), "LMS_VALIDATION", "numeric fields have no default");
  assert.equal(await code(save({ DD: { options: ["One"], allowCustom: "yes" } })), "LMS_VALIDATION", "must be true or false");
});

test("config: positive/negative default; allowCustom false is simply not stored", async () => {
  assert.equal(await code(save({ PN: { defaultValue: "negative" } })), "ok");
  assert.equal((await s.tests.get(ctx.hospitalId, "TA")).fieldConfig.PN.defaultValue, "negative");
  assert.equal(await code(save({ PN: { defaultValue: "maybe" } })), "LMS_VALIDATION");
  await save({ PN: {}, DD: { options: ["One", "Two"], allowCustom: false } });
  assert.deepEqual((await s.tests.get(ctx.hospitalId, "TA")).fieldConfig.DD, { options: ["One", "Two"] });
});

const cfgOf = (DD) => ({ DD });
const run = (value, DD) => evaluate({ fields, fieldConfig: cfgOf(DD), values: { DD: value } });
const ddErrors = (r) => r.errors.filter((e) => e.fieldCode === "DD").map((e) => e.message);

test("result: a listed option is always accepted; anything else only when the test allows a typed value", () => {
  assert.deepEqual(ddErrors(run("One", { options: ["One", "Two"] })), []);
  assert.deepEqual(ddErrors(run("Other thing", { options: ["One", "Two"] })), ["Choose one of the listed options."]);
  assert.deepEqual(ddErrors(run("Other thing", { options: ["One", "Two"], allowCustom: true })), []);
  assert.equal(run("  Other thing  ", { options: ["One"], allowCustom: true }).values.DD, "Other thing", "trimmed, otherwise kept exactly as typed");
});

test("result: a typed value is bounded and cannot carry control characters", () => {
  const cfg = { options: ["One"], allowCustom: true };
  assert.deepEqual(ddErrors(run("x".repeat(100), cfg)), []);
  assert.deepEqual(ddErrors(run("x".repeat(101), cfg)), ["Use at most 100 characters."]);
  assert.deepEqual(ddErrors(run("bad\u0007value", cfg)), ["The value contains characters that are not allowed."]);
  assert.deepEqual(ddErrors(run("line one\nline two", cfg)), ["The value contains characters that are not allowed."]);
});

test("result: required still applies, and fields that are not in the form are still refused", () => {
  const cfg = { options: ["One"], allowCustom: true };
  assert.deepEqual(ddErrors(run("", cfg)), ["This field is required."]);
  const { structuralProblems } = require("../../lm/results/validator");
  assert.equal(structuralProblems(fields, { NOT_ORDERED: "x" }).length, 1);
});
