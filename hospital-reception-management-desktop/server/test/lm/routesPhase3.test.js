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
const { createCatalogueService } = require("../../lm/config/catalogue");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { createLmRouter } = require("../../lm/routes");
const { makeTempDb, labTx } = require("./helpers");

/**
 * HTTP level (Express 4, the real HMS version): every new Phase 3 route against every kind of account, plus the
 * whole configure -> order -> sample flow over HTTP. Fixtures are fake; nothing medical is preloaded.
 */
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  technician: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech", permissions: { laborders: { view: true, create: true, edit: true } } },
  technicianViewOnly: { _id: "t-2", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders: { view: true } } },
  technicianNoFlags: { _id: "t-3", adminId: "admin-1", staffRole: "lab_technician", permissions: {} },
  receptionist: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { labreports: { view: true, edit: true }, laborders: { view: true, create: true, edit: true } } },
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", permissions: { staff: { view: true }, laborders: { view: true, create: true, edit: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
};
const catalogueItems = [{ id: "alpha", name: "Test Alpha", price: 111 }, { id: "beta", name: "Test Beta", price: 222 }];

let server; let base; let tdb; let services;

before(async () => {
  tdb = await makeTempDb("routes3");
  const store = createLmStore({ db: tdb.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type", blockedReason: async (h, c) => ((await tests.countActiveUsingSampleType(h, c)) ? "in use" : null) });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
  const categories = createCategoryService({ store, audit, testsUsingCategory: (h, c) => tests.countActiveInCategory(h, c) });
  const templates = createTemplateService({ store, audit, activeTestsUsing: (h, c) => tests.countActiveUsingTemplate(h, c) });
  const fetchCatalogue = async () => catalogueItems;
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const catalogue = createCatalogueService({ fetchCatalogue, tests });
  const label = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig: label });
  services = { store, orders, samples };
  await technicians.create({ hospitalId: USERS.superadmin._id, user: USERS.superadmin, body: { code: "T1", name: "Tech One" } });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders, audit, backup: {}, fetchTransactions: async () => [], config: { categories, sampleTypes, reasons, technicians, templates, tests, label, catalogue }, samples }));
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
const SA = "superadmin"; const TECH = "technician";

// ------------------------------------------------------------------------------------------------------------------------
test("configuration and samples start EMPTY: nothing medical exists until the Super Admin enters it", async () => {
  for (const p of ["/config/categories", "/config/sample-types", "/config/rejection-reasons", "/config/templates", "/config/tests"]) {
    const r = await call("GET", p, SA);
    assert.equal(r.status, 200, p);
    assert.deepEqual(Object.values(r.json)[0], [], p);
  }
  assert.equal((await call("GET", "/samples", TECH)).json.samples.length, 0);
  assert.equal((await call("GET", "/config/label", SA)).json.label.isDefault, true);
  assert.equal((await call("GET", "/config/template-starters", SA)).json.starters.length, 5);
});

test("UNAUTHENTICATED: every Phase 3 route answers 401", async () => {
  for (const [m, p] of [["GET", "/config/categories"], ["POST", "/config/categories"], ["GET", "/config/tests"], ["PUT", "/config/label"], ["GET", "/config/catalogue"], ["GET", "/samples"], ["POST", "/orders/x/samples"], ["GET", "/orders/x/detail"], ["POST", "/samples/L-261112-0001/receive"], ["GET", "/samples/by-barcode/L-261112-0001"]]) {
    assert.equal((await call(m, p, null, {})).status, 401, `${m} ${p}`);
  }
});

