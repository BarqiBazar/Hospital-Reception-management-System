const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService, validateDefinition, STARTERS } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { validateReferenceRanges, pickRange } = require("../../lm/config/referenceRanges");
const { makeTempDb } = require("./helpers");

/**
 * Laboratory configuration. All fixtures are OBVIOUSLY FAKE ("Test Alpha", "Field A"): the system ships with
 * no categories, tests, templates, units or ranges, and these tests never use real medical content.
 */
const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
let catalogue = [{ id: "i-alpha", name: "Test Alpha", price: 111 }, { id: "i-beta", name: "Test Beta", price: 222 }];

const setup = async () => {
  const t = await makeTempDb("config");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type", blockedReason: async (h, c) => ((await tests.countActiveUsingSampleType(h, c)) ? "in use" : null) });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit, testsUsingCategory: (h, c) => tests.countActiveInCategory(h, c) });
  const templates = createTemplateService({ store, audit, activeTestsUsing: (h, c) => tests.countActiveUsingTemplate(h, c) });
  catalogue = [{ id: "i-alpha", name: "Test Alpha", price: 111 }, { id: "i-beta", name: "Test Beta", price: 222 }];
  const fetchCatalogue = async () => catalogue;
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const cat = createCatalogueService({ fetchCatalogue, tests });
  const label = createLabelConfigService({ store, audit });
  return { ...t, store, audit, sampleTypes, reasons, categories, templates, tests, catalogue: cat, label };
};
const ctx = { hospitalId: H, user: admin };
const fails = async (fn, code) => assert.rejects(fn, (e) => (code ? e.code === code : true), `expected ${code}`);

// ---------------------------------------------------------------------------------------------------------------
test("EMPTY BY DEFAULT: a fresh database holds no categories, tests, templates, sample types, reasons or label settings", async () => {
  const s = await setup();
  try {
    assert.deepEqual(await s.categories.list(H), []);
    assert.deepEqual(await s.tests.list(H), []);
    assert.deepEqual(await s.templates.list(H), []);
    assert.deepEqual(await s.sampleTypes.list(H), []);
    assert.deepEqual(await s.reasons.list(H), []);
    assert.equal((await s.store.allLmDocs()).length, 0, "nothing was created");
    const label = await s.label.get(H);
    assert.equal(label.isDefault, true);
  } finally { await s.cleanup(); }
});

test("sample types and rejection reasons: create, edit, deactivate, reactivate; codes are unique and case-insensitive", async () => {
  const s = await setup();
  try {
    const st = await s.sampleTypes.create({ ...ctx, body: { code: "tube-a", name: "Test Tube A", description: "fixture" } });
    assert.equal(st.code, "TUBE-A"); assert.equal(st._id, "lms:stype:TUBE-A"); assert.equal(st.active, true);
    await fails(() => s.sampleTypes.create({ ...ctx, body: { code: "TUBE-a", name: "Again" } }), "LMS_CODE_EXISTS");
    await fails(() => s.sampleTypes.create({ ...ctx, body: { code: "bad code!", name: "x" } }), "LMS_VALIDATION");
    await fails(() => s.sampleTypes.create({ ...ctx, body: { code: "OK", name: "" } }), "LMS_VALIDATION");
    assert.equal((await s.sampleTypes.update({ ...ctx, code: "tube-a", body: { name: "Renamed" } })).name, "Renamed");
    assert.equal((await s.sampleTypes.setActive({ ...ctx, code: "TUBE-A", active: false })).active, false);
    assert.equal((await s.sampleTypes.list(H, { includeInactive: false })).length, 0);
    assert.equal((await s.sampleTypes.setActive({ ...ctx, code: "TUBE-A", active: true })).active, true);
    await fails(() => s.sampleTypes.setActive({ ...ctx, code: "NOPE", active: true }), "LMS_NOT_FOUND");
    await fails(() => s.sampleTypes.setActive({ ...ctx, code: "TUBE-A", active: "yes" }), "LMS_VALIDATION");
    const r = await s.reasons.create({ ...ctx, body: { code: "r1", name: "Fixture reason" } });
    assert.equal(r._id, "lms:reason:R1");
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_audit").length >= 5, true, "every change is audited");
  } finally { await s.cleanup(); }
});

