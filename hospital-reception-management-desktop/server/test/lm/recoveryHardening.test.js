const { test } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { setup, tech, H, GOOD } = require("./phase5Env");
const { createLmRouter } = require("../../lm/routes");
const { LmError } = require("../../lm/common/errors");

/** Fixtures only. Crash simulation: "the process dies" = every later database/audit write throws and nothing is recorded. */
const T0 = Date.parse("2026-11-12T10:00:00.000Z");
const dbDown = () => Object.assign(new Error("database is not open"), { status: 500 });
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
const SECRET = "ZQX-SECRET-FREE-TEXT";

const mk = async () => {
  const clock = { t: T0 };
  const s = await setup({ withRecovery: true, recoveryNow: () => new Date(clock.t) });
  const advance = (ms) => { clock.t += ms; };
  const sweep = () => s.recovery.sweep({ hospitalId: H });
  const docs = async (type) => (await s.store.allLmDocs()).filter((d) => d.type === type);
  const ops = () => docs("lms_operation");
  const audits = async (action) => (await docs("lms_audit")).filter((d) => d.action === action);

  // ---- crash simulation ----
  const real = { create: s.store.create, update: s.store.update, record: s.audit.record };
  const st = { dead: false, after: null, before: null };
  const dieIf = (spec, method, args) => spec && spec.method === method && spec.pred(...args);
  s.store.create = async (...a) => { if (st.dead) throw dbDown(); if (dieIf(st.before, "create", a)) { st.dead = true; throw dbDown(); } const r = await real.create(...a); if (dieIf(st.after, "create", a)) st.dead = true; return r; };
  s.store.update = async (...a) => { if (st.dead) throw dbDown(); if (dieIf(st.before, "update", a)) { st.dead = true; throw dbDown(); } const r = await real.update(...a); if (dieIf(st.after, "update", a)) st.dead = true; return r; };
  s.audit.record = async (...a) => { if (st.dead) throw dbDown(); return real.record(...a); };
  const crashAfter = (method, pred) => { st.after = { method, pred }; };
  const crashBefore = (method, pred) => { st.before = { method, pred }; };
  const restart = () => { st.dead = false; st.after = null; st.before = null; advance(1000); };
  const failNext = (obj, method, err, when = () => true, times = 1) => {
    const orig = obj[method]; let left = times;
    obj[method] = (...a) => { if (left > 0 && when(...a)) { left -= 1; throw err; } return orig.apply(obj, a); };
    return () => { obj[method] = orig; };
  };
  return { ...s, clock, advance, sweep, docs, ops, audits, crashAfter, crashBefore, restart, failNext };
};
const approved = async (s) => { await s.submitted("tx-1", 1); await s.reports.approve({ ...s.r(), expectedVersion: 1 }); };
const isReportDoc = (d) => d && d.type === "lms_report";

// ---- 2. intent journaling: the crash window ---------------------------------------------------------------------
test("CRASH after the approval is written (before the audit and the old checkpoint): the audit entry is rebuilt with the original time and note, the approval is not replayed", async () => {
  const s = await mk();
  try {
    await s.submitted("tx-1", 1);
    s.crashAfter("create", isReportDoc);
    await assert.rejects(() => s.reports.approve({ ...s.r(), expectedVersion: 1, note: SECRET }));
    s.restart();
    const head = await s.store.get("lms:report:tx-1:1");
    assert.equal(head.status, "approved");
    assert.equal((await s.audits("report.approve")).length, 0, "the crash lost the audit entry");
    assert.equal((await s.ops()).filter((o) => o.status === "in_progress").length >= 1, true, "the intent survived the crash");

    s.advance(1000);
    await s.sweep();
    const [a] = await s.audits("report.approve");
    assert.ok(a, "audit entry recovered");
    assert.equal(a.at, head.approval.at, "original event time, not the recovery time");
    assert.equal(a.detail.note, SECRET, "rebuilt from the stored approval");
    assert.equal(a.detail.recovered, true);
    const after = await s.store.get("lms:report:tx-1:1");
    assert.equal(after._rev, head._rev, "the approval record itself was not touched");
    s.advance(60000); await s.sweep();
    assert.equal((await s.audits("report.approve")).length, 1);
  } finally { await s.cleanup(); }
});

