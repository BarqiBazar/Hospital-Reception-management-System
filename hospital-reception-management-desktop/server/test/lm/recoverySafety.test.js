const { test } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { tech, H, GOOD, tx } = require("./phase5Env");
const { mk, dbDown } = require("./recoveryEnv");
const { createLmRouter } = require("../../lm/routes");

/** Fixtures only. */
const approved = async (s) => { await s.submitted("tx-1", 1); await s.reports.approve({ ...s.r(), expectedVersion: 1 }); };
const recep = { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", name: "Recep" };
const temporary503 = (e) => e.code === "LMS_TEMPORARY" && e.status === 503;

/** The journal alone becomes unavailable: every write of a journal document fails, everything else works. */
const breakJournal = (s) => {
  const create = s.store.create; const update = s.store.update; let broken = true;
  s.store.create = (doc, ...r) => { if (broken && doc && doc.type === "lms_operation") throw dbDown(); return create.call(s.store, doc, ...r); };
  s.store.update = (id, ...r) => { if (broken && String(id).startsWith("lms:op:")) throw dbDown(); return update.call(s.store, id, ...r); };
  return () => { broken = false; };
};
const cancelOrder = (s, id = "lms:order:tx-1") => s.store.update(id, (d) => { d.status = "cancelled"; return d; });

// ---- 1. fail closed ---------------------------------------------------------------------------------------------
test("JOURNAL DOWN: protected operations stop BEFORE the main write with 503 LMS_TEMPORARY; nothing is written", async () => {
  const s = await mk();
  try {
    const smp = await s.sample("tx-1", [1, 2], "received");
    await s.submitted("tx-1", 1);                                   // line 1 submitted, line 2 left alone
    await s.orders.syncFromTransaction(tx({ _id: "tx-2", orderNumber: "R-2" }));
    const fixed = await s.store.allLmDocs();
    const heal = breakJournal(s);

    // sample status change
    await assert.rejects(() => s.samples.start({ hospitalId: H, user: tech, sampleId: smp.sampleId }), temporary503);
    assert.equal((await s.store.get(`lms:sample:${smp.sampleId}`)).status, "received");
    // approval record
    await assert.rejects(() => s.reports.approve({ ...s.r(), expectedVersion: 1, note: "n" }), temporary503);
    assert.equal(await s.store.get("lms:report:tx-1:1"), null, "no approval created");
    // result draft for line 2 + submit
    const d = await s.draft(GOOD, "tx-1", 2);
    await assert.rejects(() => s.results.submit({ ...s.ref("tx-1", 2), expectedRev: d.rev }), temporary503);
    assert.equal((await s.store.get("lms:resultver:tx-1:2:1")), null, "no version written");
    const head2 = await s.store.get("lms:result:tx-1:2");
    assert.equal(head2.status, "draft"); assert.deepEqual(head2.draft.values.N, GOOD.N);
    // a new sample
    await assert.rejects(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-2", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } }), temporary503);
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-2")).length, 0, "no sample created");

    // report operations: approve line 1 for real first (journal healthy), then break again
    heal();
    await s.reports.approve({ ...s.r(), expectedVersion: 1 });
    const heal2 = breakJournal(s);
    const filesBefore = s.files.list().length;
    await assert.rejects(() => s.reports.generate(s.r()), temporary503);
    assert.equal(s.files.list().length, filesBefore, "no PDF file written"); assert.equal((await s.docs("lms_report_version")).length, 0);
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "approved");
    await assert.rejects(() => s.reports.revoke({ ...s.r(), reason: "wrong tube" }), temporary503);
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "approved", "not revoked");
    heal2();
    // nothing was silently bypassed and nothing is stuck in the journal
    assert.equal((await s.ops()).filter((o) => o.status === "in_progress" || o.status === "retry_pending").length, 0);
    assert.ok(fixed.length > 0);
  } finally { await s.cleanup(); }
});

