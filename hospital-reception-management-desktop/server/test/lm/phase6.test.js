const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmRouter } = require("../../lm/routes");
const { createDashboardService } = require("../../lm/dashboard/dashboardService");
const { setup } = require("./phase5Env");
const { labTx } = require("./helpers");

/** Phase 6: dashboards (counts only), permissions on the new route, append-only audit, denied-access audit trail. */
const lab = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "lab_technician", name: id, permissions: perms });
const rec = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "receptionist", name: id, permissions: perms });
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  tech: lab("t-1", { laborders: { view: true, create: true, edit: true } }),
  viewOnly: lab("t-2", { laborders: { view: true } }),
  noView: lab("t-4", { laborders: { edit: true } }),
  recep: rec("r-1", { labreports: { view: true, edit: true } }),
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", name: "MS", permissions: { laborders: { view: true, edit: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  otherHospital: { role: "admin", _id: "admin-2", name: "Other" },
};
let s; let server; let base; let dashboard;
const fakeBackup = { getOverview: () => ({ healthy: false, warnings: ["No LM backup has been made yet."], status: { lastBackupAt: null, lastRestoreTest: null } }), };

before(async () => {
  s = await setup();
  dashboard = createDashboardService({ store: s.store, reports: s.reports, backup: fakeBackup, results: s.results });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: fakeBackup, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, dashboard, config: { reportSettings: s.settings } }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });

const get = async (p, who) => {
  const r = await fetch(base + p, { headers: who ? { "x-test-user": who } : {} });
  let json = null; try { json = await r.json(); } catch (e) { /* not json */ }
  return { status: r.status, json };
};

test("an empty laboratory shows zeros, not errors", async () => {
  const r = await get("/lms/dashboard", "superadmin");
  assert.equal(r.status, 200);
  const d = r.json.dashboard;
  assert.equal(r.json.scope, "administrator");
  assert.equal(d.queues.needsAction.toApprove, 0);
  assert.equal(d.today.resultsSubmitted, 0);
  assert.equal(d.daily.length, 14);
  assert.deepEqual(d.configuration.tests, { total: d.configuration.tests.total, active: d.configuration.tests.active });
});

test("queues and activity follow a real result through approval, PDF and publication", async () => {
  await s.submitted("tx-1", 1);
  let d = (await get("/lms/dashboard", "tech")).json.dashboard;
  assert.equal(d.queues.needsAction.toApprove, 1, "a submitted result waits for the manual approval record");
  assert.equal(d.today.resultsSubmitted, 1);
  assert.equal(d.today.samplesRegistered >= 1, true);

  await s.reports.approve({ ...s.r("tx-1", 1), expectedVersion: 1 });
  d = (await get("/lms/dashboard", "tech")).json.dashboard;
  assert.equal(d.queues.needsAction.toApprove, 0);
  assert.equal(d.queues.needsAction.toGenerate, 1);
  assert.equal(d.today.approvalsRecorded, 1);

  await s.reports.generate(s.r("tx-1", 1));
  await s.reports.publish(s.r("tx-1", 1));
  d = (await get("/lms/dashboard", "superadmin")).json.dashboard;
  assert.equal(d.queues.needsAction.waitingForReception, 1);
  assert.equal(d.last30Days.reportsPublished, 1);
  assert.equal(d.last7Days.reportsGenerated, 1);
  assert.equal(d.daily[d.daily.length - 1].reportsPublished, 1, "today is the last bar of the daily series");
  assert.equal(d.activityByUser.length >= 1 && d.activityByUser[0].actions >= 1, true);
  assert.equal(d.backup.healthy, false);
  assert.match(d.backup.warnings[0], /No LM backup/);
});

test("the technician view has no administrator sections; no prices and no result values anywhere", async () => {
  const t = (await get("/lms/dashboard", "tech")).json;
  assert.equal(t.scope, "technician");
  for (const k of ["last30Days", "daily", "activityByUser", "configuration", "backup"]) assert.equal(k in t.dashboard, false, `${k} is administrator-only`);
  // timestamps are stripped first: a time such as "…:29.005Z" contains "9.00" by chance and is not a result value
  const text = JSON.stringify([t, (await get("/lms/dashboard", "superadmin")).json]).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "");
  assert.ok(!/price|fee|amount/i.test(text), "no money");
  assert.ok(!text.includes("9.00"), "no result values");
});

