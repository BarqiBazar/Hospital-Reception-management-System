const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService, fieldsOf } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { withItemIds } = require("../../utils/patientBilling");
const { seedStarterCatalogue } = require("../../lm/seed/seedService");
const starter = require("../../lm/seed/starter");
const { evaluate } = require("../../lm/results/validator");
const { makeTempDb } = require("./helpers");

const H = "admin-1";

/** Real services on a temp database; Hospital Setup is an in-memory settings document. */
const setup = async (labTests = []) => {
  const t = await makeTempDb("starter");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type", extraText: [{ key: "container", max: 200 }, { key: "collectionInstructions", max: 600 }], blockedReason: async (h, c) => ((await tests.countActiveUsingSampleType(h, c)) ? "in use" : null) });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit, testsUsingCategory: (h, c) => tests.countActiveInCategory(h, c) });
  const templates = createTemplateService({ store, audit, activeTestsUsing: (h, c) => tests.countActiveUsingTemplate(h, c) });
  const doc = { _id: "settings-1", labTests };
  const fetchCatalogue = async () => {
    const demo = (doc.labTestsDemo && doc.labTestsDemo.prices) || {};
    return withItemIds(doc.labTests).map((x) => ({ id: x.id, name: x.name, price: Number(x.price) || 0, demoPrice: demo[x.id] !== undefined && Number(demo[x.id]) === Number(x.price) }));
  };
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const catalogue = createCatalogueService({ fetchCatalogue, tests });
  const config = { categories, sampleTypes, reasons, templates, tests };
  const settings = { read: async () => doc, save: async (d) => { Object.assign(doc, JSON.parse(JSON.stringify(d))); } };
  return { ...t, store, config, settings, doc, catalogue, run: (o = {}) => seedStarterCatalogue({ hospitalId: H, config, settings, ...o }) };
};

test("starter catalogue loads completely, with the right sizes, markers and no duplicates on re-runs", async () => {
  const s = await setup([{ name: "CBC (Complete Blood Count)", price: 777 }, { name: "X-Ray Chest", price: 600 }]);
  try {
    const r1 = await s.run();
    assert.equal(r1.tests.created, starter.TESTS.length);
    assert.equal(r1.categories.created, starter.CATEGORIES.length);
    assert.ok(starter.TESTS.length >= 100 && starter.TESTS.length <= 150, `test count ${starter.TESTS.length}`);
    const docsAfter1 = (await s.store.allLmDocs()).length;
    const r2 = await s.run(); const r3 = await s.run();
    for (const r of [r2, r3]) { assert.equal(r.tests.created, 0); assert.equal(r.templates.created, 0); assert.equal(r.categories.created, 0); assert.equal(r.catalogueItemsAdded, 0); }
    const docsAfter3 = (await s.store.allLmDocs()).filter((d) => d.type !== "lms_audit").length;
    assert.equal(docsAfter3, (await s.store.allLmDocs()).filter((d) => d.type !== "lms_audit").length);
    assert.equal((await s.store.allLmDocs()).length, docsAfter1, "re-running creates no document");
    // everything is marked
    const tests = await s.config.tests.list(H);
    assert.equal(tests.length, starter.TESTS.length);
    assert.ok(tests.every((t) => t.source === "starter" && t.active));
    assert.equal(new Set(tests.map((t) => t.hmsTestId)).size, tests.length, "one Hospital Setup item per test");
    // the existing CBC price was NOT touched and is not flagged demo
    const cbc = s.doc.labTests.find((x) => x.name === "CBC (Complete Blood Count)");
    assert.equal(cbc.price, 777);
    assert.equal(s.doc.labTests.find((x) => x.name === "X-Ray Chest").price, 600);
    const overview = await s.catalogue.overview(H);
    const cbcRow = overview.catalogue.find((c) => c.name === cbc.name);
    assert.equal(cbcRow.demoPrice, false);
    assert.ok(overview.catalogue.filter((c) => c.demoPrice).length > 90);
    // editing a price in Hospital Setup removes the DEMO flag for that item
    const target = s.doc.labTests.find((x) => x.name === "Lipid Profile"); target.price = 1234;
    assert.equal((await s.catalogue.overview(H)).catalogue.find((c) => c.name === "Lipid Profile").demoPrice, false);
    // no price anywhere in the laboratory database (the store would refuse it)
    assert.ok((await s.store.allLmDocs()).every((d) => !JSON.stringify(d).match(/"(price|fee|amount|cost|charge)s?"/i)));
  } finally { await s.cleanup(); }
});

