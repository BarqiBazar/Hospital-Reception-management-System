"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmRouter } = require("../../lm/routes");
const { setup, tx, ctx, H } = require("./phase5Env");

/** The Administrator's Laboratory Reports API over HTTP, against every kind of account. */
const lab = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "lab_technician", name: id, permissions: perms });
const rec = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "receptionist", name: id, permissions: perms });
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  tech: lab("t-1", { laborders: { view: true, create: true, edit: true } }),
  recep: rec("r-1", { labreports: { view: true, edit: true } }),
  recepNoLab: rec("r-4", { feecollection: { view: true, create: true } }),
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", name: "MS", permissions: { laborders: { view: true, edit: true }, labreports: { view: true, edit: true }, staff: { view: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  otherHospital: { role: "admin", _id: "admin-2", name: "Other" },
};
const ALL = Object.keys(USERS);
let s; let server; let base;

before(async () => {
  s = await setup();
  // tx-2: Test Alpha ordered for ONE attribute (WBC -> field D); Test Beta as a whole test. Alpha has a second attribute that is NOT ordered.
  await s.attributes.create({ ...ctx, testCode: "TA", body: { code: "WBC", name: "WBC count", price: 50, fieldCodes: ["D"] } });
  await s.attributes.create({ ...ctx, testCode: "TA", body: { code: "HB", name: "Hemoglobin", price: 100, fieldCodes: ["N"] } });
  await s.orders.syncFromTransaction(tx({ _id: "tx-2", orderNumber: "R-2002", tokenNumber: 11, patient_name: "Ayesha Khan", patient_ref: "P-0042", fee: { tests: [
    { id: "alpha", name: "Test Alpha", price: 50, attributes: [{ id: "TA:WBC", code: "WBC", name: "WBC count", price: 50 }] },
    { id: "beta", name: "Test Beta", price: 2 }] } }));
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, notify: () => {}, config: { reportSettings: s.settings, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });

const call = async (method, path, user, body, raw = false) => {
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: method !== "GET" && body !== undefined ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};

test("UNAUTHENTICATED: the three administrator report routes answer 401", async () => {
  for (const p of ["/reports/admin/search", "/reports/admin/tx-2/1", "/reports/admin/tx-2/1/file"]) assert.equal((await call("GET", p, null)).status, 401, p);
});

test("MATRIX: only the Super Admin may use the administrator report routes (technician, receptionist, Medical Superintendent, accountant are refused)", async () => {
  for (const p of ["/reports/admin/search", "/reports/admin/tx-2/1", "/reports/admin/tx-2/1/file"]) {
    for (const u of ALL) {
      const r = await call("GET", p, u);
      if (u === "superadmin" || u === "otherHospital") assert.notEqual(r.status, 403, `${p} as ${u}`);
      else assert.equal(r.status, 403, `${p} as ${u} -> ${r.status}`);
    }
  }
});

test("another hospital's administrator sees nothing of this hospital's reports", async () => {
  assert.deepEqual((await call("GET", "/reports/admin/search", "otherHospital")).json.rows, []);
  assert.equal((await call("GET", "/reports/admin/tx-2/1", "otherHospital")).status, 404);
  assert.equal((await call("GET", "/reports/admin/tx-2/1/file", "otherHospital")).status, 404);
});

test("search: every test line with its ordered attributes (names only), status and the patient; filters by name, patient id, token, test and status", async () => {
  const all = (await call("GET", "/reports/admin/search", "superadmin")).json.rows.filter((r) => r.orderNumber === "R-2002");
  assert.equal(all.length, 2);
  const alpha = all.find((r) => r.testName === "Test Alpha"); const beta = all.find((r) => r.testName === "Test Beta");
  assert.deepEqual(alpha.attributes, [{ code: "WBC", name: "WBC count" }]);
  assert.equal(JSON.stringify(alpha).includes("price"), false, "no price reaches the report list");
  assert.equal(beta.attributes, null);
  assert.equal(alpha.status, "pending");
  const q = async (qs) => (await call("GET", `/reports/admin/search?${qs}`, "superadmin")).json.rows.filter((r) => r.orderNumber === "R-2002");
  assert.equal((await q("patientName=ayesha")).length, 2);
  assert.equal((await q("patientName=nobody")).length, 0);
  assert.equal((await q("patientRef=P-0042")).length, 2);
  assert.equal((await q("token=11")).length, 2);
  assert.equal((await q("token=12")).length, 0);
  assert.equal((await q("test=alpha")).length, 1);
  assert.equal((await q("status=pending")).length, 2);
  assert.equal((await q("status=approved")).length, 0);
  assert.equal((await q("from=2999-01-01")).length, 0);
  assert.equal((await call("GET", "/reports/admin/search?status=bogus", "superadmin")).status, 400);
});

test("detail: only the ORDERED attribute's result field, with its unit, reference range and flag; nothing unordered; no price", async () => {
  await s.sample("tx-2", [1, 2], "received");
  const d = await s.draft({ D: "3.5" }, "tx-2", 1);
  await s.results.submit({ ...s.ref("tx-2", 1), expectedRev: d.rev });
  const r = await call("GET", "/reports/admin/tx-2/1", "superadmin");
  assert.equal(r.status, 200);
  assert.equal(r.json.order.patient.name, "Ayesha Khan"); assert.equal(r.json.order.token, 11); assert.equal(r.json.order.orderNumber, "R-2002");
  assert.deepEqual(r.json.line.attributes, [{ code: "WBC", name: "WBC count" }]);
  const rows = r.json.result.rows.filter((x) => x.label);
  assert.deepEqual(rows.map((x) => x.label), ["Dec"]);                       // N, DD (the HB attribute's and unrelated fields) are absent
  assert.equal(rows[0].value, "3.5"); assert.equal(rows[0].unit, "u"); assert.ok(rows[0].range, "the configured reference range is shown");
  assert.equal(r.json.status.key, "pending_approval");
  assert.equal(JSON.stringify(r.json).includes("price"), false);
  assert.equal((await call("GET", "/reports/admin/tx-2/2", "superadmin")).json.result, null, "a line without a result has no result block");
  assert.equal((await call("GET", "/reports/admin/tx-2/9", "superadmin")).status, 404);
});

test("file: preliminary copy before release; the stored report after publication; the Administrator never marks it 'viewed' for reception", async () => {
  const pre = await call("GET", "/reports/admin/tx-2/1/file", "superadmin", undefined, true);
  assert.equal(pre.status, 200); assert.equal(pre.headers.get("content-type"), "application/pdf"); assert.ok(pre.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.match(pre.headers.get("content-disposition"), /^inline;/);
  assert.match((await call("GET", "/reports/admin/tx-2/1/file?download=1", "superadmin", undefined, true)).headers.get("content-disposition"), /^attachment;/);

  assert.equal((await call("POST", "/orders/tx-2/lines/1/report/approve", "tech", { expectedVersion: 1, note: "done" })).status, 200);
  assert.equal((await call("POST", "/orders/tx-2/lines/1/report/generate", "tech", {})).status, 200);
  assert.equal((await call("POST", "/orders/tx-2/lines/1/report/publish", "tech", {})).status, 200);

  const rel = await call("GET", "/reports/admin/tx-2/1/file", "superadmin", undefined, true);
  assert.equal(rel.status, 200); assert.match(rel.headers.get("content-disposition"), /RPT-R-2002-1-1\.pdf/);
  const detail = (await call("GET", "/reports/admin/tx-2/1", "superadmin")).json;
  assert.equal(detail.status.key, "approved"); assert.equal(detail.status.final, true); assert.ok(detail.approval && detail.approval.at);
  const head = await s.store.get("lms:report:tx-2:1");
  assert.equal(head.status, "published", "an administrator download leaves the hand-over state alone");
  assert.equal(head.viewedAt, undefined);
  // reception still has to open it itself before it can confirm receipt
  const opened = await call("GET", "/reports/desk/tx-2/1/file", "superadmin", undefined, true);
  assert.equal(opened.status, 200);
  assert.equal((await s.store.get("lms:report:tx-2:1")).status, "viewed");
  void H;
});

test("the administrator routes change nothing: no write verb is accepted", async () => {
  for (const m of ["POST", "PUT", "PATCH", "DELETE"]) for (const p of ["/reports/admin/search", "/reports/admin/tx-2/1", "/reports/admin/tx-2/1/file"]) {
    const r = await call(m, p, "superadmin", {});
    assert.ok([404, 405].includes(r.status), `${m} ${p} -> ${r.status}`);
  }
});