test("JOURNAL DOWN then UP: the same operations work again, exactly once, with their audit entries", async () => {
  const s = await mk();
  try {
    await approved(s);
    const heal = breakJournal(s);
    await assert.rejects(() => s.reports.generate(s.r()), temporary503);
    await assert.rejects(() => s.reports.generate(s.r()), temporary503);
    heal();
    const out = await s.reports.generate(s.r());
    assert.equal(out.file.reportNo, 1);
    await s.reports.publish(s.r());
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "published");
    assert.equal((await s.docs("lms_report_version")).length, 1);
    assert.equal(s.files.list().length, 1);
    assert.equal((await s.audits("report.generate")).length, 1); assert.equal((await s.audits("report.publish")).length, 1);
    await s.reports.downloadForReception({ hospitalId: H, user: recep, txId: "tx-1", lineNo: 1 });
    await s.reports.confirm({ hospitalId: H, user: recep, txId: "tx-1", lineNo: 1 });
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "confirmed");
  } finally { await s.cleanup(); }
});

test("JOURNAL goes down AFTER the intent: the write is already committed, so the workflow completes and recovery repairs the rest", async () => {
  const s = await mk();
  try {
    const smp = await s.sample("tx-1", [1], "collected");
    // let the intent through, then break every later journal write
    const create = s.store.create; const update = s.store.update; let intents = 0;
    s.store.create = (doc, ...r) => { if (doc && doc.type === "lms_operation") { if (intents++ > 0) throw dbDown(); } return create.call(s.store, doc, ...r); };
    s.store.update = (id, ...r) => { if (String(id).startsWith("lms:op:") && intents > 0) throw dbDown(); return update.call(s.store, id, ...r); };
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: smp.sampleId });      // intent persisted, completion not: still succeeds
    s.store.create = create; s.store.update = update;
    assert.equal((await s.store.get(`lms:sample:${smp.sampleId}`)).status, "received");
    s.advance(1000); await s.sweep();                                                  // the open intent is verified and closed
    assert.equal((await s.audits("sample.receive")).length, 1, "audit written exactly once");
    assert.equal((await s.ops()).filter((o) => o.status === "in_progress").length, 0);
  } finally { await s.cleanup(); }
});