test("CRASH before the approval is written: nothing is replayed, no audit entry, the intent is compensated", async () => {
  const s = await mk();
  try {
    await s.submitted("tx-1", 1);
    s.crashBefore("create", isReportDoc);
    await assert.rejects(() => s.reports.approve({ ...s.r(), expectedVersion: 1 }));
    s.restart();
    assert.equal(await s.store.get("lms:report:tx-1:1"), null);
    const r = await s.sweep();
    assert.equal(r.compensated, 1);
    assert.equal(await s.store.get("lms:report:tx-1:1"), null, "a human approval is never created by recovery");
    assert.equal((await s.audits("report.approve")).length, 0);
  } finally { await s.cleanup(); }
});

test("CRASH after publishing / viewing / confirming: audit entries are repaired from the stored report", async () => {
  const s = await mk();
  try {
    await approved(s); await s.reports.generate(s.r());
    s.crashAfter("update", (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.publish(s.r()));
    s.restart(); s.advance(1000); await s.sweep();
    const head = await s.store.get("lms:report:tx-1:1");
    assert.equal(head.status, "published");
    const [p] = await s.audits("report.publish");
    assert.equal(p.at, head.publishedAt);

    const recep = { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", name: "Recep" };
    s.crashAfter("update", (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.downloadForReception({ hospitalId: H, user: recep, txId: "tx-1", lineNo: 1 }));
    s.restart(); s.advance(1000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "viewed");
    assert.equal((await s.audits("report.view")).length, 1);

    s.crashAfter("update", (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.confirm({ hospitalId: H, user: recep, txId: "tx-1", lineNo: 1 }));
    s.restart(); s.advance(1000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "confirmed");
    assert.equal((await s.audits("report.confirm")).length, 1);
  } finally { await s.cleanup(); }
});

test("CRASH after a sample is registered / after a status change: order lines and audit entries are finished", async () => {
  const s = await mk();
  try {
    s.crashAfter("create", (d) => d.type === "lms_sample");
    await assert.rejects(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } }));
    s.restart();
    const [smp] = await s.samples.listForOrder(H, "lms:order:tx-1");
    assert.ok(smp, "the sample is kept");
    assert.equal((await s.store.get("lms:order:tx-1")).status, "received", "order not refreshed yet");
    s.advance(1000); await s.sweep();
    assert.equal((await s.store.get("lms:order:tx-1")).status, "in_progress");
    const [a] = await s.audits("sample.register");
    assert.equal(a.at, smp.lmsCreatedAt); assert.deepEqual(a.detail.lineNos, [1]);

    s.crashAfter("update", (id) => id === `lms:sample:${smp.sampleId}`);
    await assert.rejects(() => s.samples.receive({ hospitalId: H, user: tech, sampleId: smp.sampleId }));
    s.restart(); s.advance(1000); await s.sweep();
    assert.equal((await s.store.get("lms:order:tx-1")).tests[0].lineStatus, "received");
    assert.equal((await s.audits("sample.receive")).length, 1);
  } finally { await s.cleanup(); }
});

test("CRASH during a status change BEFORE the write: compensated, no audit entry, the sample is unchanged", async () => {
  const s = await mk();
  try {
    const smp = await s.sample("tx-1", [1], "collected");
    s.crashBefore("update", (id) => id === `lms:sample:${smp.sampleId}`);
    await assert.rejects(() => s.samples.receive({ hospitalId: H, user: tech, sampleId: smp.sampleId }));
    s.restart();
    assert.equal((await s.sweep()).compensated, 1);
    assert.equal((await s.store.get(`lms:sample:${smp.sampleId}`)).status, "collected");
    assert.equal((await s.audits("sample.receive")).length, 0);
  } finally { await s.cleanup(); }
});

test("CRASH after the result version is written: the head is rolled forward and the audit entry rebuilt from the version", async () => {
  const s = await mk();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1);
    s.crashAfter("create", (doc) => doc.type === "lms_result_version");
    await assert.rejects(() => s.results.submit({ ...s.ref(), expectedRev: d.rev }));
    s.restart();
    assert.equal((await s.store.get("lms:result:tx-1:1")).currentVersion, 0);
    s.advance(1000); await s.sweep();
    const head = await s.store.get("lms:result:tx-1:1");
    assert.equal(head.status, "submitted"); assert.equal(head.currentVersion, 1);
    const [a] = await s.audits("result.submit");
    assert.equal(a.at, (await s.store.get("lms:resultver:tx-1:1:1")).submittedAt);
    assert.equal(a.detail.version, 1);
  } finally { await s.cleanup(); }
});

