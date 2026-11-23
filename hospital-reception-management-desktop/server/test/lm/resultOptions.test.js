"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { evaluate } = require("../../lm/results/validator");
const { PRESETS, PRESET_VERSION } = require("../../lm/config/resultPresets");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { makeTempDb } = require("./helpers");

const ctx = { hospitalId: "admin-1", user: { role: "admin", _id: "admin-1", name: "Super Admin" } };
const CATALOGUE = [{ id: "u", name: "Urine R/E", price: 100 }, { id: "s", name: "Stool R/E", price: 100 }];
/** A small service stack with its own catalogue (nothing else of the laboratory is needed). */
const stack = async () => {
  const t = await makeTempDb("resopts");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => CATALOGUE });
  await categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  return { ...t, store, audit, templates, tests };
};

/**
 * "Suggested result options": test-specific dropdowns for findings that are still typed. A one-time Super Admin helper that only
 * touches fields still set up as free text, writes new template + test versions, and never overwrites the Administrator.
 */

const F = (code, label, type, required = false) => ({ code, label, type, required });
let s;
before(async () => {
  s = await stack();
  // URINE-RE: free-text microscopy (with a maximum length, as the starter data has), one field the Administrator already made a dropdown.
  await s.templates.create({ ...ctx, body: { code: "TPL-UR", name: "Urine R/E", definition: { sections: [{ code: "MICRO", title: "Microscopy", fields: [
    F("RBCS", "RBCs", "text"), F("WBCS", "WBCs", "text"), F("EPITHELIAL", "Epithelial Cells", "dropdown"), F("CRYSTALS", "Crystals", "text"), F("CASTS", "Casts", "text"), F("OTHER", "Other", "text"), F("COMMENTS", "Comments", "text")] }] } } });
  await s.tests.create({ ...ctx, body: { code: "URINE-RE", hmsTestId: "u", name: "Urine R/E", categoryCode: "CAT", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-UR",
    fieldConfig: { RBCS: { maxLength: 100, referenceText: "0-2 /HPF" }, EPITHELIAL: { options: ["Mine A", "Mine B"] } }, active: true } });
  // STOOL-RE: an existing dropdown that gets a default, plus one test that sits on an OLDER template version.
  await s.templates.create({ ...ctx, body: { code: "TPL-ST", name: "Stool R/E", definition: { sections: [{ code: "M", title: "Stool", fields: [F("MUCUS", "Mucus", "dropdown"), F("PUS", "Pus Cells", "text")] }] } } });
  await s.tests.create({ ...ctx, body: { code: "STOOL-RE", hmsTestId: "s", name: "Stool R/E", categoryCode: "CAT", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-ST", fieldConfig: { MUCUS: { options: ["Absent", "Present"] } }, active: true } });
  await s.templates.update({ ...ctx, code: "TPL-ST", body: { definition: { sections: [{ code: "M", title: "Stool", fields: [F("MUCUS", "Mucus", "dropdown"), F("PUS", "Pus Cells", "text"), F("EXTRA", "Extra", "text")] }] } } });   // head is now v2, STOOL-RE stays on v1
});
after(async () => { await s.cleanup(); });

const cfgOf = async (code) => (await s.tests.get(ctx.hospitalId, code)).fieldConfig;

test("dry run: reports what would change and writes nothing", async () => {
  const before = { urine: (await s.tests.get(ctx.hospitalId, "URINE-RE")).version, tpl: (await s.templates.get(ctx.hospitalId, "TPL-UR")).version };
  const r = await s.tests.applyResultOptions({ ...ctx, dryRun: true });
  assert.equal(r.dryRun, true);
  const urine = r.changed.find((c) => c.code === "URINE-RE");
  assert.deepEqual(urine.fields.map((x) => x.field).sort(), ["CASTS", "CRYSTALS", "OTHER", "RBCS", "WBCS"], "only the fields still typed as text");
  assert.ok(!r.changed.some((c) => c.code === "STOOL-RE"), "a test on an older template version is not touched");
  assert.ok(r.skipped.some((x) => x.test === "STOOL-RE" && /older|version/i.test(x.reason)));
  assert.equal((await s.tests.get(ctx.hospitalId, "URINE-RE")).version, before.urine, "no new test version");
  assert.equal((await s.templates.get(ctx.hospitalId, "TPL-UR")).version, before.tpl, "no new template version");
  assert.equal(await s.store.get("lms:cfg:resultoptions"), null, "no marker on a dry run");
});

test("apply: text fields become dropdowns that also allow a typed result; new versions; the Administrator's own dropdown is kept", async () => {
  const oldTpl = await s.templates.getVersion(ctx.hospitalId, "TPL-UR", 1);
  const r = await s.tests.applyResultOptions(ctx);
  assert.equal(r.dryRun, false);
  assert.deepEqual(r.templates, [{ code: "TPL-UR", fields: ["RBCS", "WBCS", "CRYSTALS", "CASTS", "OTHER"], fromVersion: 1, toVersion: 2 }]);

  const t = await s.tests.get(ctx.hospitalId, "URINE-RE");
  assert.equal(t.templateVersion, 2, "the test moved to the new template version");
  assert.equal(t.version, 2, "and has a new test version");
  const tpl = await s.templates.get(ctx.hospitalId, "TPL-UR");
  const types = Object.fromEntries(tpl.definition.sections[0].fields.map((f) => [f.code, f.type]));
  assert.deepEqual(types, { RBCS: "dropdown", WBCS: "dropdown", EPITHELIAL: "dropdown", CRYSTALS: "dropdown", CASTS: "dropdown", OTHER: "dropdown", COMMENTS: "text" }, "free-text comments stay text");

  const cfg = await cfgOf("URINE-RE");
  assert.ok(cfg.RBCS.options.includes("0-2 /HPF") && cfg.RBCS.allowCustom === true);
  assert.equal(cfg.RBCS.maxLength, undefined, "a text-only setting is dropped");
  assert.equal(cfg.RBCS.referenceText, "0-2 /HPF", "the reference note is kept");
  assert.equal(cfg.CRYSTALS.defaultValue, "Nil");
  assert.equal(cfg.RBCS.defaultValue, undefined, "no default where a finding is not normally absent");
  assert.deepEqual(cfg.EPITHELIAL, { options: ["Mine A", "Mine B"] }, "the Administrator's own setup is untouched");
  assert.ok(r.skipped.some((x) => x.test === "URINE-RE" && x.field === "EPITHELIAL" && /Administrator/.test(x.reason)));

  const oldAfter = await s.templates.getVersion(ctx.hospitalId, "TPL-UR", 1);
  assert.deepEqual(oldAfter.definition, oldTpl.definition, "the earlier template version (open results are pinned to it) is unchanged");
  const marker = await s.store.get("lms:cfg:resultoptions");
  assert.equal(marker.applied["URINE-RE"], PRESET_VERSION);
});

test("the new options are what result entry accepts: listed, typed, or refused", async () => {
  const tpl = await s.templates.get(ctx.hospitalId, "TPL-UR");
  const fields = tpl.definition.sections.flatMap((x) => x.fields);
  const fieldConfig = await cfgOf("URINE-RE");
  const run = (values) => evaluate({ fields, fieldConfig, values });
  assert.deepEqual(run({ RBCS: "2-4 /HPF" }).errors.filter((e) => e.fieldCode === "RBCS"), []);
  assert.deepEqual(run({ CASTS: "Hyaline, few" }).errors.filter((e) => e.fieldCode === "CASTS"), [], "a typed result is accepted");
  assert.equal(run({ RBCS: "x".repeat(101) }).errors.filter((e) => e.fieldCode === "RBCS").length, 1, "but bounded");
});

test("a test is processed once: running again changes nothing and keeps later edits", async () => {
  // the Administrator removes the CRYSTALS default and changes a list afterwards
  const cur = await s.tests.get(ctx.hospitalId, "URINE-RE");
  const fc = { ...cur.fieldConfig, CRYSTALS: { ...cur.fieldConfig.CRYSTALS } };
  delete fc.CRYSTALS.defaultValue;
  await s.tests.update({ ...ctx, code: "URINE-RE", body: { fieldConfig: fc } });
  const version = (await s.tests.get(ctx.hospitalId, "URINE-RE")).version;
  const r = await s.tests.applyResultOptions(ctx);
  assert.equal(r.changed.length, 0);
  assert.equal((await s.tests.get(ctx.hospitalId, "URINE-RE")).version, version, "no new version");
  assert.equal((await cfgOf("URINE-RE")).CRYSTALS.defaultValue, undefined, "the Administrator's removal of the default is respected");
});

test("an existing dropdown gets its default once its test is on the newest template", async () => {
  const cur = await s.tests.get(ctx.hospitalId, "STOOL-RE");
  await s.tests.update({ ...ctx, code: "STOOL-RE", body: { templateVersion: 2 } });
  const r = await s.tests.applyResultOptions(ctx);
  const stool = r.changed.find((c) => c.code === "STOOL-RE");
  assert.deepEqual(stool.fields.map((x) => [x.field, x.action]).sort(), [["MUCUS", "default"], ["PUS", "dropdown"]]);
  const cfg = await cfgOf("STOOL-RE");
  assert.equal(cfg.MUCUS.defaultValue, "Absent");
  assert.deepEqual(cfg.MUCUS.options, ["Absent", "Present"]);
  assert.ok(cur.version < (await s.tests.get(ctx.hospitalId, "STOOL-RE")).version);
});

test("tests the hospital does not have are reported, never invented", async () => {
  const r = await s.tests.applyResultOptions({ ...ctx, dryRun: true });
  assert.ok(r.skipped.some((x) => x.test === "SEMEN" && /not configured/i.test(x.reason)));
  assert.equal((await s.tests.list(ctx.hospitalId)).some((t) => t.code === "SEMEN"), false);
});

// ---- the data itself ----
test("every preset passes the same validation the Administrator's editor does", () => {
  for (const p of PRESETS) for (const [code, pf] of Object.entries(p.fields)) {
    if (!pf.options) continue;
    const out = s.tests.validateFieldConfig({ code, type: "dropdown" }, { options: pf.options, allowCustom: pf.allowCustom, defaultValue: pf.defaultValue }, { complete: true });
    assert.deepEqual(out.options, pf.options, `${p.test}.${code}`);
    assert.ok(pf.options.length >= 3 && pf.options.length <= 50, `${p.test}.${code} list size`);
  }
});

test("every preset test and field exists in the shipped default package (no drift)", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "lm", "defaults", "defaultPackage.json"), "utf8"));
  const tests = new Map(pkg.docs.filter((d) => d.type === "lms_test").map((d) => [d.code, d]));
  const tpls = new Map(pkg.docs.filter((d) => d.type === "lms_template").map((d) => [d.code, d]));
  for (const p of PRESETS) {
    const t = tests.get(p.test);
    assert.ok(t, `${p.test} is in the package`);
    const tpl = tpls.get(t.templateCode);
    const byCode = new Map(tpl.definition.sections.flatMap((x) => x.fields).map((f) => [f.code, f]));
    for (const [code, pf] of Object.entries(p.fields)) {
      const f = byCode.get(code);
      assert.ok(f, `${p.test}.${code} exists`);
      if (pf.options) assert.equal(f.type, "text", `${p.test}.${code} is free text in the package`);
      else if (pf.quickValues) assert.ok(["decimal", "numeric", "percentage"].includes(f.type), `${p.test}.${code} is a number field in the package`);
      else assert.equal(f.type, "dropdown", `${p.test}.${code} is a dropdown in the package`);
      if (!pf.options && !pf.quickValues) assert.ok(((t.fieldConfig[code] || {}).options || []).includes(pf.defaultValue), `${p.test}.${code} has the option "${pf.defaultValue}"`);
    }
  }
});