test("SUPER ADMIN creates categories, subcategories, sample types, rejection reasons, templates and tests", async () => {
  let r = await call("POST", "/config/categories", SA, { code: "cat1", name: "Category 1" }); assert.equal(r.status, 201); assert.equal(r.json.item.code, "CAT1");
  r = await call("POST", "/config/categories", SA, { code: "sub1", name: "Subcategory 1", parentCode: "CAT1" }); assert.equal(r.status, 201); assert.equal(r.json.item.parentCode, "CAT1");
  assert.equal((await call("POST", "/config/categories", SA, { code: "CAT1", name: "dup" })).status, 409);
  const bad = await call("POST", "/config/categories", SA, { code: "!!", name: "x" }); assert.equal(bad.status, 400); assert.equal(bad.json.code, "LMS_VALIDATION"); assert.equal(bad.json.details.field, "code");
  assert.equal((await call("POST", "/config/sample-types", SA, { code: "sa", name: "Sample A" })).status, 201);
  assert.equal((await call("POST", "/config/sample-types", SA, { code: "sb", name: "Sample B" })).status, 201);
  assert.equal((await call("POST", "/config/rejection-reasons", SA, { code: "r1", name: "Fixture reason" })).status, 201);
  r = await call("POST", "/config/templates/from-starter", SA, { starter: "single_value", code: "tpl1", name: "Layout 1" }); assert.equal(r.status, 201); assert.equal(r.json.template.version, 1);
  r = await call("POST", "/config/tests", SA, { code: "ta", name: "Test Alpha", hmsTestId: "alpha", categoryCode: "SUB1", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL1",
    fieldConfig: { VALUE: { unit: "u", precision: 2, referenceRanges: [{ gender: "male", ageMinYears: 0, ageMaxYears: 18, low: 1, high: 2 }, { gender: "male", ageMinYears: 18, low: 3, high: 4 }] } } });
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.equal(r.json.test.active, false);
  r = await call("POST", "/config/tests/TA/active", SA, { active: true }); assert.equal(r.status, 200); assert.equal(r.json.test.active, true);
  r = await call("POST", "/config/tests", SA, { code: "tb", name: "Test Beta", hmsTestId: "beta", categoryCode: "CAT1", sampleRequirements: [{ sampleTypeCode: "SA" }, { sampleTypeCode: "SB" }] });
  assert.equal(r.status, 201); assert.equal(r.json.test.active, false, "a draft");
  assert.equal((await call("POST", "/config/tests", SA, { code: "tx", name: "dup mapping", hmsTestId: "alpha", categoryCode: "CAT1" })).status, 409);
  assert.equal((await call("POST", "/config/tests", SA, { code: "ty", name: "no catalogue item", hmsTestId: "nope", categoryCode: "CAT1" })).status, 400);
});

test("PERMISSION MATRIX: configuration READ routes (technician and Super Admin only)", async () => {
  for (const p of ["/config/categories", "/config/sample-types", "/config/rejection-reasons", "/config/templates", "/config/templates/TPL1", "/config/templates/TPL1/versions/1", "/config/tests", "/config/tests/TA", "/config/label", "/config/template-starters"]) {
    for (const u of Object.keys(USERS)) {
      const r = await call("GET", p, u);
      const allowed = ["superadmin", "technician", "technicianViewOnly"].includes(u);
      assert.equal(r.status, allowed ? 200 : 403, `GET ${p} as ${u} -> ${r.status}`);
    }
  }
});

test("PERMISSION MATRIX: configuration CHANGE routes are Super Admin only (a technician with every flag is still refused)", async () => {
  const attempts = [["POST", "/config/categories", { code: "zz1", name: "x" }], ["PUT", "/config/categories/CAT1", { name: "y" }], ["POST", "/config/categories/CAT1/active", { active: true }],
    ["POST", "/config/sample-types", { code: "zz2", name: "x" }], ["PUT", "/config/sample-types/SA", { name: "y" }], ["POST", "/config/sample-types/SA/active", { active: true }],
    ["POST", "/config/rejection-reasons", { code: "zz3", name: "x" }], ["PUT", "/config/rejection-reasons/R1", { name: "y" }], ["POST", "/config/rejection-reasons/R1/active", { active: true }],
    ["POST", "/config/templates", { code: "zz4", name: "x", definition: {} }], ["POST", "/config/templates/from-starter", { starter: "narrative", code: "zz5" }], ["PUT", "/config/templates/TPL1", { name: "y" }], ["POST", "/config/templates/TPL1/active", { active: true }],
    ["POST", "/config/tests", { code: "zz6", name: "x" }], ["PUT", "/config/tests/TA", { name: "y" }], ["POST", "/config/tests/TA/active", { active: true }],
    ["PUT", "/config/label", { widthMm: 50, heightMm: 30 }], ["GET", "/config/catalogue"]];
  for (const [m, p, b] of attempts) {
    for (const u of ["technician", "technicianViewOnly", "technicianNoFlags", "receptionist", "ms", "accountant"]) {
      const r = await call(m, p, u, b);
      assert.equal(r.status, 403, `${m} ${p} as ${u} must be forbidden, got ${r.status}`);
    }
  }
  assert.equal((await call("GET", "/config/catalogue", SA)).status, 200);
  assert.equal((await call("PUT", "/config/label", SA, { widthMm: 60, heightMm: 40 })).status, 200);
});

