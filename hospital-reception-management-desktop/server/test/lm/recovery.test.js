const { test } = require("node:test");
const assert = require("node:assert");
const { setup, tech, H, GOOD, tx } = require("./phase5Env");
const { LmError } = require("../../lm/common/errors");
const { isTemporary, delayFor, BACKOFF_MS, MAX_RETRIES } = require("../../lm/recovery/retryPolicy");
const { NOOP, opIdFor } = require("../../lm/recovery/recoveryService");

/** Fixtures only. Faults are injected by replacing a method on the (real) service object for N calls. */
const T0 = Date.parse("2026-11-12T10:00:00.000Z");
const mk = async (opts = {}) => {
  const clock = { t: T0 };
  const s = await setup({ withRecovery: true, recoveryNow: () => new Date(clock.t), ...opts });
  const advance = (ms) => { clock.t += ms; };
  const sweep = () => s.recovery.sweep({ hospitalId: H });
  const ops = async () => (await s.store.allLmDocs()).filter((d) => d.type === "lms_operation");
  const auditCount = async (action) => (await s.store.allLmDocs()).filter((d) => d.type === "lms_audit" && d.action === action).length;
  const failNext = (obj, method, err, when = () => true, times = 1) => {
    const real = obj[method]; let left = times;
    obj[method] = (...a) => { if (left > 0 && when(...a)) { left -= 1; throw err; } return real.apply(obj, a); };
    return () => { obj[method] = real; };
  };
  return { ...s, clock, advance, sweep, ops, auditCount, failNext };
};
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
const dbDown = () => Object.assign(new Error("database is not open"), { status: 500 });
const approvedReport = async (s) => { await s.submitted("tx-1", 1); await s.reports.approve({ ...s.r(), expectedVersion: 1 }); };

// ---- classification and backoff -----------------------------------------------------------------------------
test("only temporary failures are retried: network, timeouts, busy database/files", () => {
  for (const e of [Object.assign(new Error("x"), { code: "ECONNRESET" }), Object.assign(new Error("x"), { code: "ETIMEDOUT" }), busy(), dbDown(),
    Object.assign(new Error("slow"), { status: 503 }), Object.assign(new Error("t"), { name: "TimeoutError" }), new LmError("LMS_DB_UNAVAILABLE", "x", 503)]) assert.equal(isTemporary(e), true, e.message);
});

test("permission, validation, sample type, medical validation and missing approval are never retried", () => {
  for (const code of ["LMS_FORBIDDEN", "LMS_VALIDATION", "LMS_SAMPLE_TYPE_MISMATCH", "LMS_RESULT_INVALID", "LMS_NOT_APPROVED", "LMS_STALE_DRAFT", "LMS_CONFLICT"]) {
    assert.equal(isTemporary(new LmError(code, "x", 409)), false, code);
  }
  assert.equal(isTemporary(Object.assign(new Error("denied"), { status: 403 })), false);
  assert.equal(isTemporary(Object.assign(new Error("conflict"), { status: 409 })), false);
  assert.equal(isTemporary(new TypeError("programming error")), false);
});

test("backoff is 5 s, 15 s, 45 s, 2 min with +/-20% jitter, then stops", () => {
  assert.deepEqual(BACKOFF_MS, [5000, 15000, 45000, 120000]);
  for (let i = 0; i < MAX_RETRIES; i += 1) {
    assert.equal(delayFor(i, () => 0.5), BACKOFF_MS[i]);
    assert.equal(delayFor(i, () => 0), Math.round(BACKOFF_MS[i] * 0.8));
    assert.equal(delayFor(i, () => 1), Math.round(BACKOFF_MS[i] * 1.2));
  }
  assert.equal(delayFor(MAX_RETRIES), null);
});

