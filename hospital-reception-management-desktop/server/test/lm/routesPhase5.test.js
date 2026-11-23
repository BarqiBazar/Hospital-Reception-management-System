const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmRouter } = require("../../lm/routes");
const { createConfigRouter } = require("../../lm/routes/config");
const { setup, GOOD } = require("./phase5Env");

/** Report routes over HTTP on Express 4: every route against every kind of account. */
const lab = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "lab_technician", name: id, permissions: perms });
const rec = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "receptionist", name: id, permissions: perms });
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  tech: lab("t-1", { laborders: { view: true, create: true, edit: true } }),
  viewOnly: lab("t-2", { laborders: { view: true } }),
  createOnly: lab("t-3", { laborders: { view: true, create: true } }),
  editNoView: lab("t-4", { laborders: { edit: true } }),
  recep: rec("r-1", { labreports: { view: true, edit: true } }),
  recepView: rec("r-2", { labreports: { view: true } }),
  recepEditNoView: rec("r-3", { labreports: { edit: true } }),
  recepNoLab: rec("r-4", { feecollection: { view: true, create: true } }),
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", name: "MS", permissions: { laborders: { view: true, edit: true }, labreports: { view: true, edit: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  otherHospital: { role: "admin", _id: "admin-2", name: "Other" },
  otherHospitalTech: { _id: "t-9", adminId: "admin-2", staffRole: "lab_technician", name: "Other Tech", permissions: { laborders: { view: true, create: true, edit: true } } },
};
const ALL = Object.keys(USERS);
let s; let server; let base;
const signals = [];

before(async () => {
  s = await setup();
  await s.sample("tx-1", [1, 2], "received");
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  const config = { reportSettings: s.settings };
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, notify: (topic) => signals.push(topic), config: { ...config, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  void createConfigRouter;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });

const call = async (method, path, user, body, raw = false) => {
  const hasBody = method !== "GET" && body !== undefined;
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: hasBody ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};
const R = (tx = "tx-1", line = 1) => `/orders/${tx}/lines/${line}/report`;

test("UNAUTHENTICATED: every report route answers 401", async () => {
  for (const [m, p] of [["GET", "/reports/worklist"], ["GET", R()], ["GET", `${R()}/file`], ["POST", `${R()}/approve`], ["POST", `${R()}/revoke`], ["POST", `${R()}/generate`], ["POST", `${R()}/publish`], ["GET", "/reports/desk"], ["GET", "/reports/desk/tx-1/1/file"], ["POST", "/reports/desk/tx-1/1/confirm"], ["GET", "/config/report"], ["PUT", "/config/report"]]) {
    assert.equal((await call(m, p, null, {})).status, 401, `${m} ${p}`);
  }
});

test("MATRIX - laboratory read routes (worklist, one report, file): technician with laborders.view only", async () => {
  const allowed = ["tech", "viewOnly", "createOnly", "otherHospitalTech"];   // technician work: never the Super Admin
  for (const [m, p] of [["GET", "/reports/worklist"], ["GET", R()], ["GET", `${R()}/file`]]) for (const u of ALL) {
    const r = await call(m, p, u);
    if (allowed.includes(u)) assert.notEqual(r.status, 403, `${m} ${p} as ${u}`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} -> ${r.status}`);
  }
});

test("MATRIX - approve / revoke / generate / publish: laborders.edit AND view (never the Super Admin)", async () => {
  const allowed = ["tech", "otherHospitalTech"];
  for (const [m, p, b] of [["POST", `${R("tx-1", 2)}/approve`, { expectedVersion: 1 }], ["POST", `${R("tx-1", 2)}/revoke`, { reason: "reason" }], ["POST", `${R("tx-1", 2)}/generate`, {}], ["POST", `${R("tx-1", 2)}/publish`, {}]]) for (const u of ALL) {
    const r = await call(m, p, u, b);
    if (allowed.includes(u)) assert.notEqual(r.status, 403, `${m} ${p} as ${u}`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} -> ${r.status}`);
  }
});

