const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService, fieldsOf } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { createLmRouter } = require("../../lm/routes");
const { withItemIds } = require("../../utils/patientBilling");
const { seedStarterCatalogue } = require("../../lm/seed/seedService");
const starter = require("../../lm/seed/starter");
const { makeTempDb } = require("./helpers");

/**
 * What the Laboratory Configuration screens do, over real HTTP routes, on the seeded starter catalogue:
 * list, open a test's template, add / edit / deactivate a test, edit a template (new version), technician view.
 */
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  technician: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech", permissions: { laborders: { view: true, create: true, edit: true } } },
};
let server; let base; let tdb; let doc; let reseed;

const call = async (who, method, path, body) => {
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", "x-test-user": who }, body: body ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch (e) { /* none */ }
  return { status: res.status, json };
};

before(async () => {
  tdb = await makeTempDb("starter-http");
  const store = createLmStore({ db: tdb.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type", extraText: [{ key: "container", max: 200 }, { key: "collectionInstructions", max: 600 }], blockedReason: async (h, c) => ((await tests.countActiveUsingSampleType(h, c)) ? "in use" : null) });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit, testsUsingCategory: (h, c) => tests.countActiveInCategory(h, c) });
  const templates = createTemplateService({ store, audit, activeTestsUsing: (h, c) => tests.countActiveUsingTemplate(h, c) });
  doc = { _id: "s1", labTests: [{ name: "Manual Existing Test", price: 4321 }] };
  const fetchCatalogue = async () => {
    const demo = (doc.labTestsDemo && doc.labTestsDemo.prices) || {};
    return withItemIds(doc.labTests).map((x) => ({ id: x.id, name: x.name, price: Number(x.price) || 0, demoPrice: demo[x.id] !== undefined && Number(demo[x.id]) === Number(x.price) }));
  };
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const updatePrice = async (h, id, value) => {
    const list = withItemIds(doc.labTests); const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw new (require("../../lm/common/errors").LmError)("LMS_NOT_FOUND", "That test is not in Hospital Setup.", 404);
    const before = Number(list[i].price) || 0; list[i] = { ...list[i], price: value }; doc.labTests = list;
    return { name: list[i].name, before, after: value };
  };
  const addItem = async (h, name, price) => {
    const list = withItemIds(doc.labTests);
    const { LmError } = require("../../lm/common/errors");
    if (list.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new LmError("LMS_DUPLICATE", "A test with this name already exists in Hospital Setup.", 409);
    const id = require("../../utils/patientBilling").slugId(name);
    doc.labTests = [...list, { id, name, price }];
    return { id, name, price };
  };
  const catalogue = createCatalogueService({ fetchCatalogue, tests, updatePrice, addItem, audit });
  const label = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, labelConfig: label });
  const config = { categories, sampleTypes, reasons, templates, tests, label, catalogue };
  reseed = () => seedStarterCatalogue({ hospitalId: "admin-1", config, settings: { read: async () => doc, save: async (d) => { Object.assign(doc, d); } } });
  await reseed();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders, audit, backup: {}, fetchTransactions: async () => [], config, samples }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await tdb.cleanup(); });

test("Super Admin sees every category, test, template, sample type and rejection reason the seed defines", async () => {
  const get = async (p) => (await call("superadmin", "GET", p)).json;
  assert.equal((await get("/config/tests")).tests.length, starter.TESTS.length);
  assert.equal((await get("/config/categories")).categories.length, starter.CATEGORIES.length);
  assert.equal((await get("/config/templates")).templates.length, Object.keys(starter.TEMPLATES).length);
  assert.equal((await get("/config/sample-types")).sampleTypes.length, 12);
  assert.equal((await get("/config/rejection-reasons")).rejectionReasons.length, 11);
  const cat = (await get("/config/catalogue")).catalogue;
  assert.equal(cat.filter((c) => c.status === "configured").length, starter.TESTS.length);
  assert.equal(cat.find((c) => c.name === "Manual Existing Test").status, "needs_configuration");
  assert.equal(cat.find((c) => c.name === "Manual Existing Test").demoPrice, false);
});

test("every test opens its own, correct result template (pinned version) over HTTP", async () => {
  const list = (await call("superadmin", "GET", "/config/tests")).json.tests;
  const expected = new Map(starter.TESTS.map((t) => [t.code, t.template]));
  for (const t of list) {
    assert.equal(t.templateCode, expected.get(t.code), `${t.code} template`);
    const v = await call("superadmin", "GET", `/config/templates/${t.templateCode}/versions/${t.templateVersion}`);
    assert.equal(v.status, 200, `${t.code} template version opens`);
    const codes = new Set(fieldsOf(v.json.version.definition).map((f) => f.code));
    for (const k of Object.keys(t.fieldConfig)) assert.ok(codes.has(k), `${t.code}: settings for unknown field ${k}`);
  }
});

