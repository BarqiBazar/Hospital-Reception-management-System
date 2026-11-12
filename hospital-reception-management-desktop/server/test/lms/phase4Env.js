/**
 * Shared fixture for the Phase 4 tests: a real temporary PouchDB with the whole LMS service stack, a fake
 * configuration (nothing medical), an order with received samples, and a helper to build more. Fixtures only.
 */
const { createLmsStore } = require("../../lms/database/lmsStore");
const { createAuditService } = require("../../lms/audit/auditService");
const { createOrderService } = require("../../lms/orders/orderService");
const { createNamedListService } = require("../../lms/config/namedList");
const { createCategoryService } = require("../../lms/config/categories");
const { createTemplateService } = require("../../lms/config/templates");
const { createTestService } = require("../../lms/config/tests");
const { createCatalogueService } = require("../../lms/config/catalogue");
const { createLabelConfigService } = require("../../lms/config/labelConfig");
const { createSampleService } = require("../../lms/samples/sampleService");
const { createResultService } = require("../../lms/results/resultService");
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

const setup = async ({ now = () => FIXED } = {}) => {
  const t = await makeTempDb("results");
  const store = createLmsStore({ db: t.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const fetchCatalogue = async () => catalogue;
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const label = createLabelConfigService({ store, audit });
  const catalogueSvc = createCatalogueService({ fetchCatalogue, tests });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, labelConfig: label, now });
  const results = createResultService({ store, audit, orders, tests, templates, samples, now });

  await categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await reasons.create({ ...ctx, body: { code: "r1", name: "Fixture reason" } });
  await templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  const mk = (code, hms, fc = FIELD_CONFIG) => tests.create({ ...ctx, body: { code, name: `Lab ${code}`, hmsTestId: hms, categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: fc, active: true } });
  await mk("TA", "alpha"); await mk("TB", "beta");
  await orders.syncFromTransaction(tx());

  /** Register one sample for the given lines and bring it to `status` (default received). */
  const sample = async (txId = "tx-1", lineNos = [1], to = "received") => {
    const s = await samples.register({ ...ctx, user: tech, txId, body: { sampleTypeCode: "SA", lineNos } });
    if (to === "collected") return s;
    await samples.receive({ hospitalId: H, user: tech, sampleId: s.sampleId });
    if (to === "received") return s;
    await samples.start({ hospitalId: H, user: tech, sampleId: s.sampleId });
    return s;
  };
  const ref = (txId = "tx-1", lineNo = 1) => ({ hospitalId: H, user: tech, txId, lineNo });
  /** Save a draft and return its revision; with `submit` also submit it. */
  const draft = async (values = GOOD, txId = "tx-1", lineNo = 1) => (await results.saveDraft({ ...ref(txId, lineNo), values })).result;
  return { ...t, store, audit, orders, tests, templates, sampleTypes, reasons, categories, samples, results, catalogue: catalogueSvc, mk, sample, ref, draft, ctx };
};

module.exports = { setup, tx, H, admin, tech, ctx, DEFINITION, FIELD_CONFIG, GOOD, FIXED };