test("PRICES: read from Hospital Setup for the Super Admin only; no technician response ever contains a price", async () => {
  const cat = await call("GET", "/config/catalogue", SA);
  assert.deepEqual(cat.json.catalogue.map((c) => [c.id, c.price, c.status]), [["alpha", 111, "configured"], ["beta", 222, "configured_inactive"]]);
  catalogueItems[0].price = 555;
  assert.equal((await call("GET", "/config/catalogue", SA)).json.catalogue[0].price, 555, "a price changed in Hospital Setup shows immediately");
  catalogueItems[0].price = 111;
  for (const p of ["/config/tests", "/config/tests/TA", "/config/categories", "/config/templates", "/config/sample-types", "/config/label", "/samples", "/orders", "/orders/tx-1/detail"]) {
    const r = await call("GET", p, TECH);
    assert.ok(!/"(price|prices|fee|fees|amount|cost)"/i.test(JSON.stringify(r.json)), `${p} must not contain a price`);
  }
});

test("the technician sees active entries only; the Super Admin also sees inactive ones", async () => {
  const techTests = (await call("GET", "/config/tests", TECH)).json.tests.map((t) => t.code);
  const adminTests = (await call("GET", "/config/tests", SA)).json.tests.map((t) => t.code);
  assert.deepEqual(techTests, ["TA"]);
  assert.deepEqual(adminTests.sort(), ["TA", "TB"]);
  assert.equal((await call("GET", "/config/tests/TB", TECH)).status, 404, "a draft test is invisible to the technician");
  assert.equal((await call("GET", "/config/tests/TB", SA)).status, 200);
});

test("config validation errors name the field; bad codes and bodies are rejected without side effects", async () => {
  let r = await call("PUT", "/config/tests/TA", SA, { fieldConfig: { VALUE: { precision: 99 } } });
  assert.equal(r.status, 400); assert.match(r.json.details.field, /precision/);
  r = await call("PUT", "/config/tests/TA", SA, { expectedVersion: 99, name: "x" }); assert.equal(r.status, 409); assert.equal(r.json.code, "LMS_VERSION_CONFLICT");
  assert.equal((await call("GET", "/config/tests/..%2F..%2Fx", SA)).status, 400);
  assert.equal((await call("PUT", "/config/tests/NOPE", SA, { name: "x" })).status, 404);
  assert.equal((await call("GET", "/config/templates/TPL1/versions/abc", SA)).status, 400);
  assert.equal((await call("GET", "/config/templates/TPL1/versions/9", SA)).status, 404);
  assert.equal((await call("POST", "/config/categories", SA, [1, 2])).status, 400, "an array body is not an object");
  assert.equal((await call("GET", "/config/tests/TA", SA)).json.test.version, 1, "nothing changed");
});

test("template editor round trip: edit structure -> version 2, version 1 still readable", async () => {
  const tpl = (await call("GET", "/config/templates/TPL1", SA)).json.template;
  const def = JSON.parse(JSON.stringify(tpl.definition)); def.sections[0].fields.push({ code: "NOTE", label: "Note", type: "text", required: false });
  const r = await call("PUT", "/config/templates/TPL1", SA, { definition: def, expectedVersion: 1 });
  assert.equal(r.status, 200); assert.equal(r.json.template.version, 2);
  assert.equal((await call("GET", "/config/templates/TPL1/versions/1", TECH)).json.version.definition.sections[0].fields.length, 1);
  assert.equal((await call("GET", "/config/templates/TPL1/versions/2", TECH)).json.version.definition.sections[0].fields.length, 2);
  assert.equal((await call("GET", "/config/tests/TA", SA)).json.test.templateVersion, 1, "the test stays pinned to version 1");
});

