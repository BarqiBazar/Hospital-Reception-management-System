/**
 * Shared fixture for the Phase 4 tests: a real temporary PouchDB with the whole LM service stack, a fake
 * configuration (nothing medical), an order with received samples, and a helper to build more. Fixtures only.
 */
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createAttributeService } = require("../../lm/config/attributes");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { createResultService } = require("../../lm/results/resultService");
const { createRecoveryService } = require("../../lm/recovery/recoveryService");
const { makeTempDb, labTx } = require("./helpers");

const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const tech = { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech One" };
const ctx = { hospitalId: H, user: admin };
const FIXED = new Date(2026, 10, 12, 9, 0, 0);
const catalogue = [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }, { id: "gamma", name: "Test Gamma", price: 3 }];

const DEFINITION = { sections: [{ code: "S", title: "Section", fields: [
  { code: "N", label: "Whole", type: "numeric", required: true },
  { code: "D", label: "Dec", type: "decimal", required: true },
  { code: "P", label: "Pct", type: "percentage", required: false },
  { code: "T", label: "Text", type: "text", required: false },
  { code: "DD", label: "Drop", type: "dropdown", required: true },
  { code: "MS", label: "Multi", type: "multiselect", required: false },
  { code: "PN", label: "Pos", type: "posneg", required: false }] }] };
const FIELD_CONFIG = {
  N: { validation: { min: 0, max: 10 } },
  D: { unit: "u", precision: 2, validation: { min: 0, max: 100 }, referenceRanges: [
    { gender: "male", ageMinYears: 0, ageMaxYears: 18, low: 1, high: 2 }, { gender: "male", ageMinYears: 18, low: 3, high: 4 }, { gender: "female", low: 5, high: 6 }] },
  P: { precision: 1 }, T: { maxLength: 10 }, DD: { options: ["One", "Two"] }, MS: { options: ["x", "y", "z"] },
};
const GOOD = { N: "5", D: "3.5", DD: "One" };

const tx = (over = {}) => labTx({ _id: "tx-1", orderNumber: "R-1001", tokenNumber: 7, createdAt: new Date(2026, 10, 12, 8, 0, 0).toISOString(),
  opd: { id: "opd-laboratory", name: "Laboratory" }, patient_age: 40, patient_gender: "male",
  fee: { tests: [{ id: "alpha", name: "Test Alpha" }, { id: "beta", name: "Test Beta" }] }, ...over });

const setup = async ({ now = () => FIXED, withRecovery = false, recoveryNow } = {}) => {
  const t = await makeTempDb("results");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  // Optional recovery layer (recovery tests only): own clock, no jitter, no grace period, so a sweep acts at once.
  const handlers = {}; const auditBuilders = {};
  const recovery = withRecovery ? createRecoveryService({ store, audit, handlers, auditBuilders, now: recoveryNow || (() => new Date()), random: () => 0.5, graceMs: 0, logError: (...a) => { if (process.env.LM_DEBUG) console.error(...a); } }) : undefined;
  const orders = createOrderService({ store, recovery });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const fetchCatalogue = async () => catalogue;
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const attributes = createAttributeService({ store, audit, tests, templates, now });
  const label = createLabelConfigService({ store, audit });
  const catalogueSvc = createCatalogueService({ fetchCatalogue, tests });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig: label, recovery, now });
  const results = createResultService({ store, audit, orders, tests, templates, samples, attributes, recovery, now });

  await categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await reasons.create({ ...ctx, body: { code: "r1", name: "Fixture reason" } });
  await technicians.create({ ...ctx, body: { code: "T1", name: "Tech One" } });
  await templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  const mk = (code, hms, fc = FIELD_CONFIG) => tests.create({ ...ctx, body: { code, name: `Lab ${code}`, hmsTestId: hms, categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: fc, active: true } });
  await mk("TA", "alpha"); await mk("TB", "beta");
  await orders.syncFromTransaction(tx());

  /** Register one sample for the given lines and bring it to `status` (default received). */
  const sample = async (txId = "tx-1", lineNos = [1], to = "received") => {
    const s = await samples.register({ ...ctx, user: tech, txId, body: { sampleTypeCode: "SA", lineNos, performedByCode: "T1" } });
    if (to === "collected") return s;
    await samples.receive({ hospitalId: H, user: tech, sampleId: s.sampleId });
    if (to === "received") return s;
    await samples.start({ hospitalId: H, user: tech, sampleId: s.sampleId });
    return s;
  };
  const ref = (txId = "tx-1", lineNo = 1) => ({ hospitalId: H, user: tech, txId, lineNo });
  /** Save a draft and return its revision; with `submit` also submit it. */
  const draft = async (values = GOOD, txId = "tx-1", lineNo = 1) => (await results.saveDraft({ ...ref(txId, lineNo), values })).result;
  return { ...t, recovery, handlers, auditBuilders, store, audit, orders, tests, templates, attributes, sampleTypes, reasons, technicians, categories, samples, results, catalogue: catalogueSvc, mk, sample, ref, draft, ctx };
};

module.exports = { setup, tx, H, admin, tech, ctx, DEFINITION, FIELD_CONFIG, GOOD, FIXED };
