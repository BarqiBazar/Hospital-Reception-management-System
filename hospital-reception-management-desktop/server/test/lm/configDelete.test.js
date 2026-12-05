const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { makeTempDb, labTx } = require("./helpers");

/**
 * Permanent deletion of Categories, Templates, Sample types and Rejection reasons — wired the same way as
 * server/lm/index.js wires it: inactive required, plus (for the two tests reference and the two real samples
 * reference) a usage count of zero. Mirrors samples.test.js's own self-contained stack. Fixtures are fake.
 */
const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const tech = { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech One" };
const ctx = { hospitalId: H, user: admin };
const FIXED = new Date(2026, 10, 12, 9, 0, 0);
const catalogue = [{ id: "alpha", name: "Test Alpha", price: 1 }];
const tx = (over = {}) => labTx({ _id: "tx-1", orderNumber: "R-1001", createdAt: new Date(2026, 10, 12, 8, 0, 0).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }] }, ...over });
const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);
const usageCount = (store, view) => async (h, code) => (await store.query(view, { startkey: [h, code], endkey: [h, code, {}] })).length;

const setup = async () => {
  const t = await makeTempDb("config-delete");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  const sampleTypes = createNamedListService({
    store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type",
    usageCheck: async (h, code) => (await testSvc.countUsingSampleType(h, code)) + (await usageCount(store, "samplesBySampleType")(h, code)),
  });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason", usageCheck: usageCount(store, "samplesByRejectionReason") });
  const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
  const categories = createCategoryService({ store, audit, testsEverUsingCategory: (h, c) => testSvc.countInCategory(h, c) });
  const templates = createTemplateService({ store, audit, testsEverUsing: (h, c) => testSvc.countUsingTemplate(h, c) });
  let testSvc = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => catalogue });
  const labelConfig = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests: testSvc, sampleTypes, reasons, technicians, labelConfig, now: () => FIXED });

  await categories.create({ ...ctx, body: { code: "CAT", name: "Category" } });
  await categories.create({ ...ctx, body: { code: "SUB", name: "Sub", parentCode: "CAT" } });
  await templates.create({ ...ctx, body: { code: "TPL", name: "T", definition: { sections: [{ code: "S", title: "S", fields: [{ code: "F", label: "F", type: "text", required: true }] }] } } });
  await sampleTypes.create({ ...ctx, body: { code: "SA", name: "Sample SA" } });
  await reasons.create({ ...ctx, body: { code: "R1", name: "Clotted" } });
  await technicians.create({ ...ctx, body: { code: "T1", name: "Tech One" } });
  await orders.syncFromTransaction(tx());
  return { ...t, store, categories, templates, sampleTypes, reasons, technicians, testSvc, samples, orders };
};

test("a Category with a subcategory cannot be deleted, even once inactive", async () => {
  const s = await setup();
  try {
    await s.categories.setActive({ ...ctx, code: "SUB", active: false });
    await s.categories.setActive({ ...ctx, code: "CAT", active: false });
    await fails(() => s.categories.remove({ ...ctx, code: "CAT" }), "LMS_IN_USE");
    assert.ok(await s.categories.get(H, "CAT"), "kept");
  } finally { await s.cleanup(); }
});

test("a Category used by a test (even an inactive one) cannot be deleted; an unused one can", async () => {
  const s = await setup();
  try {
    await s.testSvc.create({ ...ctx, body: { code: "TA", name: "Test A", hmsTestId: "alpha", categoryCode: "SUB", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: {}, active: false } });
    await s.categories.setActive({ ...ctx, code: "SUB", active: false });
    await fails(() => s.categories.remove({ ...ctx, code: "SUB" }), "LMS_IN_USE");

    await s.categories.create({ ...ctx, body: { code: "UNUSED", name: "Unused" } });
    await s.categories.setActive({ ...ctx, code: "UNUSED", active: false });
    const removed = await s.categories.remove({ ...ctx, code: "UNUSED" });
    assert.deepEqual(removed, { code: "UNUSED", name: "Unused" });
    assert.equal(await s.categories.get(H, "UNUSED"), null);
  } finally { await s.cleanup(); }
});