test("categories: tree of at most 3 levels, unique codes, no cycles", async () => {
  const s = await setup();
  try {
    await s.categories.create({ ...ctx, body: { code: "c1", name: "Category 1" } });
    await s.categories.create({ ...ctx, body: { code: "c2", name: "Sub 2", parentCode: "C1" } });
    await s.categories.create({ ...ctx, body: { code: "c3", name: "Group 3", parentCode: "C2" } });
    await fails(() => s.categories.create({ ...ctx, body: { code: "c4", name: "Too deep", parentCode: "C3" } }), "LMS_VALIDATION");
    await fails(() => s.categories.create({ ...ctx, body: { code: "C1", name: "Dup" } }), "LMS_CODE_EXISTS");
    await fails(() => s.categories.create({ ...ctx, body: { code: "c5", name: "Orphan", parentCode: "NOPE" } }), "LMS_VALIDATION");
    // cycles and depth on edit
    await fails(() => s.categories.update({ ...ctx, code: "C1", body: { parentCode: "C1" } }), "LMS_VALIDATION");
    await fails(() => s.categories.update({ ...ctx, code: "C1", body: { parentCode: "C3" } }), "LMS_VALIDATION");
    await s.categories.create({ ...ctx, body: { code: "d1", name: "Other root" } });
    await fails(() => s.categories.update({ ...ctx, code: "C1", body: { parentCode: "D1" } }), "LMS_VALIDATION");        // C1 has height 3 -> would be depth 4
    const moved = await s.categories.update({ ...ctx, code: "C3", body: { parentCode: "D1" } });
    assert.equal(moved.parentCode, "D1");
    assert.equal((await s.categories.update({ ...ctx, code: "c2", body: { parentCode: null } })).parentCode, null);
  } finally { await s.cleanup(); }
});

test("categories: cannot be deactivated while active subcategories or active tests use them; reactivation needs an active parent", async () => {
  const s = await setup();
  try {
    await s.categories.create({ ...ctx, body: { code: "p", name: "Parent" } });
    await s.categories.create({ ...ctx, body: { code: "k", name: "Kid", parentCode: "P" } });
    await fails(() => s.categories.setActive({ ...ctx, code: "P", active: false }), "LMS_IN_USE");
    await s.categories.setActive({ ...ctx, code: "K", active: false });
    await s.categories.setActive({ ...ctx, code: "P", active: false });
    await fails(() => s.categories.setActive({ ...ctx, code: "K", active: true }), "LMS_IN_USE");
    await s.categories.setActive({ ...ctx, code: "P", active: true });
    await s.categories.setActive({ ...ctx, code: "K", active: true });
    await fails(() => s.categories.create({ ...ctx, body: { code: "z", name: "Under inactive", parentCode: "NOPE" } }), "LMS_VALIDATION");
  } finally { await s.cleanup(); }
});

// ---- templates ---------------------------------------------------------------------------------------------
const def = (over = {}) => ({ sections: [{ code: "S1", title: "Section", fields: [{ code: "FA", label: "Field A", type: "decimal", required: true }, { code: "FB", label: "Field B", type: "dropdown" }] }], ...over });

test("template definitions are validated: sections, unique field codes, known types", () => {
  assert.doesNotThrow(() => validateDefinition(def()));
  for (const bad of [null, {}, { sections: [] }, { sections: [{ code: "S", title: "t", fields: [] }] },
    { sections: [{ code: "S", title: "t", fields: [{ code: "F", label: "x", type: "weird" }] }] },
    { sections: [{ code: "S", title: "t", fields: [{ code: "F", label: "x", type: "text" }, { code: "f", label: "y", type: "text" }] }] },
    { sections: [{ code: "S", title: "t", fields: [{ code: "F", label: "x", type: "text" }] }, { code: "s", title: "u", fields: [{ code: "G", label: "y", type: "text" }] }] },
    { sections: [{ code: "S", title: "t", fields: [{ code: "F", label: "", type: "text" }] }] }]) {
    assert.throws(() => validateDefinition(bad), (e) => e.code === "LMS_VALIDATION");
  }
});

test("the five generic starter layouts are structural only and each is itself a valid template", () => {
  assert.equal(STARTERS.length, 5);
  for (const s of STARTERS) {
    assert.doesNotThrow(() => validateDefinition({ sections: s.sections }), s.key);
    const text = JSON.stringify(s);
    assert.ok(!/unit|range|price|mmol|mg|g\/dl/i.test(text), `${s.key} carries no units, ranges or prices`);
  }
});