// ---- samples over HTTP ---------------------------------------------------------------------------------------------------
test("SAMPLES: the technician registers one sample for two tests, receives it, and the label data is complete", async () => {
  await call("POST", "/config/tests/TB/active", SA, { active: true }).then(async (r) => {
    if (r.status !== 200) { // TB is a draft without template: complete it first
      const up = await call("PUT", "/config/tests/TB", SA, { templateCode: "TPL1", fieldConfig: { VALUE: { precision: 1 } }, sampleRequirements: [{ sampleTypeCode: "SA" }] });
      assert.equal(up.status, 200, JSON.stringify(up.json));
      assert.equal((await call("POST", "/config/tests/TB/active", SA, { active: true })).status, 200);
    }
  });
  await services.orders.syncFromTransaction(labTx({ _id: "tx-1", orderNumber: "R-1", createdAt: new Date(Date.now() - 3600000).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }, { id: "beta", name: "Test Beta" }] } }));
  const detail = await call("GET", "/orders/tx-1/detail", TECH);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.json.lines.map((l) => [l.name, l.configStatus, l.lineStatus]), [["Test Alpha", "configured", "awaiting_sample"], ["Test Beta", "configured", "awaiting_sample"]]);
  assert.equal(detail.json.canRegister, true);

  const reg = await call("POST", "/orders/tx-1/samples", TECH, { sampleTypeCode: "SA", lineNos: [1, 2], performedByCode: "T1" });
  assert.equal(reg.status, 201, JSON.stringify(reg.json));
  const id = reg.json.sample.sampleId;
  assert.match(id, /^L\d+$/);
  assert.equal(reg.json.sample.collectedBy.id, "t-1");

  assert.equal((await call("GET", `/samples/by-barcode/${id}`, TECH)).json.sample.sampleId, id);
  assert.equal((await call("GET", "/samples/by-barcode/R-1", TECH)).status, 400);
  assert.equal((await call("GET", "/samples/by-barcode/L-261112-9999", TECH)).status, 404);
  const label = (await call("GET", `/samples/${id}/label`, TECH)).json.label;
  assert.equal(label.barcodeValue, id); assert.deepEqual(label.tests.map((t) => t.code), ["TA", "TB"]); assert.equal(label.label.widthMm, 60);

  assert.equal((await call("POST", `/samples/${id}/start`, TECH)).status, 409, "cannot skip receipt");
  const rec = await call("POST", `/samples/${id}/receive`, TECH); assert.equal(rec.status, 200); assert.equal(rec.json.sample.status, "received");
  assert.equal((await call("POST", `/samples/${id}/receive`, TECH)).status, 409);
  assert.equal((await call("POST", `/samples/${id}/start`, TECH)).json.sample.status, "processing");
  const after = await call("GET", "/orders/tx-1/detail", TECH);
  assert.deepEqual(after.json.lines.map((l) => l.lineStatus), ["processing", "processing"]);
  assert.equal(after.json.order.status, "in_progress");
  assert.equal((await call("GET", "/orders?status=in_progress", TECH)).json.orders.length, 1);
});