test("the front of the pipeline is counted too: orders waiting for a sample, tests ready for result entry, recent orders, a 7-day trend", async () => {
  const fresh = (id, num, offsetMin) => labTx({ _id: id, orderNumber: num, tokenNumber: 50, createdAt: new Date(Date.now() - offsetMin * 60000).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } });
  await s.orders.syncFromTransaction(fresh("tx-w1", "R-W1", 30));      // no sample yet
  await s.orders.syncFromTransaction(fresh("tx-w2", "R-W2", 20));      // sample received, no result: ready for result entry
  await s.sample("tx-w2", [1], "received");
  let d = (await get("/lms/dashboard", "tech")).json.dashboard;
  assert.equal(d.queues.work.awaitingSample >= 1, true, "tx-w1 waits for a sample");
  const waitingLines = (await s.results.waiting({ hospitalId: "admin-1" })).flatMap((o) => o.lines);
  const notStarted = waitingLines.filter((l) => l.resultStatus === "none").length;
  assert.equal(d.queues.work.readyForResult, notStarted, "ready = the Results page's list without drafts");
  assert.equal(notStarted + d.queues.results.drafts + d.queues.results.openCorrections >= waitingLines.length, true, "drafts and corrections are the next step, so nothing on the Results page is missing from the dashboard");
  assert.equal(d.queues.work.readyForResult >= 1, true);
  assert.equal(d.recent.length > 0 && d.recent.length <= 8, true);
  assert.deepEqual(Object.keys(d.recent[0]).sort(), ["lines", "orderNumber", "orderedAt", "patientName", "patientRef", "status", "token", "transactionId"]);
  assert.equal(d.recent[0].orderNumber, "R-W2", "newest order first");
  assert.equal(d.trend.length, 7, "the technician also gets the 7-day trend");
  assert.equal(d.trend[6].ordersReceived >= 2, true, "today is the last bar");
  assert.equal("daily" in d, false, "the 14-day series stays administrator-only");
  // a cancelled order is not work
  await s.orders.syncFromTransaction({ ...fresh("tx-w1", "R-W1", 30), status: "void" });
  const after = (await get("/lms/dashboard", "tech")).json.dashboard;
  assert.equal(after.queues.work.awaitingSample, d.queues.work.awaitingSample - 1);
  assert.equal(after.recent.some((o) => o.orderNumber === "R-W1"), false);
  d = (await get("/lms/dashboard", "superadmin")).json.dashboard;
  assert.equal(d.trend.length, 7); assert.equal(d.daily.length, 14);
  assert.deepEqual(d.recent, [], "the Super Admin sees no patient names on the dashboard");
});

test("who may open the dashboard", async () => {
  const expected = { superadmin: 200, tech: 200, viewOnly: 200, noView: 403, recep: 403, ms: 403, accountant: 403, otherHospital: 200 };
  for (const [who, status] of Object.entries(expected)) assert.equal((await get("/lms/dashboard", who)).status, status, who);
  assert.equal((await get("/lms/dashboard")).status, 401);
});

test("a hospital never sees another hospital's figures", async () => {
  const d = (await get("/lms/dashboard", "otherHospital")).json.dashboard;
  assert.equal(d.queues.needsAction.waitingForReception, 0);
  assert.equal(d.last30Days.reportsPublished, 0);
  assert.equal(d.activityByUser.length, 0);
});

test("audit and event records are append-only", async () => {
  const entries = await s.audit.list({ hospitalId: "admin-1", limit: 1 });
  await assert.rejects(() => s.store.update(entries[0]._id, (d) => ({ ...d, action: "tampered" })), (e) => e.code === "LMS_IMMUTABLE");
  const still = await s.store.get(entries[0]._id);
  assert.notEqual(still.action, "tampered");
});

test("refused attempts are audited once per account and route, with no query string or body", async () => {
  const count = async () => (await s.audit.list({ hospitalId: "admin-1", limit: 500 })).filter((e) => e.action === "access.denied");
  const before = (await count()).length;
  await get("/lms/audit?secret=abc", "recep");
  await get("/lms/audit?secret=abc", "recep");
  await get("/lms/audit", "ms");
  await new Promise((r) => setTimeout(r, 100));
  const rows = await count();
  assert.equal(rows.length - before, 2, "the repeated refusal is written once");
  const mine = rows.find((e) => e.actor.id === "r-1");
  assert.ok(mine && mine.detail.route.includes("/audit") && !JSON.stringify(mine).includes("secret"));
  assert.equal(mine.actor.role, "receptionist");
});