test("HTTP: journal outage answers 503 LMS_TEMPORARY and the screen can simply retry after it recovers", async () => {
  const s = await mk();
  let server;
  try {
    await s.submitted("tx-1", 1);
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { _id: "tech-1", adminId: "admin-1", name: "Lab Tech", staffRole: "lab_technician", permissions: { laborders: { view: true, create: true, edit: true }, labreports: { view: true } } }; next(); });
    app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, config: { reportSettings: s.settings, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${server.address().port}/lms/orders/tx-1/lines/1/report/approve`;
    const post = () => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectedVersion: 1 }) });
    const heal = breakJournal(s);
    const down = await post();
    assert.equal(down.status, 503); assert.equal((await down.json()).code, "LMS_TEMPORARY");
    assert.equal(await s.store.get("lms:report:tx-1:1"), null);
    heal();
    assert.equal((await post()).status, 200);
    assert.equal((await post()).status, 409, "no duplicate approval");
  } finally { if (server) await new Promise((r) => server.close(r)); await s.cleanup(); }
});

// ---- 2. cancelled order: results ---------------------------------------------------------------------------------------
const submitCrash = async (s) => {
  await s.sample("tx-1", [1, 2], "received");
  const d = await s.draft(GOOD, "tx-1", 1);
  s.crashAfter("create", (doc) => doc.type === "lms_result_version");
  await assert.rejects(() => s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev }));
  s.restart();
};

test("CANCELLED BEFORE RECOVERY: a written result version is not completed; unresolved with a reason; history preserved", async () => {
  const s = await mk();
  try {
    await submitCrash(s);
    const draftBefore = (await s.store.get("lms:result:tx-1:1")).draft;
    await cancelOrder(s);
    s.advance(1000);
    assert.equal((await s.sweep()).unresolved, 1);
    const head = await s.store.get("lms:result:tx-1:1");
    assert.equal(head.status, "draft"); assert.equal(head.currentVersion, 0); assert.deepEqual(head.draft, draftBefore, "draft untouched");
    assert.ok(await s.store.get("lms:resultver:tx-1:1:1"), "the version stays in the history");
    const op = (await s.ops()).find((o) => o.kind === "result.submit");
    assert.equal(op.status, "unresolved"); assert.match(op.error.message, /cancelled in HMS/);
    assert.equal((await s.audits("result.submit")).length, 0, "no submission is recorded for a submission that was not completed");
    const [n] = await s.audits("recovery.unresolved"); assert.ok(n, "Super Admin notified");
    assert.deepEqual(await s.recovery.overview(H), { unresolved: 1, retrying: 0 });
  } finally { await s.cleanup(); }
});

test("CANCELLED DURING RECOVERY (between the lease claim and the check): not completed", async () => {
  const s = await mk();
  try {
    await submitCrash(s);
    const raw = s.store.update; let done = false;
    s.store.update = async (id, ...rest) => {
      const r = await raw.call(s.store, id, ...rest);
      if (!done && String(id).startsWith("lms:op:") && r.doc && r.doc.leaseUntil) { done = true; await cancelOrder(s); }   // HMS voids the order right after recovery took the lease
      return r;
    };
    s.advance(1000);
    assert.equal((await s.sweep()).unresolved, 1);
    s.store.update = raw;
    assert.equal(done, true);
    assert.equal((await s.store.get("lms:result:tx-1:1")).currentVersion, 0);
    assert.ok(await s.store.get("lms:resultver:tx-1:1:1"));
  } finally { await s.cleanup(); }
});

test("order NOT cancelled: result recovery still completes as before", async () => {
  const s = await mk();
  try {
    await submitCrash(s);
    s.advance(1000); assert.equal((await s.sweep()).completed, 1);
    assert.equal((await s.store.get("lms:result:tx-1:1")).currentVersion, 1);
  } finally { await s.cleanup(); }
});

// ---- 3. cancelled order: samples ---------------------------------------------------------------------------------------
const registerCrash = async (s) => {
  s.crashAfter("create", (d) => d.type === "lms_sample");
  await assert.rejects(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } }));
  s.restart();
};
const hmsVoid = () => tx({ status: "void" });

test("HMS VOID between sample creation and order refresh: sample kept, registration audited, order not touched, unresolved", async () => {
  const s = await mk();
  try {
    await registerCrash(s);
    const [smp] = await s.samples.listForOrder(H, "lms:order:tx-1");
    assert.equal((await s.orders.syncFromTransaction(hmsVoid())).result, "cancelled", "the void arrives while the order is still 'received'");
    const orderBefore = await s.store.get("lms:order:tx-1");
    s.advance(1000);
    assert.equal((await s.sweep()).unresolved, 1);
    assert.deepEqual(await s.store.get(`lms:sample:${smp.sampleId}`), smp, "the sample document is untouched");
    const orderAfter = await s.store.get("lms:order:tx-1");
    assert.equal(orderAfter._rev, orderBefore._rev, "the cancelled order was not updated");
    assert.equal(orderAfter.status, "cancelled");
    assert.equal((await s.audits("sample.register")).length, 1, "the sample really exists, so its registration is recorded");
    assert.equal((await s.audits("recovery.unresolved")).length, 1);
    const op = (await s.ops()).find((o) => o.kind === "sample.register");
    assert.equal(op.status, "unresolved"); assert.match(op.error.message, /cancelled in HMS/);
  } finally { await s.cleanup(); }
});

test("HMS VOID DURING sample recovery (after the lease claim): same safe outcome", async () => {
  const s = await mk();
  try {
    await registerCrash(s);
    const raw = s.store.update; let done = false;
    s.store.update = async (id, ...rest) => {
      const r = await raw.call(s.store, id, ...rest);
      if (!done && String(id).startsWith("lms:op:") && r.doc && r.doc.leaseUntil) { done = true; await s.orders.syncFromTransaction(hmsVoid()); }
      return r;
    };
    s.advance(1000);
    assert.equal((await s.sweep()).unresolved, 1);
    s.store.update = raw;
    assert.equal((await s.store.get("lms:order:tx-1")).status, "cancelled");
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-1")).length, 1);
  } finally { await s.cleanup(); }
});

test("no void: sample recovery completes; two concurrent sweeps still recover it once", async () => {
  const s = await mk();
  try {
    await registerCrash(s);
    s.advance(1000);
    const out = await Promise.all([s.sweep(), s.sweep()]);
    assert.equal(out.reduce((n, r) => n + r.completed, 0), 1);
    assert.equal((await s.store.get("lms:order:tx-1")).status, "in_progress");
    assert.equal((await s.audits("sample.register")).length, 1);
  } finally { await s.cleanup(); }
});