test("starters are never created automatically; copying one makes an ordinary editable template", async () => {
  const s = await setup();
  try {
    assert.equal((await s.templates.list(H)).length, 0);
    const t = await s.templates.createFromStarter({ ...ctx, body: { starter: "single_value", code: "t-one", name: "My layout" } });
    assert.equal(t.code, "T-ONE"); assert.equal(t.version, 1); assert.equal(t.definition.sections[0].fields[0].code, "VALUE");
    await fails(() => s.templates.createFromStarter({ ...ctx, body: { starter: "nope", code: "x" } }), "LMS_VALIDATION");
    assert.equal(s.templates.starters().length, 5);
  } finally { await s.cleanup(); }
});

test("template versioning: a structure change makes a new immutable version; name changes do not; stale edits are refused", async () => {
  const s = await setup();
  try {
    await s.templates.create({ ...ctx, body: { code: "t1", name: "T1", definition: def() } });
    const v1 = await s.templates.getVersion(H, "T1", 1);
    assert.equal(v1.definition.sections[0].fields.length, 2);
    const renamed = await s.templates.update({ ...ctx, code: "T1", body: { name: "Renamed", expectedVersion: 1 } });
    assert.equal(renamed.version, 1);
    const d2 = def(); d2.sections[0].fields.push({ code: "FC", label: "Field C", type: "text", required: false });
    const v2doc = await s.templates.update({ ...ctx, code: "T1", body: { definition: d2, expectedVersion: 1 } });
    assert.equal(v2doc.version, 2);
    assert.equal((await s.templates.getVersion(H, "T1", 1)).definition.sections[0].fields.length, 2, "version 1 is unchanged");
    assert.equal((await s.templates.getVersion(H, "T1", 2)).definition.sections[0].fields.length, 3);
    await fails(() => s.templates.update({ ...ctx, code: "T1", body: { definition: d2, expectedVersion: 1 } }), "LMS_VERSION_CONFLICT");
    assert.equal((await s.templates.update({ ...ctx, code: "T1", body: { definition: d2 } })).version, 2, "identical structure: no new version");
    assert.equal(await s.templates.getVersion(H, "T1", 9), null);
  } finally { await s.cleanup(); }
});

// ---- reference ranges (age and gender) ----------------------------------------------------------------------------
test("reference ranges: gender and age based, validated and unambiguous", () => {
  const ok = validateReferenceRanges([
    { gender: "male", ageMinYears: 0, ageMaxYears: 12, low: 1, high: 2 }, { gender: "male", ageMinYears: 12, low: 3, high: 4 },
    { gender: "female", low: 5, high: 6, text: "note" }], "f", { numeric: true });
  assert.equal(ok.length, 3);
  const bad = (r, num = true) => assert.throws(() => validateReferenceRanges(r, "f", { numeric: num }), (e) => e.code === "LMS_VALIDATION");
  bad([{ gender: "alien", low: 1 }]);
  bad([{ low: 5, high: 1 }]);
  bad([{ ageMinYears: 10, ageMaxYears: 5, low: 1 }]);
  bad([{ ageMinYears: -1, low: 1 }]); bad([{ ageMaxYears: 200, low: 1 }]);
  bad([{}]);
  bad([{ low: 1 }, { low: 2 }]);                                                                 // both "any gender, any age": ambiguous
  bad([{ gender: "male", ageMaxYears: 10, low: 1 }, { gender: "any", ageMinYears: 5, low: 2 }]);  // overlap through "any"
  bad([{ low: 1, high: 2 }], false);                                                             // numeric limits on a non-numeric field
  assert.doesNotThrow(() => validateReferenceRanges([{ gender: "male", ageMaxYears: 12, low: 1 }, { gender: "male", ageMinYears: 12, low: 2 }], "f", { numeric: true }), "adjacent ranges: the maximum age is exclusive");
  assert.doesNotThrow(() => validateReferenceRanges([{ gender: "male", low: 1 }, { gender: "female", low: 2 }], "f", { numeric: true }));
  assert.deepEqual(validateReferenceRanges(undefined, "f", { numeric: true }), []);
});