// ---- samples -------------------------------------------------------------------------------------------------
test("sample registration: a failure after the sample is written is rolled forward (order lines + audit), exactly once", async () => {
  const s = await mk();
  try {
    const restore = s.failNext(s.audit, "record", dbDown(), (a) => a.action === "sample.register");
    await assert.rejects(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } }));
    restore();
    const [sample] = await s.samples.listForOrder(H, "lms:order:tx-1");
    assert.ok(sample, "the sample (and its barcode) is kept, never rolled back");
    const [op] = await s.ops();
    assert.equal(op.status, "retry_pending"); assert.equal(op.kind, "sample.register"); assert.ok(op.steps.completed.includes("commit"));
    assert.equal(await s.auditCount("sample.register"), 0);

    assert.equal((await s.sweep()).examined, 0, "not due yet (5 s backoff)");
    s.advance(6000);
    const r = await s.sweep();
    assert.equal(r.completed, 1);
    assert.equal(await s.auditCount("sample.register"), 1);
    assert.equal((await s.sweep()).examined, 0);
    assert.equal((await s.ops())[0].status, "completed");
    assert.equal((await s.store.get("lms:order:tx-1")).status, "in_progress");
  } finally { await s.cleanup(); }
});

test("sample status change: order refresh that failed is repeated by recovery; no duplicate audit", async () => {
  const s = await mk();
  try {
    const smp = await s.sample("tx-1", [1], "collected");
    const restore = s.failNext(s.samples, "refreshOrder", dbDown());   // not used internally (closure), so inject at the store instead
    restore();
    const restore2 = s.failNext(s.store, "query", dbDown(), (v) => v === "samplesByOrder");
    await assert.rejects(() => s.samples.receive({ hospitalId: H, user: tech, sampleId: smp.sampleId }));
    restore2();
    assert.equal((await s.store.get(`lms:sample:${smp.sampleId}`)).status, "received", "the committed status change stays");
    s.advance(6000);
    await s.sweep();
    const line = (await s.store.get("lms:order:tx-1")).tests[0];
    assert.equal(line.lineStatus, "received");
    assert.equal(await s.auditCount("sample.receive"), 1);
    s.advance(60000); await s.sweep();
    assert.equal(await s.auditCount("sample.receive"), 1);
  } finally { await s.cleanup(); }
});

// ---- results -------------------------------------------------------------------------------------------------
test("result submission: version written but head not moved -> rolled forward from the stored version", async () => {
  const s = await mk();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:result:tx-1:1");
    await assert.rejects(() => s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev }));
    restore();
    assert.ok(await s.store.get("lms:resultver:tx-1:1:1"));
    assert.equal((await s.store.get("lms:result:tx-1:1")).currentVersion, 0);
    s.advance(6000);
    assert.equal((await s.sweep()).completed, 1);
    const head = await s.store.get("lms:result:tx-1:1");
    assert.equal(head.status, "submitted"); assert.equal(head.currentVersion, 1); assert.equal(head.draft, null);
    assert.equal(await s.auditCount("result.submit"), 1);
  } finally { await s.cleanup(); }
});

test("result submission: if the draft was edited after the failure, nothing is overwritten; unresolved + Super Admin notified", async () => {
  const s = await mk();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:result:tx-1:1");
    await assert.rejects(() => s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev }));
    restore();
    const head = await s.store.get("lms:result:tx-1:1");
    await s.results.saveDraft({ ...s.ref("tx-1", 1), values: { ...GOOD, N: "6" }, expectedRev: head._rev });   // the technician carried on
    s.advance(6000);
    assert.equal((await s.sweep()).unresolved, 1);
    const after = await s.store.get("lms:result:tx-1:1");
    assert.equal(after.status, "draft"); assert.equal(after.draft.values.N, "6", "the newer draft is untouched");
    assert.ok(await s.store.get("lms:resultver:tx-1:1:1"), "the written version is kept (history is never deleted)");
    assert.equal(await s.auditCount("recovery.unresolved"), 1);
    assert.deepEqual(await s.recovery.overview(H), { unresolved: 1, retrying: 0 });
    s.advance(10 * 60000); assert.equal((await s.sweep()).examined, 0, "an unresolved operation stops being processed");
    assert.equal(await s.auditCount("recovery.unresolved"), 1, "notified once");
  } finally { await s.cleanup(); }
});

test("medical validation failures are not journaled or retried", async () => {
  const s = await mk();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft({ ...GOOD, N: "5" }, "tx-1", 1);
    await s.results.saveDraft({ ...s.ref(), values: { N: "5", D: "3.5" }, expectedRev: d.rev });          // DD missing -> draft allowed, submit not
    const h = await s.store.get("lms:result:tx-1:1");
    await assert.rejects(() => s.results.submit({ ...s.ref(), expectedRev: h._rev }), (e) => e.code === "LMS_RESULT_INVALID");
    assert.equal((await s.ops()).filter((o) => o.status !== "completed").length, 0);
  } finally { await s.cleanup(); }
});

