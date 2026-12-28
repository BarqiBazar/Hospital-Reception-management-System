"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmRouter } = require("../../lm/routes");
const { setup, tx, ctx, H, tech, admin } = require("./phase5Env");

/**
 * The shorter laboratory workflow: register = received + processing (one action), a list of work ready for result entry (no typing),
 * and the report worklist's "approved_all" set. Nothing is merged underneath: every step keeps its own record and audit entry.
 */

const lab = (id, perms) => ({ _id: id, adminId: "admin-1", staffRole: "lab_technician", name: id, permissions: perms });
const USERS = {
  full: lab("t-full", { laborders: { view: true, create: true, edit: true } }),
  createOnly: lab("t-create", { laborders: { view: true, create: true } }),
  viewOnly: lab("t-view", { laborders: { view: true } }),
};
let s; let server; let base;

before(async () => {
  s = await setup();
  for (const id of ["tx-a", "tx-b", "tx-c", "tx-d"]) await s.orders.syncFromTransaction(tx({ _id: id, orderNumber: `R-${id}`, tokenNumber: 30, patient_ref: `P-${id}`, patient_name: `Patient ${id}` }));
  await s.orders.syncFromTransaction(tx({ _id: "tx-w", orderNumber: "R-walk", patient_id: "walk-in", patient_ref: "", patient_name: "Walk In" }));
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, notify: () => {}, config: { reportSettings: s.settings, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });

const call = async (method, path, user, body) => {
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: method !== "GET" && body !== undefined ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json };
};
const auditOf = async (sampleId) => (await s.audit.list({ hospitalId: H, limit: 200 })).filter((e) => e.target && e.target.id === sampleId).map((e) => e.action).sort();
const reg = (txId, lineNos, canAdvance, user = tech) => s.samples.registerAndStart({ hospitalId: H, user, txId, body: { sampleTypeCode: "SA", lineNos, performedByCode: "T1" }, canAdvance });

test("register and start: the sample is received and processing, each step with its own history and audit entry", async () => {
  const r = await reg("tx-a", [1, 2], true);
  assert.equal(r.advanced, true);
  assert.equal(r.sample.status, "processing");
  assert.equal(r.progress, "processing");
  assert.deepEqual(r.sample.history.map((h) => [h.from, h.to]), [[null, "collected"], ["collected", "received"], ["received", "processing"]]);
  assert.ok(r.sample.receivedAt && r.sample.startedAt, "receipt and start are stamped");
  assert.deepEqual(await auditOf(r.sample.sampleId), ["sample.receive", "sample.register", "sample.start"], "three separate audit entries");
  const order = await s.store.get("lms:order:tx-a");
  assert.deepEqual(order.tests.map((l) => l.lineStatus), ["processing", "processing"], "the order's lines follow");
});

test("the technician can enter a result straight away (the samples count as received)", async () => {
  const d = await s.draft({ N: "5", D: "3.5", DD: "One" }, "tx-a", 1);
  assert.ok(d.rev, "a draft was saved without any separate Receive click");
});

test("without permission to advance, the sample is only registered and the answer says so", async () => {
  const r = await reg("tx-b", [1], false);
  assert.equal(r.advanced, false);
  assert.equal(r.sample.status, "collected");
  assert.match(r.note, /cannot mark it received/);
  assert.deepEqual(await auditOf(r.sample.sampleId), ["sample.register"]);
});

test("a failure after registration never loses the sample: it stays at the last good status and the note says what was not done", async () => {
  const realUpdate = s.store.update; let failed = false;
  s.store.update = async (id, ...rest) => { if (!failed && String(id).startsWith("lms:sample:")) { failed = true; throw new Error("disk full"); } return realUpdate.call(s.store, id, ...rest); };
  try {
    const r = await reg("tx-c", [1], true);
    assert.equal(r.advanced, false);
    assert.equal(r.sample.status, "collected", "the sample exists and is collected");
    assert.match(r.note, /could not be marked received and processing: disk full/);
  } finally { s.store.update = realUpdate; }
  const stored = (await s.samples.listForOrder(H, "lms:order:tx-c"));
  assert.equal(stored.length, 1, "exactly one sample was created");
});

test("the usual refusals still apply: a walk-in order cannot be registered, and a test cannot be sampled twice", async () => {
  await assert.rejects(reg("tx-w", [1], true), (e) => e.code === "LMS_WALKIN_NOT_ALLOWED");
  await assert.rejects(reg("tx-a", [1], true), (e) => e.code === "LMS_ALREADY_SAMPLED");
  await assert.rejects(reg("no-such-order", [1], true), (e) => e.code === "LMS_NOT_FOUND");
});