test("manual add, edit and deactivate of a test; template edit makes a new version; technician is read-only", async () => {
  const sa = (m, p, b) => call("superadmin", m, p, b);
  // add a manual test for the manually created Hospital Setup item
  const item = (await sa("GET", "/config/catalogue")).json.catalogue.find((c) => c.name === "Manual Existing Test");
  const created = await sa("POST", "/config/tests", { code: "MANUAL1", hmsTestId: item.id, name: "Manual Existing Test", categoryCode: "BIO-GLU", sampleRequirements: [{ sampleTypeCode: "SERUM" }], templateCode: "TPL-QUANT", fieldConfig: { VALUE: { unit: "mg/dL", precision: 1 } }, container: "Red top", turnaroundHours: 5, active: true });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  // edit
  const edited = await sa("PUT", "/config/tests/MANUAL1", { name: "Manual Test Renamed", turnaroundHours: 8, expectedVersion: 1 });
  assert.equal(edited.status, 200); assert.equal(edited.json.test.version, 2); assert.equal(edited.json.test.turnaroundHours, 8);
  // clearing an optional detail removes it
  const cleared = await sa("PUT", "/config/tests/MANUAL1", { container: "" });
  assert.equal(cleared.json.test.container, undefined);
  // edit a seeded test and change its price-independent details
  assert.equal((await sa("PUT", "/config/tests/CBC", { turnaroundHours: 6 })).status, 200);
  // deactivate / reactivate; technician sees active only
  assert.equal((await sa("POST", "/config/tests/MANUAL1/active", { active: false })).json.test.active, false);
  const techList = (await call("technician", "GET", "/config/tests")).json.tests;
  assert.ok(!techList.some((t) => t.code === "MANUAL1") && techList.some((t) => t.code === "CBC"));
  assert.equal((await call("technician", "GET", "/config/tests/MANUAL1")).status, 404);
  assert.equal((await sa("POST", "/config/tests/MANUAL1/active", { active: true })).json.test.active, true);
  assert.equal((await call("technician", "PUT", "/config/tests/CBC", { turnaroundHours: 1 })).status, 403);
  assert.equal((await call("technician", "POST", "/config/tests", {})).status, 403);
  // categories / sample types / reasons: add + edit + deactivate
  assert.equal((await sa("POST", "/config/categories", { code: "NEWCAT", name: "New Category" })).status, 201);
  assert.equal((await sa("PUT", "/config/categories/NEWCAT", { name: "Renamed" })).json.item.name, "Renamed");
  assert.equal((await sa("POST", "/config/categories/NEWCAT/active", { active: false })).json.item.active, false);
  assert.equal((await sa("POST", "/config/sample-types", { code: "NEWST", name: "New Type", container: "Jar", collectionInstructions: "Fill" })).json.item.container, "Jar");
  assert.equal((await sa("POST", "/config/rejection-reasons", { code: "NEWR", name: "New Reason" })).status, 201);
  // template: add a field -> version 2; version 1 still readable; the test keeps v1 until moved
  const tpl = (await sa("GET", "/config/templates/TPL-RETIC")).json.template;
  const def = JSON.parse(JSON.stringify(tpl.definition)); def.sections[0].fields.push({ code: "NOTE2", label: "Second note", type: "text", required: false });
  const upd = await sa("PUT", "/config/templates/TPL-RETIC", { definition: def, expectedVersion: tpl.version });
  assert.equal(upd.json.template.version, tpl.version + 1);
  assert.equal((await sa("GET", `/config/templates/TPL-RETIC/versions/${tpl.version}`)).status, 200);
  assert.equal((await sa("GET", "/config/tests/RETIC")).json.test.templateVersion, tpl.version);
  // a template field removal also versions; a stale expectedVersion is refused
  def.sections[0].fields.pop();
  assert.equal((await sa("PUT", "/config/templates/TPL-RETIC", { definition: def, expectedVersion: tpl.version })).status, 409);
  assert.equal((await sa("PUT", "/config/templates/TPL-RETIC", { definition: def, expectedVersion: tpl.version + 1 })).json.template.version, tpl.version + 2);
  // seeded template can be deactivated only when no active test uses it
  assert.equal((await sa("POST", "/config/templates/TPL-CBC/active", { active: false })).status, 409);
});