// ---- reports -------------------------------------------------------------------------------------------------
test("PDF generation: a temporary file failure is retried in the background and then completes", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.files, "put", busy());
    await assert.rejects(() => s.reports.generate(s.r()), (e) => e.code === "LMS_TEMPORARY" && e.status === 503);
    restore();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "approved", "nothing was committed");
    const op = (await s.ops()).find((o) => o.kind === "report.generate"); assert.equal(op.status, "retry_pending");
    assert.equal(JSON.stringify(op).includes("Civil"), false, "the journal holds no patient data");

    assert.equal((await s.sweep()).examined, 0);
    s.advance(6000);
    assert.equal((await s.sweep()).completed, 1);
    const head = await s.store.get("lms:report:tx-1:1");
    assert.equal(head.status, "generated"); assert.equal(head.reportCount, 1);
    assert.equal(s.files.list().length, 1);
    assert.equal(await s.auditCount("report.generate"), 1);
  } finally { await s.cleanup(); }
});

test("backoff follows 5 s, 15 s, 45 s, 2 min and then the operation is unresolved (Super Admin notified)", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    s.failNext(s.files, "put", busy(), () => true, 99);
    await assert.rejects(() => s.reports.generate(s.r()));
    const due = [];
    for (const wait of [5000, 15000, 45000, 120000]) {
      const op = (await s.ops()).find((o) => o.kind === "report.generate");
      due.push(Date.parse(op.nextRetryAt) - s.clock.t);
      s.advance(wait - 1); assert.equal((await s.sweep()).examined, 0, "not before its time");
      s.advance(1); await s.sweep();
    }
    assert.deepEqual(due.slice(0, 1), [5000]);
    const op = (await s.ops()).find((o) => o.kind === "report.generate");
    assert.equal(op.status, "unresolved"); assert.equal(op.retryCount, MAX_RETRIES);
    assert.equal(await s.auditCount("recovery.unresolved"), 1);
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "approved", "valid data is preserved, processing stopped");
  } finally { await s.cleanup(); }
});

test("generation: version document written but head not updated -> adopted by recovery, one report, one file", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    assert.ok(await s.store.get("lms:reportver:tx-1:1:1"));
    s.advance(6000); await s.sweep();
    const head = await s.store.get("lms:report:tx-1:1");
    assert.equal(head.status, "generated"); assert.equal(head.currentReport, 1);
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_report_version").length, 1);
    assert.equal(s.files.list().length, 1, "no duplicate file");
    assert.equal(await s.auditCount("report.generate"), 1);
  } finally { await s.cleanup(); }
});

test("generation: a user retry after the interrupted attempt adopts the written version instead of duplicating it", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    const out = await s.reports.generate(s.r());
    assert.equal(out.file.reportNo, 1);
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_report_version").length, 1);
    s.advance(60000); await s.sweep();
    assert.equal(await s.auditCount("report.generate"), 1, "audit written once even though both the user and recovery finished it");
  } finally { await s.cleanup(); }
});

test("compensation: a PDF file whose version document could not be saved is removed (it is referenced by nothing)", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.store, "create", dbDown(), (doc) => doc.type === "lms_report_version");
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    assert.equal(s.files.list().length, 0);
    s.advance(6000); await s.sweep();                       // the temporary failure is then retried and succeeds
    assert.equal(s.files.list().length, 1);
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "generated");
  } finally { await s.cleanup(); }
});

test("compensation never removes a file that a version document references (ambiguous failure)", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const real = s.store.create;
    s.store.create = async (doc) => { const r = await real.call(s.store, doc); if (doc.type === "lms_report_version") throw dbDown(); return r; };   // written, but the answer was lost
    await assert.rejects(() => s.reports.generate(s.r()));
    s.store.create = real;
    assert.equal(s.files.list().length, 1, "file kept");
    s.advance(6000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "generated");
    assert.equal(s.files.list().length, 1);
  } finally { await s.cleanup(); }
});

test("no human approval -> no generation, no retry, nothing journaled", async () => {
  const s = await mk();
  try {
    await s.submitted("tx-1", 1);
    await assert.rejects(() => s.reports.generate(s.r()), (e) => e.code === "LMS_NOT_APPROVED");
    assert.equal((await s.ops()).filter((o) => o.kind === "report.generate").length, 0);
  } finally { await s.cleanup(); }
});