test("still-active Category/Template/Sample type/Rejection reason refuse deletion (deactivate first)", async () => {
  const s = await setup();
  try {
    await fails(() => s.categories.remove({ ...ctx, code: "CAT" }), "LMS_STILL_ACTIVE");
    await fails(() => s.templates.remove({ ...ctx, code: "TPL" }), "LMS_STILL_ACTIVE");
    await fails(() => s.sampleTypes.remove({ ...ctx, code: "SA" }), "LMS_STILL_ACTIVE");
    await fails(() => s.reasons.remove({ ...ctx, code: "R1" }), "LMS_STILL_ACTIVE");
  } finally { await s.cleanup(); }
});

test("a Template used by a test (even an inactive one) cannot be deleted, and its version documents go with it when it is", async () => {
  const s = await setup();
  try {
    await s.testSvc.create({ ...ctx, body: { code: "TA", name: "Test A", hmsTestId: "alpha", categoryCode: "CAT", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: {}, active: false } });
    await s.templates.setActive({ ...ctx, code: "TPL", active: false });
    await fails(() => s.templates.remove({ ...ctx, code: "TPL" }), "LMS_IN_USE");

    await s.templates.create({ ...ctx, body: { code: "T2", name: "Unused template", definition: { sections: [{ code: "S", title: "S", fields: [{ code: "F", label: "F", type: "text", required: true }] }] } } });
    await s.templates.update({ ...ctx, code: "T2", body: { definition: { sections: [{ code: "S2", title: "S2", fields: [{ code: "F2", label: "F2", type: "text", required: true }] }] }, expectedVersion: 1 } });   // version 2
    await s.templates.setActive({ ...ctx, code: "T2", active: false });
    await s.templates.remove({ ...ctx, code: "T2" });
    assert.equal(await s.templates.get(H, "T2"), null);
    assert.equal(await s.store.get("lms:tplver:T2:1"), null, "version 1 is gone too");
    assert.equal(await s.store.get("lms:tplver:T2:2"), null, "version 2 is gone too");
  } finally { await s.cleanup(); }
});

test("a Sample type used by a real sample cannot be deleted; an unused one can", async () => {
  const s = await setup();
  try {
    await s.testSvc.create({ ...ctx, body: { code: "TA", name: "Test A", hmsTestId: "alpha", categoryCode: "CAT", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: {}, active: true } });
    await s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } });
    await s.testSvc.setActive({ ...ctx, code: "TA", active: false });
    await s.sampleTypes.setActive({ ...ctx, code: "SA", active: false });
    await fails(() => s.sampleTypes.remove({ ...ctx, code: "SA" }), "LMS_IN_USE");

    await s.sampleTypes.create({ ...ctx, body: { code: "SB", name: "Sample SB" } });
    await s.sampleTypes.setActive({ ...ctx, code: "SB", active: false });
    await s.sampleTypes.remove({ ...ctx, code: "SB" });
    assert.equal(await s.sampleTypes.get(H, "SB"), null);
  } finally { await s.cleanup(); }
});

test("a Rejection reason used by a real rejected sample cannot be deleted; an unused one can", async () => {
  const s = await setup();
  try {
    await s.testSvc.create({ ...ctx, body: { code: "TA", name: "Test A", hmsTestId: "alpha", categoryCode: "CAT", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: {}, active: true } });
    const sample = await s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } });
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: sample.sampleId, body: { reasonCode: "R1" } });
    await s.reasons.setActive({ ...ctx, code: "R1", active: false });
    await fails(() => s.reasons.remove({ ...ctx, code: "R1" }), "LMS_IN_USE");

    await s.reasons.create({ ...ctx, body: { code: "R2", name: "Unused reason" } });
    await s.reasons.setActive({ ...ctx, code: "R2", active: false });
    await s.reasons.remove({ ...ctx, code: "R2" });
    assert.equal(await s.reasons.get(H, "R2"), null);
  } finally { await s.cleanup(); }
});