test("route: startNow needs create; the second part needs edit; without startNow nothing changes", async () => {
  const none = await call("POST", "/orders/tx-d/samples", "viewOnly", { sampleTypeCode: "SA", lineNos: [1], startNow: true, performedByCode: "T1" });
  assert.equal(none.status, 403, "no create permission: refused");
  const createOnly = await call("POST", "/orders/tx-d/samples", "createOnly", { sampleTypeCode: "SA", lineNos: [1], startNow: true, performedByCode: "T1" });
  assert.equal(createOnly.status, 201);
  assert.equal(createOnly.json.advanced, false);
  assert.equal(createOnly.json.sample.status, "collected");
  const full = await call("POST", "/orders/tx-d/samples", "full", { sampleTypeCode: "SA", lineNos: [2], startNow: true, performedByCode: "T1" });
  assert.equal(full.status, 201, JSON.stringify(full.json));
  assert.equal(full.json.advanced, true);
  assert.equal(full.json.sample.status, "processing");
});

test("route: the old behaviour is unchanged without startNow (the sample stays 'collected', same answer shape)", async () => {
  await s.orders.syncFromTransaction(tx({ _id: "tx-e", orderNumber: "R-tx-e", tokenNumber: 31, patient_ref: "P-tx-e", patient_name: "Patient e" }));
  const r = await call("POST", "/orders/tx-e/samples", "full", { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" });
  assert.equal(r.status, 201);
  assert.equal(r.json.sample.status, "collected");
  assert.equal("advanced" in r.json, false);
});

// ---- the list of work ready for result entry ----
test("waiting: only tests whose sample is received and whose result is not submitted; hospital-scoped", async () => {
  const w = await s.results.waiting({ hospitalId: H });
  const a = w.find((o) => o.orderNumber === "R-tx-a");
  assert.ok(a, "tx-a (processing sample) is listed");
  assert.deepEqual(a.lines.map((l) => [l.lineNo, l.resultStatus]), [[1, "draft"], [2, "none"]], "both lines are ready; line 1 has a draft");
  assert.ok(!w.some((o) => o.orderNumber === "R-tx-b"), "a sample that is only collected is not ready (no receive was done)");
  assert.ok(!w.some((o) => o.orderNumber === "R-walk"), "an order without any sample is not listed");
  assert.deepEqual(await s.results.waiting({ hospitalId: "admin-2" }), [], "another hospital sees nothing");
  const d = (await call("GET", "/results/waiting", "full")).json.orders;
  assert.ok(d.some((o) => o.orderNumber === "R-tx-a"), "the route returns the same list");
  assert.equal((await call("GET", "/results/waiting", null)).status, 401);
});

test("waiting: a submitted result leaves the list; a line of the same order that is not submitted stays", async () => {
  const cur = await s.results.getResult(s.ref("tx-a", 1));          // the draft saved by the earlier test
  await s.results.submit({ ...s.ref("tx-a", 1), expectedRev: cur.result.rev });
  const a = (await s.results.waiting({ hospitalId: H })).find((o) => o.orderNumber === "R-tx-a");
  assert.deepEqual(a.lines.map((l) => l.lineNo), [2]);
});

// ---- the report worklist's two tabs ----
test("worklist: 'approved_all' = every report whose approval is recorded, whatever its later step; 'awaiting_approval' = the rest", async () => {
  const waiting = async (stage) => (await s.reports.worklist({ hospitalId: H, stage })).filter((x) => x.orderNumber === "R-tx-a" && x.lineNo === 1);
  assert.equal((await waiting("awaiting_approval")).length, 1);
  assert.equal((await waiting("approved_all")).length, 0);
  await s.reports.approve({ ...s.r("tx-a", 1), expectedVersion: 1, note: "paper approval" });
  assert.equal((await waiting("awaiting_approval")).length, 0, "it left the waiting tab");
  assert.equal((await waiting("approved_all")).length, 1, "and is in the approved tab");
  await s.reports.generate(s.r("tx-a", 1));
  assert.equal((await waiting("approved_all"))[0].stage, "generated");
  await s.reports.publish(s.r("tx-a", 1));
  assert.equal((await waiting("approved_all"))[0].stage, "published", "still in the approved tab after publishing");
  assert.equal((await waiting("published")).length, 1, "the old single-stage filters still work");
  await assert.rejects(s.reports.worklist({ hospitalId: H, stage: "bogus" }), (e) => e.code === "LMS_BAD_QUERY");
});