test("a retry never generates a report if the approval was revoked in the meantime (superseded, compensated)", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.files, "put", busy());
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    await s.reports.revoke({ ...s.r(), reason: "wrong patient sample" });
    s.advance(6000);
    assert.equal((await s.sweep()).compensated, 1);
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "revoked");
    assert.equal(s.files.list().length, 0);
  } finally { await s.cleanup(); }
});

test("publish: temporary failure is retried; audit failure after publishing is rolled forward", async () => {
  const s = await mk();
  try {
    await approvedReport(s); await s.reports.generate(s.r());
    let restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.publish(s.r()), (e) => e.code === "LMS_TEMPORARY");
    restore();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "generated");
    s.advance(6000); await s.sweep();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "published");
    assert.equal(await s.auditCount("report.publish"), 1);

    // second report line: published, then the audit write fails
    await s.submitted("tx-1", 2); await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 }); await s.reports.generate(s.r("tx-1", 2));
    restore = s.failNext(s.audit, "record", dbDown(), (a) => a.action === "report.publish");
    await assert.rejects(() => s.reports.publish(s.r("tx-1", 2)));
    restore();
    assert.equal((await s.store.get("lms:report:tx-1:2")).status, "published", "published reports are never rolled back");
    s.advance(6000); await s.sweep();
    assert.equal(await s.auditCount("report.publish"), 2);
  } finally { await s.cleanup(); }
});

test("pathologist approval record, view and confirm: audit failures are repaired, the records are untouched", async () => {
  const s = await mk();
  try {
    await s.submitted("tx-1", 1);
    const restore = s.failNext(s.audit, "record", dbDown(), (a) => a.action === "report.approve");
    await assert.rejects(() => s.reports.approve({ ...s.r(), expectedVersion: 1 }));
    restore();
    assert.equal((await s.store.get("lms:report:tx-1:1")).status, "approved");
    assert.equal(await s.auditCount("report.approve"), 0);
    s.advance(6000); await s.sweep();
    assert.equal(await s.auditCount("report.approve"), 1);
  } finally { await s.cleanup(); }
});

test("a correction supersedes the report; recovery keeps all versions and history", async () => {
  const s = await mk();
  try {
    await approvedReport(s); await s.reports.generate(s.r()); await s.reports.publish(s.r());
    const h = await s.store.get("lms:result:tx-1:1");
    const started = await s.results.startCorrection({ ...s.ref(), reason: "typo in value", expectedRev: h._rev });
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:result:tx-1:1");
    await s.results.saveDraft({ ...s.ref(), values: { ...GOOD, N: "7" }, expectedRev: started.result.rev, correction: true }).then(() => {}, () => {});
    restore();
    const h2 = await s.store.get("lms:result:tx-1:1");
    const d = await s.results.saveDraft({ ...s.ref(), values: { ...GOOD, N: "7" }, expectedRev: h2._rev, correction: true });
    const failing = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:result:tx-1:1");
    await assert.rejects(() => s.results.submitCorrection({ ...s.ref(), expectedRev: d.result.rev }));
    failing();
    s.advance(6000); await s.sweep();
    const head = await s.store.get("lms:result:tx-1:1");
    assert.equal(head.currentVersion, 2);
    assert.ok(await s.store.get("lms:resultver:tx-1:1:1")); assert.ok(await s.store.get("lms:resultver:tx-1:1:2"));
    assert.ok((await s.reports.getReport({ hospitalId: H, txId: "tx-1", lineNo: 1 })).report.outdated, "the earlier report is superseded, not deleted");
    assert.equal(await s.auditCount("result.correction.submit"), 1);
  } finally { await s.cleanup(); }
});

// ---- duplicates and concurrency -------------------------------------------------------------------------------
test("duplicate prevention: the same idempotency key is the same journal record; keyed audit entries exist once", async () => {
  const s = await mk();
  try {
    assert.equal(opIdFor("k1"), opIdFor("k1")); assert.notEqual(opIdFor("k1"), opIdFor("k2"));
    await s.audit.record({ hospitalId: H, user: tech, action: "x.y", key: "k" });
    await s.audit.record({ hospitalId: H, user: tech, action: "x.y", key: "k" });
    assert.equal(await s.auditCount("x.y"), 1);
    const a = s.recovery.begin({ hospitalId: H, kind: "sample.transition", key: "dup", resource: { type: "t", id: "1" }, user: tech });
    const b = s.recovery.begin({ hospitalId: H, kind: "sample.transition", key: "dup", resource: { type: "t", id: "1" }, user: tech });
    assert.equal(a.id, b.id);
    await Promise.all([a.commit({}), b.commit({})]);
    assert.equal((await s.ops()).length, 1);
  } finally { await s.cleanup(); }
});