test("pickRange chooses the right range for a patient (gender, age) and never guesses", () => {
  const ranges = validateReferenceRanges([
    { gender: "male", ageMinYears: 0, ageMaxYears: 12, low: 1, high: 2 }, { gender: "male", ageMinYears: 12, low: 3, high: 4 },
    { gender: "female", low: 5, high: 6 }], "f", { numeric: true });
  assert.equal(pickRange(ranges, { gender: "Male", ageYears: 5 }).low, 1);
  assert.equal(pickRange(ranges, { gender: "male", ageYears: 12 }).low, 3, "12 belongs to the older range");
  assert.equal(pickRange(ranges, { gender: "female", ageYears: 80 }).low, 5);
  assert.equal(pickRange(ranges, { gender: "male" }), null, "unknown age: only open-ended age ranges can match");
  assert.equal(pickRange(ranges, { gender: "female" }).low, 5);
  assert.equal(pickRange(ranges, { gender: "", ageYears: 30 }), null);
  assert.equal(pickRange([], { gender: "male", ageYears: 5 }), null);
});

// ---- tests (definitions) -----------------------------------------------------------------------------------------
const baseSetup = async (s) => {
  await s.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await s.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await s.sampleTypes.create({ ...ctx, body: { code: "sb", name: "Sample B" } });
  await s.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: def() } });
};
const complete = (over = {}) => ({
  code: "ta", name: "Test Alpha", hmsTestId: "i-alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL",
  fieldConfig: { FA: { unit: "u", precision: 2, validation: { min: 0, max: 10 }, referenceRanges: [{ gender: "any", low: 1, high: 2 }] }, FB: { options: ["One", "Two"] } }, ...over,
});

test("a test links to exactly one Hospital Setup catalogue item, by its stable id, and is created inactive by default", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    const t = await s.tests.create({ ...ctx, body: complete() });
    assert.equal(t.hmsTestId, "i-alpha"); assert.equal(t.hmsTestName, "Test Alpha"); assert.equal(t.active, false); assert.equal(t.version, 1); assert.equal(t.templateVersion, 1);
    await fails(() => s.tests.create({ ...ctx, body: complete({ code: "tb" }) }), "LMS_ALREADY_MAPPED");
    await fails(() => s.tests.create({ ...ctx, body: complete({ code: "tc", hmsTestId: "i-missing" }) }), "LMS_VALIDATION");
    await fails(() => s.tests.create({ ...ctx, body: complete({ code: "ta", hmsTestId: "i-beta" }) }), "LMS_CODE_EXISTS");
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { hmsTestId: "i-beta" } }), "LMS_VALIDATION");
  } finally { await s.cleanup(); }
});

test("activation needs a complete valid configuration; a draft may be incomplete", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    const draft = await s.tests.create({ ...ctx, body: { code: "ta", name: "Test Alpha", hmsTestId: "i-alpha", categoryCode: "cat" } });
    assert.equal(draft.active, false);
    await fails(() => s.tests.setActive({ ...ctx, code: "TA", active: true }), "LMS_VALIDATION");                       // no sample type
    await s.tests.update({ ...ctx, code: "TA", body: { sampleRequirements: [{ sampleTypeCode: "SA" }] } });
    await fails(() => s.tests.setActive({ ...ctx, code: "TA", active: true }), "LMS_VALIDATION");                       // no template
    await s.tests.update({ ...ctx, code: "TA", body: { templateCode: "TPL" } });
    await fails(() => s.tests.setActive({ ...ctx, code: "TA", active: true }), "LMS_VALIDATION");                       // dropdown (FB) still has no options; the decimal field (FA) no longer blocks this on its own
    await s.tests.update({ ...ctx, code: "TA", body: { fieldConfig: { FB: { options: ["One", "Two"] } } } });           // leave FA's precision blank: it should default, not block activation
    const on = await s.tests.setActive({ ...ctx, code: "TA", active: true });
    assert.equal(on.active, true);
    assert.equal(on.fieldConfig.FA.precision, 2, "a decimal field left blank defaults to 2 decimal places instead of failing activation");
    assert.equal((await s.tests.setActive({ ...ctx, code: "TA", active: false })).active, false);
  } finally { await s.cleanup(); }
});