test("MATRIX - reception routes: list/download need labreports.view; confirm needs labreports.edit AND view; the technician role gets nothing from labreports", async () => {
  const view = ["superadmin", "recep", "recepView", "ms", "otherHospital"];
  for (const [m, p] of [["GET", "/reports/desk"], ["GET", "/reports/desk/tx-1/1/file"]]) for (const u of ALL) {
    const r = await call(m, p, u);
    if (view.includes(u)) assert.notEqual(r.status, 403, `${m} ${p} as ${u}`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} -> ${r.status}`);
  }
  const confirm = ["superadmin", "recep", "ms", "otherHospital"];   // "ms" was explicitly granted labreports flags in this fixture
  for (const u of ALL) {
    const r = await call("POST", "/reports/desk/tx-1/1/confirm", u, {});
    if (confirm.includes(u)) assert.notEqual(r.status, 403, `confirm as ${u}`); else assert.equal(r.status, 403, `confirm as ${u} -> ${r.status}`);
  }
});

test("MATRIX - reception search: same gate as the report list (labreports.view); unfinished reports never carry a PDF flag", async () => {
  const view = ["superadmin", "recep", "recepView", "ms", "otherHospital"];
  for (const u of ALL) {
    const r = await call("GET", "/reports/desk/search", u);
    if (view.includes(u)) { assert.equal(r.status, 200, `search as ${u}`); if (u !== "otherHospital") assert.ok(r.json.rows.every((x) => !x.final || x.status === "approved" || x.status === "delivered"), "only approved rows are final"); }
    else assert.equal(r.status, 403, `search as ${u} -> ${r.status}`);
  }
  assert.equal((await call("GET", "/reports/desk/search?status=bogus", "recep")).status, 400);
});

test("MATRIX - report settings: anyone with lab view reads, only the Super Admin changes", async () => {
  for (const u of ALL) {
    const r = await call("GET", "/config/report", u);
    if (["superadmin", "tech", "viewOnly", "createOnly", "otherHospital", "otherHospitalTech"].includes(u)) assert.equal(r.status, 200, `read as ${u}`); else assert.equal(r.status, 403, `read as ${u}`);
    const w = await call("PUT", "/config/report", u, { hospitalName: "H" });
    if (u === "superadmin") assert.equal(w.status, 200, `write as ${u}`);
    else if (u === "otherHospital") assert.equal(w.status, 404, "another hospital cannot overwrite the singleton settings");
    else assert.equal(w.status, 403, `write as ${u} -> ${w.status}`);
  }
  assert.equal((await call("PUT", "/config/report", "superadmin", { hospitalName: "\u0627" })).status, 400);
  assert.equal((await call("PUT", "/config/report", "superadmin", { hospitalName: "Router Hospital" })).json.report.hospitalName, "Router Hospital");
  assert.equal((await call("GET", "/config/report", "superadmin")).json.report.hospitalName, "Router Hospital");
});

test("no route edits or deletes a report or a report version", async () => {
  for (const [m, p] of [["PUT", R()], ["PATCH", R()], ["DELETE", R()], ["POST", R()], ["PUT", `${R()}/file`], ["DELETE", `${R()}/file`], ["PATCH", `${R()}/approve`], ["DELETE", "/reports/desk/tx-1/1/file"], ["PUT", "/reports/desk/tx-1/1/confirm"], ["DELETE", "/reports/desk"]]) {
    const r = await call(m, p, "superadmin", {});
    assert.ok([404, 405].includes(r.status), `${m} ${p} -> ${r.status}`);
  }
});

test("FLOW over HTTP: submit result -> approve -> generate -> PDF headers -> publish -> reception view/confirm", async () => {
  const d = await call("PUT", "/orders/tx-1/lines/1/result/draft", "tech", { values: GOOD }, false);
  assert.equal(d.status, 200);
  const sub = await call("POST", "/orders/tx-1/lines/1/result/submit", "tech", { expectedRev: d.json.result.rev });
  assert.equal(sub.status, 200);
  assert.equal((await call("GET", R(), "tech")).json.report.stage, "awaiting_approval");
  assert.equal((await call("POST", `${R()}/approve`, "tech", { expectedVersion: 5 })).json.code, "LMS_STALE_RESULT");
  assert.equal((await call("POST", `${R()}/approve`, "tech", { expectedVersion: 1, note: "manual approval done" })).json.report.stage, "approved");
  assert.equal((await call("GET", `${R()}/file`, "tech")).status, 404, "no file before generation");
  const gen = await call("POST", `${R()}/generate`, "tech", {});
  assert.equal(gen.status, 200); assert.equal(gen.json.report.stage, "generated");
  const pdf = await call("GET", `${R()}/file`, "viewOnly", undefined, true);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.match(pdf.headers.get("content-disposition"), /^inline; filename="RPT-R-1001-1-1\.pdf"$/);
  assert.equal(pdf.headers.get("cache-control"), "no-store"); assert.equal(pdf.headers.get("x-content-type-options"), "nosniff");
  assert.ok(pdf.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.match((await call("GET", `${R()}/file?download=1`, "tech", undefined, true)).headers.get("content-disposition"), /^attachment;/);

  assert.deepEqual((await call("GET", "/reports/desk", "recep")).json.reports, [], "not published yet");
  const early = await call("GET", "/reports/desk/tx-1/1/file", "recep", undefined, true);
  assert.equal(early.status, 200, "reception can open the submitted result before release"); assert.ok(early.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.equal((await call("POST", `${R()}/publish`, "tech", {})).json.report.stage, "published");
  // The order was created by receptionist r-1: only r-1 (and the Super Admin) see it; r-2 gets an empty list and a 404.
  assert.deepEqual((await call("GET", "/reports/desk", "recepView")).json.reports, [], "another receptionist does not see it");
  assert.equal((await call("GET", "/reports/desk/tx-1/1/file", "recepView", undefined, true)).status, 404, "another receptionist cannot download it");
  assert.equal((await call("GET", "/reports/desk", "superadmin")).json.reports.length, 1, "the Super Admin sees every report");
  const list = (await call("GET", "/reports/desk", "recep")).json.reports;
  assert.equal(list.length, 1); assert.equal(list[0].stage, "published");
  assert.equal(list[0].orderedBy.accountId, "r-1");
  assert.ok(!JSON.stringify(list).includes("values"));
  assert.equal((await call("POST", "/reports/desk/tx-1/1/confirm", "recep", {})).json.code, "LMS_NOT_VIEWED");
  const rf = await call("GET", "/reports/desk/tx-1/1/file", "recep", undefined, true);
  assert.equal(rf.status, 200); assert.ok(rf.buf.equals(pdf.buf), "reception gets the very same file");
  assert.equal((await call("POST", "/reports/desk/tx-1/1/confirm", "recepView", {})).status, 403, "view-only reception cannot confirm");
  assert.equal((await call("POST", "/reports/desk/tx-1/1/confirm", "recep", {})).json.report.stage, "confirmed");
});

test("reception cannot reach the laboratory data of the same order (results, samples, orders, reports worklist)", async () => {
  for (const p of ["/orders/tx-1/lines/1/result", "/orders/tx-1", "/orders", "/results/search?orderNumber=R-1001", R(), "/reports/worklist", "/audit", "/backup/status"]) {
    assert.equal((await call("GET", p, "recep")).status, 403, p);
  }
});

test("hostile ids and bodies are refused cleanly; internal errors never leak", async () => {
  assert.equal((await call("GET", "/orders/..%2Fx/lines/1/report", "tech")).status, 400);
  assert.equal((await call("GET", "/orders/tx-1/lines/abc/report", "tech")).status, 400);
  assert.equal((await call("GET", "/reports/desk/..%2Fx/1/file", "recep")).status, 400);
  assert.equal((await call("GET", `${R()}/file?reportNo=999`, "tech")).status, 404);
  assert.equal((await call("GET", `${R()}/file?reportNo=abc`, "tech")).status, 404);
  assert.equal((await call("POST", `${R("tx-1", 2)}/approve`, "tech", [1])).status, 409, "an array body is just an empty body");
  const real = s.reports.getReport;
  s.reports.getReport = async () => { throw new Error("secret C:\\path\\leveldb failure"); };
  try { const r = await call("GET", R(), "tech"); assert.equal(r.status, 500); assert.equal(r.json.message, "Internal server error"); assert.ok(!JSON.stringify(r.json).includes("leveldb")); } finally { s.reports.getReport = real; }
});

test("hospital isolation over HTTP", async () => {
  assert.equal((await call("GET", R(), "otherHospitalTech")).status, 404);
  assert.equal((await call("GET", `${R()}/file`, "otherHospitalTech", undefined, true)).status, 404);
  assert.equal((await call("GET", "/reports/desk/tx-1/1/file", "otherHospital", undefined, true)).status, 404);
  assert.deepEqual((await call("GET", "/reports/desk", "otherHospital")).json.reports, []);
});

test("LIVE REFRESH: a successful status change signals 'lm-reports' (no data); reads, refusals and failures do not", async () => {
  assert.ok(signals.length > 0, "the flow above (submit, approve, generate, publish, view, confirm) signalled");
  assert.ok(signals.every((t) => t === "lm-reports"));
  const n = signals.length;
  await call("GET", "/reports/worklist", "tech");
  await call("GET", "/reports/desk/search", "recep");
  assert.equal((await call("POST", "/reports/desk/tx-1/1/confirm", "recepView", {})).status, 403);
  assert.equal((await call("POST", "/reports/desk/tx-1/1/confirm", "accountant", {})).status, 403);
  assert.notEqual((await call("POST", `${R("tx-1", 1)}/publish`, "tech", {})).status, 200, "already published: refused");
  assert.equal(signals.length, n, "no signal for reads, 403s or refused actions");
});

test("ORDERS TAB over HTTP: the technician sees which receptionist account created each order", async () => {
  const r = await call("GET", "/orders", "tech");
  assert.equal(r.status, 200);
  const o = r.json.orders.find((x) => x.hmsTransactionId === "tx-1");
  assert.equal(o.orderedBy.accountId, "r-1");
  assert.equal(o.orderedBy.name, "Recep One");
  assert.equal(o.orderedBy.accountCode, "R1");
  assert.equal((await call("GET", "/orders", "recep")).status, 403, "reception never gets the laboratory order list");
});