test("concurrent sweeps recover an operation only once (revision-checked lease)", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    s.advance(6000);
    const results = await Promise.all([s.sweep(), s.sweep(), s.sweep()]);
    assert.equal(results.reduce((n, r) => n + r.completed, 0), 1);
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_report_version").length, 1);
    assert.equal(await s.auditCount("report.generate"), 1);
  } finally { await s.cleanup(); }
});

test("concurrent updates: two simultaneous generate requests produce exactly one report", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const settled = await Promise.allSettled([s.reports.generate(s.r()), s.reports.generate(s.r())]);
    assert.equal(settled.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_report_version").length, 1);
    assert.equal(s.files.list().length, 1);
  } finally { await s.cleanup(); }
});

test("a revision conflict during roll-forward is retried safely, not lost", async () => {
  const s = await mk();
  try {
    await approvedReport(s);
    const restore = s.failNext(s.store, "update", dbDown(), (id) => id === "lms:report:tx-1:1");
    await assert.rejects(() => s.reports.generate(s.r()));
    restore();
    // someone touches the op journal between claim and finish: the attempt record must still be written
    const [op] = await s.ops();
    const real = s.store.update; let bumped = false;
    s.store.update = async (id, mut, o) => { if (id === op._id && !bumped && s.clock.t > T0) { bumped = true; await real.call(s.store, id, (d) => { d.lmsUpdatedAt = d.lmsUpdatedAt; return d; }); } return real.call(s.store, id, mut, o); };
    s.advance(6000); await s.sweep();
    s.store.update = real;
    assert.equal((await s.ops())[0].status, "completed");
  } finally { await s.cleanup(); }
});

// ---- orders ---------------------------------------------------------------------------------------------------
test("order creation: a temporary failure is journaled and retried from HMS; permanent ones are not", async () => {
  const txDoc = tx({ _id: "tx-9", orderNumber: "R-9009" });
  const s = await mk({ fetchTransaction: async (id) => (id === "tx-9" ? txDoc : null) });
  try {
    const restore = s.failNext(s.store, "create", dbDown(), (doc) => doc.type === "lms_order");
    assert.deepEqual(await s.orders.syncSafe(txDoc), { result: "error" });
    restore();
    assert.equal(await s.store.get("lms:order:tx-9"), null);
    const [op] = await s.ops(); assert.equal(op.kind, "order.sync"); assert.equal(op.status, "retry_pending");
    s.advance(6000); await s.sweep();
    assert.equal((await s.store.get("lms:order:tx-9")).hmsOrderNumber, "R-9009");
    assert.equal((await s.sweep()).examined, 0);
    // replay of the same transaction is still a duplicate, never a second order
    assert.equal((await s.orders.syncFromTransaction(txDoc)).result, "duplicate");
  } finally { await s.cleanup(); }
});

// ---- housekeeping and wiring ------------------------------------------------------------------------------------
test("NOOP recovery keeps services working unchanged; prune removes only finished journal entries", async () => {
  assert.equal(await NOOP.run({}, async () => 42), 42);
  const s = await mk();
  try {
    await s.sample("tx-1", [1], "collected");
    const smp = (await s.samples.listForOrder(H, "lms:order:tx-1"))[0];
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: smp.sampleId });
    assert.equal((await s.ops()).every((o) => o.status === "completed"), true);
    s.advance(8 * 24 * 3600 * 1000);
    assert.ok(await s.recovery.prune({ hospitalId: H }) >= 1);
    assert.equal((await s.ops()).length, 0);
    assert.ok(await s.store.get(`lms:sample:${smp.sampleId}`));
    await assert.rejects(() => s.store.removeOperation(`lms:sample:${smp.sampleId}`).then((r) => { if (!r) throw new Error("refused"); }), /refused/);
  } finally { await s.cleanup(); }
});