test("re-seeding after manual edits keeps every manual change", async () => {
  const r = await reseed();
  assert.equal(r.tests.created, 0); assert.equal(r.templates.created, 0); assert.equal(r.catalogueItemsAdded, 0);
  const all = (await call("superadmin", "GET", "/config/tests")).json.tests;
  assert.equal(all.length, starter.TESTS.length + 1, "141 seeded + 1 manual, no duplicates");
  assert.equal(all.find((t) => t.code === "CBC").turnaroundHours, 6);
  assert.equal(all.find((t) => t.code === "MANUAL1").name, "Manual Test Renamed");
  assert.equal(doc.labTests.filter((x) => x.name === "Manual Existing Test").length, 1);
  assert.equal(doc.labTests.find((x) => x.name === "Manual Existing Test").price, 4321, "manual price untouched");
  const tpl = (await call("superadmin", "GET", "/config/templates/TPL-RETIC")).json.template;
  assert.ok(tpl.version >= 3);
});

test("Super Admin edits a test price from Laboratory Configuration; demo flag clears; technician and bad input are refused", async () => {
  const cbcId = (await call("superadmin", "GET", "/config/tests")).json.tests.find((t) => t.code === "ESR").hmsTestId;
  const row = async () => (await call("superadmin", "GET", "/config/catalogue")).json.catalogue.find((c) => c.id === cbcId);
  const before = await row();
  assert.equal(before.demoPrice, true);
  const ok = await call("superadmin", "PUT", `/config/catalogue/${encodeURIComponent(cbcId)}/price`, { price: 275.5 });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const after = await row();
  assert.equal(after.price, 275.5); assert.equal(after.demoPrice, false);
  assert.equal((await call("technician", "PUT", `/config/catalogue/${cbcId}/price`, { price: 1 })).status, 403);
  for (const bad of [-1, "abc", null, 1e12]) assert.equal((await call("superadmin", "PUT", `/config/catalogue/${cbcId}/price`, { price: bad })).status, 400, String(bad));
  assert.equal((await call("superadmin", "PUT", "/config/catalogue/no-such-item/price", { price: 5 })).status, 404);
  assert.equal((await row()).price, 275.5);
  const audit = (await call("superadmin", "GET", "/audit?limit=50")).json;
  assert.ok(JSON.stringify(audit).includes("catalogue.price"));
  // the laboratory database itself still holds no price
});

test("pricing in the Tests screen: add a new billable test with its price, zero needs explicit confirmation, validation, duplicates, permissions, audit", async () => {
  const before = doc.labTests.length;
  assert.equal((await call("technician", "POST", "/config/catalogue", { name: "Vitamin D", price: 3000 })).status, 403, "technicians cannot add tests or prices");
  const ok = await call("superadmin", "POST", "/config/catalogue", { name: "  Vitamin   D Total ", price: "3000.456" });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(ok.json.item.name, "Vitamin D Total"); assert.equal(ok.json.item.price, 3000.46, "two decimals");
  assert.equal(doc.labTests.length, before + 1);
  const row = (await call("superadmin", "GET", "/config/catalogue")).json.catalogue.find((c) => c.id === ok.json.item.id);
  assert.equal(row.price, 3000.46); assert.equal(row.status, "needs_configuration", "new price appears in the catalogue until the lab side is configured");
  for (const bad of [{ name: "X", price: 5 }, { name: "Valid Name", price: -1 }, { name: "Valid Name", price: "abc" }, { name: "Valid Name" }, { name: "Valid Name", price: 1e12 }]) assert.equal((await call("superadmin", "POST", "/config/catalogue", bad)).status, 400, JSON.stringify(bad));
  assert.equal((await call("superadmin", "POST", "/config/catalogue", { name: "vitamin d total", price: 5 })).status, 409, "duplicate name refused (case-insensitive)");
  // zero price: refused unless confirmed explicitly (new test and price edit)
  const z = await call("superadmin", "POST", "/config/catalogue", { name: "Free Screening", price: 0 });
  assert.equal(z.status, 400); assert.equal(z.json.code, "LMS_ZERO_PRICE");
  assert.equal((await call("superadmin", "POST", "/config/catalogue", { name: "Free Screening", price: 0, confirmZero: true })).status, 201);
  const id = ok.json.item.id;
  const z2 = await call("superadmin", "PUT", `/config/catalogue/${id}/price`, { price: 0 });
  assert.equal(z2.json.code, "LMS_ZERO_PRICE"); assert.equal(doc.labTests.find((x) => x.id === id).price, 3000.46, "unchanged");
  assert.equal((await call("superadmin", "PUT", `/config/catalogue/${id}/price`, { price: 0, confirmZero: true })).status, 200);
  assert.ok(JSON.stringify((await call("superadmin", "GET", "/audit?limit=100")).json).includes("catalogue.add"));
});