test("a numeric field's decimal places default rather than block activation when left blank", async () => {
  const s = await setup();
  try {
    await s.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
    await s.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
    await s.templates.create({ ...ctx, body: { code: "mix", name: "Mixed", definition: { sections: [{ code: "S", title: "S", fields: [
      { code: "D", label: "Decimal", type: "decimal" }, { code: "P", label: "Pct", type: "percentage" }] }] } } });
    const vf = (field, c) => s.tests.validateFieldConfig(field, c, { complete: true });
    assert.equal(vf({ code: "D", type: "decimal" }, {}).precision, 2);
    assert.equal(vf({ code: "P", type: "percentage" }, {}).precision, 0);
    assert.equal(vf({ code: "D", type: "decimal" }, { precision: 3 }).precision, 3, "an explicit value is still honored");
  } finally { await s.cleanup(); }
});

test("field settings are validated per field type", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    const t = (fieldConfig) => s.tests.create({ ...ctx, body: complete({ code: `t${Math.random().toString(36).slice(2, 6)}`, hmsTestId: "i-beta", fieldConfig }) });
    await fails(() => t({ FA: { precision: 0 } }), "LMS_VALIDATION");                                         // decimal needs >= 1
    await fails(() => t({ FA: { precision: 11 } }), "LMS_VALIDATION");
    // lowest/highest allowed values are gone: a request that still carries them is accepted and they are never stored
    assert.equal(s.tests.validateFieldConfig({ code: "FA", type: "decimal" }, { precision: 2, validation: { min: 5, max: 1 } }, { complete: true }).validation, undefined);
    await fails(() => t({ FA: { precision: 2, referenceRanges: [{ low: 5, high: 1 }] } }), "LMS_VALIDATION");
    await fails(() => t({ FB: { options: ["x", "X"] } }), "LMS_VALIDATION");                                  // duplicate options
  } finally { await s.cleanup(); }
  const s2 = await setup();
  try {
    await baseSetup(s2);
    const draft = await s2.tests.create({ ...ctx, body: complete({ fieldConfig: { FB: { options: [] } } }) });
    assert.equal(draft.active, false, "an empty option list is allowed in a draft");
    await fails(() => s2.tests.create({ ...ctx, body: complete({ code: "x", hmsTestId: "i-beta", fieldConfig: { NOPE: {} } }) }), "LMS_VALIDATION");        // unknown field
    await fails(() => s2.tests.create({ ...ctx, body: complete({ code: "y", hmsTestId: "i-beta", fieldConfig: { FB: { unit: "u", options: ["a"] } } }) }), "LMS_VALIDATION"); // unit on a dropdown
    await fails(() => s2.tests.create({ ...ctx, body: complete({ code: "z", hmsTestId: "i-beta", fieldConfig: { FA: { precision: 2, options: ["a"] }, FB: { options: ["a"] } } }) }), "LMS_VALIDATION"); // options on a decimal
  } finally { await s2.cleanup(); }
});