test("SAMPLES: rejection with a reason, then a recollection that keeps the link", async () => {
  await services.orders.syncFromTransaction(labTx({ _id: "tx-2", orderNumber: "R-2", createdAt: new Date(Date.now() - 3600000).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  const first = (await call("POST", "/orders/tx-2/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).json.sample.sampleId;
  assert.equal((await call("POST", `/samples/${first}/reject`, TECH, {})).status, 400);
  assert.equal((await call("POST", `/samples/${first}/reject`, TECH, { reasonCode: "NOPE" })).status, 400);
  const rej = await call("POST", `/samples/${first}/reject`, TECH, { reasonCode: "r1", note: "fixture" });
  assert.equal(rej.status, 200); assert.equal(rej.json.sample.status, "rejected");
  assert.equal((await call("GET", "/orders/tx-2/detail", TECH)).json.lines[0].needsRecollection, true);
  const second = await call("POST", "/orders/tx-2/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: first, performedByCode: "T1" });
  assert.equal(second.status, 201); assert.equal(second.json.sample.replacesSampleId, first);
  assert.equal((await call("POST", "/orders/tx-2/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: first, performedByCode: "T1" })).status, 409);
});

test("SAMPLES: refusals - walk-in, cancelled, unconfigured, wrong type, other order ids", async () => {
  await services.orders.syncFromTransaction(labTx({ _id: "tx-w", orderNumber: "R-W", patient_id: "walk-in", patient_ref: "", patient_name: "Walk-in", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  let r = await call("POST", "/orders/tx-w/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" }); assert.equal(r.status, 409); assert.equal(r.json.code, "LMS_WALKIN_NOT_ALLOWED");
  await services.orders.syncFromTransaction(labTx({ _id: "tx-c", orderNumber: "R-C", status: "void", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  r = await call("POST", "/orders/tx-c/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" }); assert.equal(r.json.code, "LMS_ORDER_CANCELLED");
  await services.orders.syncFromTransaction(labTx({ _id: "tx-u", orderNumber: "R-U", fee: { tests: [{ id: "mystery", name: "Mystery" }] } }));
  r = await call("POST", "/orders/tx-u/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" }); assert.equal(r.json.code, "LMS_TEST_NOT_CONFIGURED");
  await services.orders.syncFromTransaction(labTx({ _id: "tx-t", orderNumber: "R-T", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  r = await call("POST", "/orders/tx-t/samples", TECH, { sampleTypeCode: "SB", lineNos: [1], performedByCode: "T1" }); assert.equal(r.json.code, "LMS_SAMPLE_TYPE_MISMATCH");
  assert.equal((await call("POST", "/orders/nope/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).status, 404);
  assert.equal((await call("POST", "/orders/..%2Fx/samples", TECH, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).status, 400);
});

test("PERMISSION MATRIX: sample routes - view / create / edit are separate flags; other roles are refused", async () => {
  const idForMatrix = (await call("GET", "/samples?status=processing", TECH)).json.samples[0].sampleId;
  const rows = [
    ["GET", "/samples", null, ["technician", "technicianViewOnly"]],
    ["GET", "/orders/tx-1/detail", null, ["technician", "technicianViewOnly"]],
    ["GET", `/samples/${idForMatrix}`, null, ["technician", "technicianViewOnly"]],
    ["GET", `/samples/${idForMatrix}/label`, null, ["technician", "technicianViewOnly"]],
    ["GET", `/samples/by-barcode/${idForMatrix}`, null, ["technician", "technicianViewOnly"]],
  ];
  for (const [m, p, b, allow] of rows) for (const u of Object.keys(USERS)) {
    const r = await call(m, p, u, b);
    assert.equal(r.status, allow.includes(u) ? 200 : 403, `${m} ${p} as ${u} -> ${r.status}`);
  }
  // create flag: technicianViewOnly (no create flag) is refused; ms/receptionist/accountant too, even if their accounts carry laborders flags
  for (const u of ["technicianViewOnly", "technicianNoFlags", "receptionist", "ms", "accountant"]) {
    assert.equal((await call("POST", "/orders/tx-1/samples", u, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).status, 403, `register as ${u}`);
  }
  // edit flag
  for (const a of ["receive", "start", "complete"]) for (const u of ["technicianViewOnly", "technicianNoFlags", "receptionist", "ms", "accountant"]) {
    assert.equal((await call("POST", `/samples/${idForMatrix}/${a}`, u)).status, 403, `${a} as ${u}`);
  }
  for (const u of ["technicianViewOnly", "technicianNoFlags", "receptionist", "ms", "accountant"]) {
    assert.equal((await call("POST", `/samples/${idForMatrix}/reject`, u, { reasonCode: "R1" })).status, 403, `reject as ${u}`);
  }
  // the Super Admin does NOT work samples (technician work); the technician with the edit flag does
  for (const a of ["receive", "start", "complete"]) assert.equal((await call("POST", `/samples/${idForMatrix}/${a}`, SA)).status, 403, `the Super Admin cannot ${a}`);
  assert.equal((await call("POST", "/orders/tx-1/samples", SA, { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).status, 403, "nor register a sample");
  assert.equal((await call("POST", `/samples/${idForMatrix}/complete`, TECH)).status, 200);
});

test("a technician granted only 'create' can register but not receive; 'edit' alone cannot register", async () => {
  USERS.createOnly = { _id: "t-4", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders: { view: true, create: true } } };
  USERS.editOnly = { _id: "t-5", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders: { view: true, edit: true } } };
  await services.orders.syncFromTransaction(labTx({ _id: "tx-f", orderNumber: "R-F", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  assert.equal((await call("POST", "/orders/tx-f/samples", "editOnly", { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" })).status, 403);
  const reg = await call("POST", "/orders/tx-f/samples", "createOnly", { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" });
  assert.equal(reg.status, 201);
  assert.equal((await call("POST", `/samples/${reg.json.sample.sampleId}/receive`, "createOnly")).status, 403);
  assert.equal((await call("POST", `/samples/${reg.json.sample.sampleId}/receive`, "editOnly")).status, 200);
});

test("the order detail and sample routes are scoped to the caller's hospital", async () => {
  USERS.otherAdmin = { role: "admin", _id: "admin-2", name: "Other" };
  USERS.otherTech = { _id: "t-9", adminId: "admin-2", staffRole: "lab_technician", name: "Other Tech", permissions: { laborders: { view: true, create: true, edit: true }, labreports: { view: true } } };
  assert.equal((await call("GET", "/orders/tx-1/detail", "otherTech")).status, 404);
  assert.equal((await call("GET", "/samples", "otherTech")).json.samples.length, 0);
  assert.equal((await call("GET", "/orders/tx-1/detail", "otherAdmin")).status, 403, "an administrator never reaches the order screens, in any hospital");
  assert.deepEqual((await call("GET", "/config/tests", "otherAdmin")).json.tests, []);
  assert.equal((await call("GET", "/config/catalogue", "otherAdmin")).status, 200);
});

test("deactivation is blocked while in use, and reactivation works (over HTTP)", async () => {
  let r = await call("POST", "/config/sample-types/SA/active", SA, { active: false }); assert.equal(r.status, 409); assert.equal(r.json.code, "LMS_IN_USE");
  r = await call("POST", "/config/templates/TPL1/active", SA, { active: false }); assert.equal(r.status, 409);
  r = await call("POST", "/config/categories/SUB1/active", SA, { active: false }); assert.equal(r.status, 409);
  assert.equal((await call("POST", "/config/tests/TB/active", SA, { active: false })).status, 200);
  assert.equal((await call("POST", "/config/tests/TB/active", SA, { active: true })).status, 200);
  assert.equal((await call("POST", "/config/sample-types/SB/active", SA, { active: false })).status, 200, "unused sample types can be deactivated");
  assert.equal((await call("POST", "/config/sample-types/SB/active", SA, { active: "no" })).status, 400);
});

test("every configuration and sample change is in the audit trail with the session identity", async () => {
  const audit = (await call("GET", "/audit?limit=500", SA)).json.entries;
  const actions = new Set(audit.map((e) => e.action));
  for (const a of ["category.create", "stype.create", "reason.create", "template.create", "template.update", "test.create", "test.update", "label.update", "sample.register", "sample.receive", "sample.reject"]) assert.ok(actions.has(a), `audit has ${a}`);
  assert.ok(audit.filter((e) => e.action === "sample.register").every((e) => e.actor.role === "lab_technician" || e.actor.role === "superadmin"));
  assert.ok(audit.filter((e) => e.action === "category.create").every((e) => e.actor.id === "admin-1" && e.actor.role === "superadmin"));
});
