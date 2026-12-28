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

test("a label number typed at collection is linked to ONE patient's sample: found by scan box, never used twice, optional", async () => {
  const live = await makeTempDb("label-number");
  try {
    const H = "admin-1"; const ctx = { hospitalId: H, user: { role: "admin", _id: "admin-1" } }; const tech = { _id: "t-1", staffRole: "lab_technician", name: "Tech" };
    const store = createLmStore({ db: live.db }); const audit = createAuditService({ store }); const orders = createOrderService({ store });
    const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
    const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Reason" });
    const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
    const categories = createCategoryService({ store, audit }); const templates = createTemplateService({ store, audit });
    const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 1 }] });
    const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig: createLabelConfigService({ store, audit }) });
    await categories.create({ ...ctx, body: { code: "c", name: "C" } });
    await sampleTypes.create({ ...ctx, body: { code: "s", name: "S" } });
    await technicians.create({ ...ctx, body: { code: "T1", name: "Tech One" } });
    await templates.createFromStarter({ ...ctx, body: { starter: "narrative", code: "tp", name: "TP" } });
    await tests.create({ ...ctx, body: { code: "t", name: "T", hmsTestId: "alpha", categoryCode: "C", sampleRequirements: [{ sampleTypeCode: "S" }], templateCode: "TP", fieldConfig: {}, active: true } });
    for (const id of ["tx-1", "tx-2", "tx-3"]) await orders.syncFromTransaction(labTx({ _id: id, createdAt: new Date(Date.now() - 3600000).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
    const reg = (txId, labelNumber) => samples.register({ ...ctx, user: tech, txId, body: { sampleTypeCode: "S", lineNos: [1], performedByCode: "T1", ...(labelNumber !== undefined ? { labelNumber } : {}) } });

    const a = await reg("tx-1", " ab 123 ");
    assert.equal(a.labelNumber, "AB123", "spaces ignored, upper case");
    assert.equal((await samples.byBarcode(H, "ab123")).sampleId, a.sampleId, "the label number finds the sample");
    assert.equal((await samples.byBarcode(H, a.sampleId)).sampleId, a.sampleId, "the sample id still works");
    await assert.rejects(() => reg("tx-2", "AB123"), (e) => e.code === "LMS_LABEL_IN_USE" && e.status === 409);
    await assert.rejects(() => reg("tx-2", "bad/label"), (e) => e.code === "LMS_VALIDATION");
    const b = await reg("tx-2");
    assert.equal(b.labelNumber, null, "the label number is optional");
    const c = await reg("tx-3", "AB124");
    assert.equal(c.labelNumber, "AB124");
    assert.equal((await samples.labelData({ hospitalId: H, sampleId: c.sampleId })).labelNumber, "AB124");
  } finally { await live.cleanup(); }
});