test("percentage and numeric fields follow their own rules; posneg and text have fixed shapes", async () => {
  const s = await setup();
  try {
    await s.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
    await s.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
    await s.templates.create({ ...ctx, body: { code: "mix", name: "Mixed", definition: { sections: [{ code: "S", title: "S", fields: [
      { code: "N", label: "Whole", type: "numeric" }, { code: "P", label: "Pct", type: "percentage" }, { code: "T", label: "Text", type: "text" }, { code: "PN", label: "Pos/neg", type: "posneg" }, { code: "M", label: "Multi", type: "multiselect" }] }] } } });
    const mk = (fc, extra = {}) => s.tests.create({ ...ctx, body: { code: `m${Math.random().toString(36).slice(2, 6)}`, name: "M", hmsTestId: "i-alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "MIX", fieldConfig: fc, ...extra } });
    await fails(() => mk({ N: { precision: 2 } }), "LMS_VALIDATION");                       // a whole-number field has no decimals
    const vf = (field, c) => s.tests.validateFieldConfig(field, c, { complete: true });
    assert.equal(vf({ code: "P", type: "percentage" }, { precision: 1, validation: { min: -1 } }).validation, undefined, "legacy limits are ignored");
    assert.throws(() => vf({ code: "P", type: "percentage" }, { precision: 1, quickValues: ["a"] }), (e) => e.code === "LMS_VALIDATION");     // quick values are numbers
    assert.throws(() => vf({ code: "P", type: "percentage" }, { precision: 1, quickValues: ["5", "5"] }), (e) => e.code === "LMS_VALIDATION"); // all different
    assert.throws(() => vf({ code: "T", type: "text" }, { quickValues: ["1"] }), (e) => e.code === "LMS_VALIDATION");                         // numeric fields only
    assert.deepEqual(vf({ code: "P", type: "percentage" }, { precision: 1, quickValues: ["5.0", 6, "7.5"] }).quickValues, ["5.0", "6", "7.5"]);
    await fails(() => mk({ T: { maxLength: 0 } }), "LMS_VALIDATION");
    await fails(() => mk({ T: { unit: "u" } }), "LMS_VALIDATION");
    await fails(() => mk({ PN: { options: ["x"] } }), "LMS_VALIDATION");
    const ok = await mk({ N: { unit: "u" }, P: { precision: 1, validation: { min: 0, max: 100 } }, T: { maxLength: 50 }, M: { options: ["a", "b"] }, PN: { referenceText: "free text note" } });
    assert.equal(ok.fieldConfig.N.precision, 0);
    assert.equal(ok.fieldConfig.PN.referenceText, "free text note");
  } finally { await s.cleanup(); }
});

test("test versioning: content changes create an immutable version and pin the template version; activating does not", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    await s.tests.create({ ...ctx, body: complete() });
    await s.tests.setActive({ ...ctx, code: "TA", active: true });
    assert.equal((await s.tests.get(H, "TA")).version, 1, "activation is not a content change");
    const d2 = def(); d2.sections[0].fields.push({ code: "FC", label: "Field C", type: "text", required: false });
    await s.templates.update({ ...ctx, code: "TPL", body: { definition: d2 } });                                  // template v2
    const same = await s.tests.update({ ...ctx, code: "TA", body: { templateCode: "TPL", name: "Test Alpha" } });
    assert.equal(same.templateVersion, 1, "re-sending the template code does not silently upgrade the pinned version");
    assert.equal(same.version, 1);
    const up = await s.tests.update({ ...ctx, code: "TA", body: { templateVersion: 2 } });
    assert.equal(up.templateVersion, 2); assert.equal(up.version, 2);
    const v1 = await s.tests.getVersion(H, "TA", 1);
    assert.equal(v1.templateVersion, 1); assert.equal(v1.version, 1);
    assert.equal((await s.tests.getVersion(H, "TA", 2)).templateVersion, 2);
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { name: "x", expectedVersion: 1 } }), "LMS_VERSION_CONFLICT");
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { templateVersion: 7 } }), "LMS_VALIDATION");
  } finally { await s.cleanup(); }
});

test("deactivation rules: a template or sample type used by an active test cannot be deactivated", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    await s.tests.create({ ...ctx, body: complete() });
    await s.tests.setActive({ ...ctx, code: "TA", active: true });
    await fails(() => s.templates.setActive({ ...ctx, code: "TPL", active: false }), "LMS_IN_USE");
    await fails(() => s.sampleTypes.setActive({ ...ctx, code: "SA", active: false }), "LMS_IN_USE");
    await fails(() => s.categories.setActive({ ...ctx, code: "CAT", active: false }), "LMS_IN_USE");
    await s.sampleTypes.setActive({ ...ctx, code: "SB", active: false });                                         // unused: fine
    await s.tests.setActive({ ...ctx, code: "TA", active: false });
    await s.templates.setActive({ ...ctx, code: "TPL", active: false });
    await s.sampleTypes.setActive({ ...ctx, code: "SA", active: false });
    await s.categories.setActive({ ...ctx, code: "CAT", active: false });
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { sampleRequirements: [{ sampleTypeCode: "SB" }] } }), "LMS_VALIDATION");   // inactive sample type cannot be newly chosen
  } finally { await s.cleanup(); }
});

test("resolveForLine: by stable catalogue id, by exact name only for old lines without an id", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    await s.tests.create({ ...ctx, body: complete() });
    assert.equal((await s.tests.resolveForLine(H, { hmsTestId: "i-alpha", name: "whatever" })).matchedBy, "id");
    assert.equal(await s.tests.resolveForLine(H, { hmsTestId: "i-other", name: "Test Alpha" }), null, "a line WITH an id never falls back to the name");
    assert.equal((await s.tests.resolveForLine(H, { hmsTestId: null, name: "  test ALPHA " })).matchedBy, "name");
    assert.equal(await s.tests.resolveForLine(H, { hmsTestId: null, name: "Test Beta" }), null);
  } finally { await s.cleanup(); }
});