test("CRASH after the report version is written: recovery adopts it (one report, one file); CRASH before: generation is repeated safely", async () => {
  const s = await mk();
  try {
    await approved(s);
    s.crashAfter("create", (doc) => doc.type === "lms_report_version");
    await assert.rejects(() => s.reports.generate(s.r()));
    s.restart(); s.advance(1000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "generated");
    assert.equal((await s.docs("lms_report_version")).length, 1);
    assert.equal(s.files.list().length, 1);
    assert.equal((await s.audits("report.generate")).length, 1);
  } finally { await s.cleanup(); }
  const s2 = await mk();
  try {
    await approved(s2);
    s2.crashBefore("create", (doc) => doc.type === "lms_report_version");
    await assert.rejects(() => s2.reports.generate(s2.r()));
    s2.restart(); s2.advance(1000); await s2.sweep();
    assert.equal((await s2.store.get("lms:report:tx-1:1")).status, "generated");
    assert.equal((await s2.docs("lms_report_version")).length, 1);
    assert.equal(s2.files.list().length, 1, "no orphan or duplicate file");
  } finally { await s2.cleanup(); }
});

// ---- 3. sensitive information -------------------------------------------------------------------------------------
test("FREE TEXT (rejection note, approval note, revocation reason, correction reason) never enters the journal", async () => {
  const s = await mk();
  try {
    const smp = await s.sample("tx-1", [1], "collected");
    await s.failNext(s.audit, "record", dbDown(), (a) => a.action === "sample.reject");
    await assert.rejects(() => s.samples.reject({ hospitalId: H, user: tech, sampleId: smp.sampleId, body: { reasonCode: "R1", note: SECRET } }));
    await s.sample("tx-1", [1, 2], "received").catch(() => {});

    await s.submitted("tx-1", 2).catch(() => {});
    s.failNext(s.audit, "record", dbDown(), (a) => a.action === "report.approve");
    await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1, note: SECRET }).catch(() => {});
    s.failNext(s.audit, "record", dbDown(), (a) => a.action === "report.revoke");
    await s.reports.revoke({ ...s.r("tx-1", 2), reason: SECRET }).catch(() => {});
    const h = await s.store.get("lms:result:tx-1:2");
    if (h && h.status === "submitted") {
      const c = await s.results.startCorrection({ ...s.ref("tx-1", 2), reason: SECRET, expectedRev: h._rev });
      const d = await s.results.saveDraft({ ...s.ref("tx-1", 2), values: { ...GOOD, N: "7" }, expectedRev: c.result.rev, correction: true });
      s.failNext(s.audit, "record", dbDown(), (a) => a.action === "result.correction.submit");
      await s.results.submitCorrection({ ...s.ref("tx-1", 2), expectedRev: d.result.rev }).catch(() => {});
    }
    const journal = JSON.stringify(await s.ops());
    assert.ok((await s.ops()).length >= 3, "journal entries exist");
    assert.equal(journal.includes(SECRET), false, "no free text in any journal entry");
    assert.equal(journal.includes("Civil"), false);

    s.advance(10000); await s.sweep();
    const audited = JSON.stringify(await s.docs("lms_audit"));
    assert.equal(audited.includes(SECRET), true, "the repaired audit entries carry the text, rebuilt from the stored records");
    assert.equal(JSON.stringify(await s.ops()).includes(SECRET), false, "still none after recovery");
  } finally { await s.cleanup(); }
});

// ---- 4. remaining improvements -----------------------------------------------------------------------------------------
const stuckOp = async (s, kind, handler) => {
  s.handlers[kind] = handler;
  const op = s.recovery.begin({ hospitalId: H, kind, key: `${kind}:1`, resource: { type: "t", id: "1" }, user: tech });
  await op.intent({ n: 1 });
  await op.fail(dbDown(), "x");
  return op;
};