test("seed never overwrites manual work: edited test/template, deactivated category and renamed items survive", async () => {
  const s = await setup();
  try {
    await s.run();
    const user = { _id: "u", name: "Admin" };
    await s.config.tests.update({ hospitalId: H, user, code: "ESR", body: { name: "ESR (edited by admin)", turnaroundHours: 9 } });
    const tpl = await s.config.templates.get(H, "TPL-RETIC");
    const def = JSON.parse(JSON.stringify(tpl.definition)); def.sections[0].fields.push({ code: "EXTRA", label: "Extra", type: "text", required: false });
    await s.config.templates.update({ hospitalId: H, user, code: "TPL-RETIC", body: { definition: def } });
    await s.config.tests.setActive({ hospitalId: H, user, code: "ABO-RH", active: false });
    const r = await s.run();
    assert.equal(r.tests.created, 0);
    const esr = await s.config.tests.get(H, "ESR");
    assert.equal(esr.name, "ESR (edited by admin)"); assert.equal(esr.turnaroundHours, 9); assert.equal(esr.version, 2);
    assert.equal((await s.config.templates.get(H, "TPL-RETIC")).version, 2);
    assert.ok(await s.config.templates.getVersion(H, "TPL-RETIC", 1), "old template version kept");
    assert.equal((await s.config.tests.get(H, "ABO-RH")).active, false);
    // a deleted-from-store test is re-created only if its code is absent (not tested here); a manually added test coexists
    await s.settings.read().then((d) => { d.labTests.push({ name: "Custom Manual Test", price: 99 }); });
    const [item] = (await s.catalogue.overview(H)).catalogue.filter((c) => c.name === "Custom Manual Test");
    await s.config.tests.create({ hospitalId: H, user, body: { code: "CUSTOM1", hmsTestId: item.id, name: "Custom Manual Test", categoryCode: "HEM-RTN", sampleRequirements: [{ sampleTypeCode: "WB" }], templateCode: "TPL-QUANT", fieldConfig: { VALUE: { precision: 1 } }, active: true } });
    await s.run();
    assert.equal((await s.config.tests.list(H)).length, starter.TESTS.length + 1);
  } finally { await s.cleanup(); }
});

test("every seeded test is consistent: category, sample type, template fields, units, precision, options and ranges", async () => {
  const s = await setup();
  try {
    await s.run();
    const cats = new Map((await s.config.categories.list(H)).map((c) => [c.code, c]));
    const types = new Map((await s.config.sampleTypes.list(H)).map((c) => [c.code, c]));
    for (const t of await s.config.tests.list(H)) {
      assert.ok(cats.get(t.categoryCode), `${t.code}: category`);
      assert.ok(cats.get(t.categoryCode).parentCode, `${t.code}: tests sit in a subcategory`);
      assert.ok(t.sampleRequirements.length === 1 && types.get(t.sampleRequirements[0].sampleTypeCode), `${t.code}: sample type`);
      assert.ok(t.container && t.collectionInstructions && t.turnaroundHours > 0 && t.description, `${t.code}: details`);
      const tv = await s.config.templates.getVersion(H, t.templateCode, t.templateVersion);
      const fields = fieldsOf(tv.definition);
      assert.deepEqual(Object.keys(t.fieldConfig).filter((k) => !fields.some((f) => f.code === k)), [], `${t.code}: unknown field config`);
      for (const f of fields) {
        const cfg = t.fieldConfig[f.code] || {};
        if (["numeric", "decimal", "percentage"].includes(f.type)) {
          assert.ok(typeof cfg.precision === "number", `${t.code}.${f.code}: precision`);
          for (const r of cfg.referenceRanges || []) assert.ok(r.provisional === true && r.basis, `${t.code}.${f.code}: provisional range`);
        }
        if (f.type === "dropdown") assert.ok((cfg.options || []).length >= 1, `${t.code}.${f.code}: options`);
      }
      assert.ok(fields.some((f) => f.code === "COMMENTS" && !f.required), `${t.code}: comments field`);
      // an empty draft produces no structural problem and required fields are reported
      const ev = evaluate({ fields, fieldConfig: t.fieldConfig, values: {}, patient: { age: 30, gender: "male" } });
      assert.ok(ev.errors.every((e) => e.message === "This field is required."));
    }
    // sample types and reasons
    assert.equal(types.size, 12); assert.equal((await s.config.reasons.list(H)).length, 11);
    assert.ok([...types.values()].every((x) => x.container && x.collectionInstructions && x.source === "starter"));
  } finally { await s.cleanup(); }
});

test("critical and normal evaluation with seeded CBC settings; urine template has the required parameters", async () => {
  const s = await setup();
  try {
    await s.run();
    const cbc = await s.config.tests.get(H, "CBC");
    const tv = await s.config.templates.getVersion(H, cbc.templateCode, cbc.templateVersion);
    const fields = fieldsOf(tv.definition);
    for (const need of ["HGB", "RBC", "WBC", "PLT", "HCT", "MCV", "MCH", "MCHC", "RDW", "NEUT", "LYMPH", "MONO", "EOS", "BASO"]) assert.ok(fields.some((f) => f.code === need), need);
    const bad = evaluate({ fields, fieldConfig: cbc.fieldConfig, values: { HGB: "6.5", WBC: "7.0", PLT: "100" }, patient: { age: 30, gender: "female" } });
    assert.equal(bad.warnings.find((w) => w.fieldCode === "HGB").kind, "critical_below");
    assert.equal(bad.warnings.find((w) => w.fieldCode === "PLT").kind, "below");
    assert.ok(bad.evaluations.find((e) => e.fieldCode === "WBC").outcome === "within");
    const labels = fieldsOf((await s.config.templates.get(H, "TPL-URINE-RE")).definition).map((f) => f.label).join("|");
    for (const w of ["Colour", "Appearance", "Specific Gravity", "pH", "Protein", "Glucose", "Ketones", "Blood", "Bilirubin", "Urobilinogen", "RBCs", "WBCs", "Epithelial", "Crystals", "Casts"]) assert.ok(labels.includes(w), w);
    for (const [c, ws] of [["TPL-LFT", ["ALT", "AST", "ALP", "Total Bilirubin", "Direct Bilirubin", "Indirect Bilirubin", "Albumin", "Total Protein"]], ["TPL-RFT", ["Urea", "Creatinine", "Uric Acid", "Sodium", "Potassium", "Chloride"]]]) {
      const l = fieldsOf((await s.config.templates.get(H, c)).definition).map((f) => f.label).join("|");
      for (const w of ws) assert.ok(l.includes(w), `${c} ${w}`);
    }
  } finally { await s.cleanup(); }
});