// ---- Hospital Setup catalogue: prices are read, never stored -----------------------------------------------------------
test("CATALOGUE: prices come from Hospital Setup on every read and are never stored by LM", async () => {
  const s = await setup();
  try {
    await baseSetup(s);
    let view = await s.catalogue.overview(H);
    assert.deepEqual(view.catalogue.map((c) => [c.id, c.price, c.status]), [["i-alpha", 111, "needs_configuration"], ["i-beta", 222, "needs_configuration"]]);
    await s.tests.create({ ...ctx, body: complete() });
    view = await s.catalogue.overview(H);
    assert.equal(view.catalogue[0].status, "configured_inactive"); assert.equal(view.catalogue[0].testCode, "TA");
    await s.tests.setActive({ ...ctx, code: "TA", active: true });
    assert.equal((await s.catalogue.overview(H)).catalogue[0].status, "configured");

    catalogue[0].price = 999;                                                                             // the Super Admin changes the price in Hospital Setup
    assert.equal((await s.catalogue.overview(H)).catalogue[0].price, 999, "the new price is read immediately");
    catalogue[0].name = "Renamed in Hospital Setup";                                                      // a rename keeps its mapping (stable id)
    view = await s.catalogue.overview(H);
    assert.equal(view.catalogue[0].testCode, "TA");
    const everything = JSON.stringify(await s.store.allLmDocs());
    assert.ok(!/"(price|prices|fee|fees|amount|cost|charge)"/i.test(everything), "no price-like field anywhere in the LM documents");

    catalogue = catalogue.filter((c) => c.id !== "i-alpha");                                              // removed from Hospital Setup
    view = await s.catalogue.overview(H);
    assert.equal(view.removedFromHospitalSetup.length, 1); assert.equal(view.removedFromHospitalSetup[0].testCode, "TA");
  } finally { await s.cleanup(); }
});

test("the store refuses any LM document that carries a price-like field, at any depth", async () => {
  const s = await setup();
  try {
    const doc = (extra) => ({ _id: "lms:x:1", type: "lms_x", hospitalId: H, ...extra });
    for (const extra of [{ price: 1 }, { fee: 1 }, { nested: { deep: { amount: 5 } } }, { list: [{ Cost: 2 }] }, { prices: {} }]) {
      await assert.rejects(() => s.store.create(doc(extra)), (e) => e.code === "LMS_DOC_PRICE");
    }
    await assert.doesNotReject(() => s.store.create(doc({ priceless: true, description: "no money here" })));
  } finally { await s.cleanup(); }
});

// ---- label settings ---------------------------------------------------------------------------------------------------
test("label size is configurable and validated; defaults apply until saved", async () => {
  const s = await setup();
  try {
    assert.deepEqual([(await s.label.get(H)).widthMm, (await s.label.get(H)).heightMm], [50, 30]);
    const saved = await s.label.save({ ...ctx, body: { widthMm: 80, heightMm: 40, show: { tests: false } } });
    assert.equal(saved.widthMm, 80); assert.equal(saved.show.tests, false); assert.equal(saved.show.patientName, true); assert.equal(saved.isDefault, false);
    await fails(() => s.label.save({ ...ctx, body: { widthMm: 10, heightMm: 40 } }), "LMS_VALIDATION");
    await fails(() => s.label.save({ ...ctx, body: { widthMm: 80, heightMm: 500 } }), "LMS_VALIDATION");
    await fails(() => s.label.save({ ...ctx, body: { widthMm: 80, heightMm: 40, show: { bogus: true } } }), "LMS_VALIDATION");
    await fails(() => s.label.save({ ...ctx, body: { widthMm: "80", heightMm: 40 } }), "LMS_VALIDATION");
    assert.equal((await s.label.save({ ...ctx, body: { widthMm: 60, heightMm: 30 } })).widthMm, 60);
  } finally { await s.cleanup(); }
});

test("configuration of another hospital is invisible", async () => {
  const s = await setup();
  try {
    await s.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
    assert.equal(await s.sampleTypes.get("admin-2", "SA"), null);
    assert.deepEqual(await s.sampleTypes.list("admin-2"), []);
    await s.categories.create({ ...ctx, body: { code: "cat", name: "C" } });
    assert.equal(await s.categories.get("admin-2", "CAT"), null);
    assert.equal((await s.label.get("admin-2")).isDefault, true);
  } finally { await s.cleanup(); }
});