test("fail() never restarts an unresolved operation or one that is already waiting for a retry", async () => {
  const s = await mk();
  try {
    const op = await stuckOp(s, "test.kind", async () => ({ outcome: "unresolved", note: "cannot finish" }));
    const pending = (await s.ops()).find((o) => o.kind === "test.kind");
    assert.equal(pending.status, "retry_pending");
    s.advance(1000);
    const h2 = s.recovery.begin({ hospitalId: H, kind: "test.kind", key: "test.kind:1", resource: { type: "t", id: "1" }, user: tech, replay: { n: 1 } });
    s.advance(500000);
    await h2.fail(busy());                                                  // a second caller fails while a retry is pending
    assert.equal((await s.ops()).find((o) => o.kind === "test.kind").nextRetryAt, pending.nextRetryAt, "the schedule is not restarted");
    s.advance(10000); await s.sweep();
    assert.equal((await s.ops()).find((o) => o.kind === "test.kind").status, "unresolved");
    const before = await s.ops();
    await h2.fail(busy()); await op.fail(dbDown());
    assert.deepEqual((await s.ops()).map((o) => o.status), before.map((o) => o.status), "unresolved stays unresolved");
  } finally { await s.cleanup(); }
});

test("a revision conflict during background recovery is retried; a corrupt stored file is unresolved", async () => {
  const s = await mk();
  try {
    await stuckOp(s, "test.conflict", async () => { throw new LmError("LMS_CONFLICT", "changed", 409); });
    await stuckOp(s, "test.corrupt", async () => { throw new LmError("LMS_FILE_CORRUPT", "file failed its integrity check", 500); });
    s.advance(10000);
    const r = await s.sweep();
    assert.equal(r.retrying, 1); assert.equal(r.unresolved, 1);
    const byKind = Object.fromEntries((await s.ops()).map((o) => [o.kind, o.status]));
    assert.equal(byKind["test.conflict"], "retry_pending"); assert.equal(byKind["test.corrupt"], "unresolved");
    assert.equal((await s.audits("recovery.unresolved")).length, 1);
  } finally { await s.cleanup(); }
});

test("housekeeping: compensated entries are pruned after 30 days, completed after 7; unresolved and pending never", async () => {
  const s = await mk();
  try {
    const mkOp = async (kind, status) => {
      const h = s.recovery.begin({ hospitalId: H, kind, key: `${kind}:prune`, resource: { type: "t", id: "1" }, user: tech });
      await h.intent({});
      await s.store.update(h.id, (d) => { d.status = status; return d; });
    };
    await mkOp("p.completed", "completed"); await mkOp("p.compensated", "compensated"); await mkOp("p.unresolved", "unresolved"); await mkOp("p.pending", "retry_pending");
    s.advance(8 * 24 * 3600 * 1000);
    await s.recovery.prune({ hospitalId: H });
    let left = (await s.ops()).filter((o) => o.kind.startsWith("p.")).map((o) => o.kind).sort();
    assert.deepEqual(left, ["p.compensated", "p.pending", "p.unresolved"], "only completed went after 8 days");
    s.advance(23 * 24 * 3600 * 1000);
    await s.recovery.prune({ hospitalId: H });
    left = (await s.ops()).filter((o) => o.kind.startsWith("p.")).map((o) => o.kind).sort();
    assert.deepEqual(left, ["p.pending", "p.unresolved"], "compensated went after 30 days");
    assert.equal((await s.docs("lms_audit")).length > 0, true, "audit history untouched");
  } finally { await s.cleanup(); }
});

test("the journal handle has no alreadyDone flag (removed, unused)", () => {
  const src = require("fs").readFileSync(require.resolve("../../lm/recovery/recoveryService.js"), "utf8");
  assert.equal(/alreadyDone/.test(src), false);
});

// ---- route level -----------------------------------------------------------------------------------------------
test("HTTP: a temporary PDF failure answers 503 LMS_TEMPORARY and the report is generated later by itself", async () => {
  const s = await mk();
  let server;
  try {
    await approved(s);
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { _id: "tech-1", adminId: "admin-1", name: "Lab Tech", staffRole: "lab_technician", permissions: { laborders: { view: true, create: true, edit: true }, labreports: { view: true } } }; next(); });
    app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, config: { reportSettings: s.settings, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const restore = s.failNext(s.files, "put", busy());
    const res = await fetch(`${base}/lms/orders/tx-1/lines/1/report/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    restore();
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, "LMS_TEMPORARY"); assert.match(body.message, /retrying automatically/);
    s.advance(10000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "generated");
    const again = await fetch(`${base}/lms/orders/tx-1/lines/1/report/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(again.status, 409, "already generated: no duplicate");
  } finally { if (server) await new Promise((r) => server.close(r)); await s.cleanup(); }
});
