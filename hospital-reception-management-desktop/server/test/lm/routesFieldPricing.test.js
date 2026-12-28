"use strict";
/**
 * HTTP level: field pricing. The Super Admin prices a test's template fields with the SAME save as the rest of the test; the
 * technician (and everyone else) never receives a price; the separate attribute endpoints no longer exist. Fixtures are fake.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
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
const { createLmRouter } = require("../../lm/routes");
const { makeTempDb } = require("./helpers");

const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  technician: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech", permissions: { laborders: { view: true, create: true, edit: true } } },
  receptionist: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { labreports: { view: true, edit: true }, laborders: { view: true, create: true, edit: true } } },
};
const SA = "superadmin"; const TECH = "technician";
let server; let base; let tdb;

before(async () => {
  tdb = await makeTempDb("routes-fieldprice");
  const store = createLmStore({ db: tdb.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const fetchCatalogue = async () => [{ id: "alpha", name: "Test Alpha", price: 111 }];
  const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const attributes = createAttributeService({ store, audit, tests, templates });
  const catalogue = createCatalogueService({ fetchCatalogue, tests });
  const label = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, labelConfig: label });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders, audit, backup: {}, fetchTransactions: async () => [], config: { categories, sampleTypes, reasons, templates, tests, attributes, label, catalogue }, samples }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await tdb.cleanup(); });

const call = async (method, path, user, body) => {
  const hasBody = method !== "GET" && method !== "HEAD" && body !== undefined && body !== null;
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: hasBody ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json };
};

test("the Super Admin prices fields with the normal test save; only the Super Admin ever sees a price", async () => {
  assert.equal((await call("POST", "/config/categories", SA, { code: "cat1", name: "Category" })).status, 201);
  assert.equal((await call("POST", "/config/sample-types", SA, { code: "sa", name: "Sample A" })).status, 201);
  let r = await call("POST", "/config/templates/from-starter", SA, { starter: "single_value", code: "tpl1", name: "Layout 1" }); assert.equal(r.status, 201);
  r = await call("POST", "/config/tests", SA, { code: "ta", name: "Test Alpha", hmsTestId: "alpha", categoryCode: "CAT1", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL1", fieldConfig: { VALUE: { unit: "u", precision: 2 } }, active: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  // one save: the test content and the price of a field and the minimum percentage
  r = await call("PUT", "/config/tests/TA", SA, { fieldPrices: { VALUE: 125.5 }, minPricePercent: 40 });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.deepEqual(r.json.test.fieldPrices, { VALUE: 125.5 }); assert.equal(r.json.test.minPricePercent, 40); assert.equal(r.json.test.version, 1);
  assert.equal((await call("PUT", "/config/tests/TA", SA, { fieldPrices: { NOPE: 5 } })).status, 400);
  assert.equal((await call("PUT", "/config/tests/TA", SA, { fieldPrices: { VALUE: -5 } })).status, 400);
  // the Super Admin sees them; the technician's copy of the test carries neither
  assert.deepEqual((await call("GET", "/config/tests/TA", SA)).json.test.fieldPrices, { VALUE: 125.5 });
  for (const path of ["/config/tests/TA", "/config/tests"]) {
    const j = (await call("GET", path, TECH)).json;
    const t = j.test || j.tests.find((x) => x.code === "TA");
    assert.equal(t.fieldPrices, undefined, `${path}: no field prices for the technician`);
    assert.equal(t.minPricePercent, undefined, `${path}: no minimum percentage for the technician`);
    assert.equal(JSON.stringify(j).includes("125.5"), false, `${path}: the price does not appear anywhere in the technician's payload`);
  }
  // the technician and the receptionist cannot change a price, and cannot read the pricing summary
  assert.equal((await call("PUT", "/config/tests/TA", TECH, { fieldPrices: { VALUE: 1 } })).status, 403);
  assert.equal((await call("PUT", "/config/tests/TA", "receptionist", { fieldPrices: { VALUE: 1 } })).status, 403);
  assert.equal((await call("GET", "/config/tests/TA/pricing", TECH)).status, 403);
  const p = (await call("GET", "/config/tests/TA/pricing", SA)).json.pricing;
  assert.deepEqual([p.fullPrice, p.minPricePercent, p.minPrice, p.activeAttributes, p.billedByAttribute], [125.5, 40, 50.2, 1, true]);
  assert.equal((await call("GET", "/config/tests/TA", SA)).json.test.fieldPrices.VALUE, 125.5, "nothing changed by the refused attempts");
});

test("'Price all tests by field': Super Admin only; a dry run reports; a test that already has field prices is skipped", async () => {
  assert.equal((await call("POST", "/config/tests/price-by-field", TECH, { dryRun: true })).status, 403);
  assert.equal((await call("POST", "/config/tests/price-by-field", "receptionist", { dryRun: true })).status, 403);
  assert.equal((await call("POST", "/config/tests/price-by-field", null, { dryRun: true })).status, 401);
  const r = await call("POST", "/config/tests/price-by-field", SA, { dryRun: true });
  assert.equal(r.status, 200); assert.equal(r.json.dryRun, true);
  assert.deepEqual(r.json.skipped, [{ code: "TA", reason: "already priced by field" }]);     // TA was priced in the first test
  assert.deepEqual(r.json.priced, []);
});

test("there is no separate attribute record any more: the old attribute endpoints are gone", async () => {
  for (const [m, p, b] of [["GET", "/config/attributes"], ["POST", "/config/tests/TA/attributes", { code: "x", name: "x", price: 1, fieldCodes: ["VALUE"] }], ["PUT", "/config/tests/TA/attributes/X", { price: 2 }], ["DELETE", "/config/tests/TA/attributes/X"], ["PUT", "/config/tests/TA/attributes-order", { codes: [] }]]) {
    assert.equal((await call(m, p, SA, b)).status, 404, `${m} ${p}`);
  }
});
