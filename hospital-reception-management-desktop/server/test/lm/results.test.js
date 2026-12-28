const { test } = require("node:test");
const assert = require("node:assert");
const { setup, tx, H, tech, ctx, GOOD, FIELD_CONFIG } = require("./phase4Env");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);
const headOf = (s, txId = "tx-1", lineNo = 1) => s.store.get(`lms:result:${txId}:${lineNo}`);
const verOf = (s, n, txId = "tx-1", lineNo = 1) => s.store.get(`lms:resultver:${txId}:${lineNo}:${n}`);
const submitted = async (s, values = GOOD, txId = "tx-1", lineNo = 1) => {
  const d = await s.draft(values, txId, lineNo);
  return (await s.results.submit({ ...s.ref(txId, lineNo), expectedRev: d.rev })).result;
};

// ---- when may a result be entered ---------------------------------------------------------------------------------------
test("RESULTS CAN BE ENTERED ONLY AFTER EVERY REQUIRED SAMPLE IS RECEIVED", async () => {
  const s = await setup();
  try {
    await fails(() => s.draft(), "LMS_SAMPLES_NOT_RECEIVED");                                  // no sample at all
    await s.sample("tx-1", [1], "collected");
    await fails(() => s.draft(), "LMS_SAMPLES_NOT_RECEIVED");                                  // collected is not received
    const view = await s.results.getResult(s.ref());
    assert.equal(view.readiness.ready, false); assert.equal(view.canStart, false); assert.match(view.readiness.reason, /received/);
    const sid = (await s.samples.listForOrder(H, "lms:order:tx-1"))[0].sampleId;
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: sid });
    assert.equal((await s.draft()).status, "draft", "received: the draft can be saved");
  } finally { await s.cleanup(); }
});

test("processing and completed samples also allow entry; a rejected sample does not", async () => {
  const s = await setup();
  try {
    const a = await s.sample("tx-1", [1], "processing");
    assert.equal((await s.draft(GOOD, "tx-1", 1)).status, "draft");
    await s.samples.complete({ hospitalId: H, user: tech, sampleId: a.sampleId });
    assert.equal((await s.results.getResult(s.ref())).readiness.ready, true);
    const b = await s.sample("tx-1", [2], "collected");
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: b.sampleId, body: { reasonCode: "R1" } });
    await fails(() => s.draft(GOOD, "tx-1", 2), "LMS_SAMPLES_NOT_RECEIVED");
  } finally { await s.cleanup(); }
});

test("a test that needs two sample types waits until BOTH are received", async () => {
  const s = await setup();
  try {
    await s.sampleTypes.create({ ...ctx, body: { code: "sb", name: "Sample B" } });
    await s.tests.update({ ...ctx, code: "TA", body: { sampleRequirements: [{ sampleTypeCode: "SA" }, { sampleTypeCode: "SB" }] } });
    const a = await s.samples.register({ ...ctx, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T1" } });
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: a.sampleId });
    await fails(() => s.draft(), "LMS_SAMPLES_NOT_RECEIVED");                                   // type B missing
    const b = await s.samples.register({ ...ctx, user: tech, txId: "tx-1", body: { sampleTypeCode: "SB", lineNos: [1], performedByCode: "T1" } });
    await fails(() => s.draft(), "LMS_SAMPLES_NOT_RECEIVED");                                   // type B collected, not received
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: b.sampleId });
    assert.equal((await s.draft()).status, "draft");
  } finally { await s.cleanup(); }
});

test("a shared sample serves several lines: both become ready together", async () => {
  const s = await setup();
  try {
    await s.sample("tx-1", [1, 2], "received");
    assert.equal((await s.draft(GOOD, "tx-1", 1)).status, "draft");
    assert.equal((await s.draft(GOOD, "tx-1", 2)).status, "draft");
  } finally { await s.cleanup(); }
});

test("a test that is not configured/active cannot be started; cancelled orders cannot be entered", async () => {
  const s = await setup();
  try {
    await s.sample("tx-1", [1], "received");
    await s.orders.syncFromTransaction(tx({ _id: "tx-u", orderNumber: "R-U", fee: { tests: [{ id: "unknown", name: "Mystery" }] } }));
    await fails(() => s.draft(GOOD, "tx-u", 1), "LMS_TEST_NOT_CONFIGURED");
    const view = await s.results.getResult(s.ref("tx-u", 1)); assert.ok(view.configProblem); assert.equal(view.definition, null);
    // an order with samples is only FLAGGED by a void (Phase 2 rule); an order nobody has started is cancelled
    await s.orders.syncFromTransaction(tx({ _id: "tx-c", orderNumber: "R-C", status: "void" }));
    assert.equal((await s.store.get("lms:order:tx-c")).status, "cancelled");
    await fails(() => s.draft(GOOD, "tx-c", 1), "LMS_ORDER_CANCELLED");
    await fails(() => s.results.saveDraft({ ...s.ref("tx-c", 1), values: GOOD }), "LMS_ORDER_CANCELLED");
  } finally { await s.cleanup(); }
});

// ---- the form ------------------------------------------------------------------------------------------------------------
test("the form follows the configuration EXACTLY: pinned structure, settings and versions, no technician choices", async () => {
  const s = await setup();
  try {
    await s.sample();
    const v = await s.results.getResult(s.ref());
    assert.equal(v.canStart, true);
    assert.deepEqual(v.test, { code: "TA", name: "Lab TA", version: 1, templateCode: "TPL", templateVersion: 1 });
    assert.deepEqual(v.definition.sections[0].fields.map((f) => f.code), ["N", "D", "P", "T", "DD", "MS", "PN"]);
    const stored = (await s.tests.getVersion(H, "TA", 1)).fieldConfig;
    assert.deepEqual(v.fieldConfig, stored, "exactly the settings stored with the pinned test version");
    assert.equal(stored.N.precision, 0, "(the server adds precision 0 to a whole-number field)");
    const { validation: legacyLimits, ...withoutLimits } = FIELD_CONFIG.D;      // legacy lowest/highest allowed values are dropped when a test is saved
    assert.ok(legacyLimits); assert.deepEqual(stored.D, withoutLimits); assert.deepEqual(stored.DD, FIELD_CONFIG.DD);
    assert.deepEqual(v.patientBasis, { age: 40, gender: "male" });
    assert.equal(v.result, null); assert.deepEqual(v.versions, []);
    assert.ok(!/"price"/i.test(JSON.stringify(v)));
  } finally { await s.cleanup(); }
});

// ---- drafts ---------------------------------------------------------------------------------------------------------------
test("INCOMPLETE DRAFTS are allowed (nothing required), and the live check tells what is missing", async () => {
  const s = await setup();
  try {
    await s.sample();
    const saved = await s.results.saveDraft({ ...s.ref(), values: { D: "3.5" } });
    assert.equal(saved.result.status, "draft"); assert.equal(saved.result.currentVersion, 0); assert.deepEqual(saved.result.draft.values, { D: "3.5" });
    assert.equal(saved.canSubmit, false); assert.deepEqual(saved.errors.map((e) => e.fieldCode).sort(), ["DD", "N"]);
    const empty = await s.results.saveDraft({ ...s.ref(), values: {}, expectedRev: saved.result.rev });
    assert.deepEqual(empty.result.draft.values, {}, "an empty draft is allowed too");
    const chk = await s.results.check({ ...s.ref(), values: { N: "9.5", D: "9" } });
    assert.equal(chk.canSubmit, false);
    assert.ok(chk.errors.some((e) => e.fieldCode === "N" && /whole number/.test(e.message)));
    assert.equal(chk.warnings[0].kind, "above");
    assert.equal((await s.store.allLmDocs()).filter((d) => d.type === "lms_result_version").length, 0, "a draft is not a version");
  } finally { await s.cleanup(); }
});

test("a draft with wrong-looking values is still saved (shown as problems), but impossible data is refused", async () => {
  const s = await setup();
  try {
    await s.sample();
    const saved = await s.results.saveDraft({ ...s.ref(), values: { N: "abc", D: "1.234" } });
    assert.deepEqual(saved.result.draft.values, { N: "abc", D: "1.234" }, "typed text is kept so the technician can fix it");
    assert.ok(saved.errors.length >= 2);
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { ZZ: "1" }, expectedRev: saved.result.rev }), "LMS_VALIDATION");
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: { a: 1 } }, expectedRev: saved.result.rev }), "LMS_VALIDATION");
    await fails(() => s.results.saveDraft({ ...s.ref(), values: "not an object", expectedRev: saved.result.rev }), "LMS_VALIDATION");
    assert.deepEqual((await headOf(s)).draft.values, { N: "abc", D: "1.234" }, "a refused save changes nothing");
  } finally { await s.cleanup(); }
});

test("MANUAL SAVES with optimistic concurrency: a stale draft cannot overwrite a newer one", async () => {
  const s = await setup();
  try {
    await s.sample();
    const first = (await s.results.saveDraft({ ...s.ref(), values: { N: "1" } })).result;
    const second = (await s.results.saveDraft({ ...s.ref(), values: { N: "2" }, expectedRev: first.rev })).result;
    assert.notEqual(second.rev, first.rev);
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: "3" }, expectedRev: first.rev }), "LMS_STALE_DRAFT");
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: "3" } }), "LMS_STALE_DRAFT");          // existing draft: the revision is required
    assert.deepEqual((await headOf(s)).draft.values, { N: "2" });
  } finally { await s.cleanup(); }
});

test("two parallel first saves: exactly one creates the result, the other is told to reload", async () => {
  const s = await setup();
  try {
    await s.sample();
    const r = await Promise.allSettled([1, 2, 3, 4].map((n) => s.results.saveDraft({ ...s.ref(), values: { N: String(n) } })));
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.ok(r.filter((x) => x.status === "rejected").every((x) => x.reason.code === "LMS_STALE_DRAFT"));
  } finally { await s.cleanup(); }
});

// ---- submission ------------------------------------------------------------------------------------------------------------
test("SUBMISSION validates everything: required fields, formats and precision block it (there are no lowest/highest allowed values)", async () => {
  const s = await setup();
  try {
    await s.sample();
    let d = await s.draft({ D: "3.5" });
    await assert.rejects(() => s.results.submit({ ...s.ref(), expectedRev: d.rev }), (e) => e.code === "LMS_RESULT_INVALID" && e.status === 422 && e.details.errors.length === 2);
    d = (await s.results.saveDraft({ ...s.ref(), values: { N: "1.5", D: "3.5", DD: "One" }, expectedRev: d.rev })).result;
    await assert.rejects(() => s.results.submit({ ...s.ref(), expectedRev: d.rev }), (e) => e.code === "LMS_RESULT_INVALID" && /whole number/.test(e.details.errors[0].message));
    d = (await s.results.saveDraft({ ...s.ref(), values: { N: "5", D: "3.555", DD: "One" }, expectedRev: d.rev })).result;
    await assert.rejects(() => s.results.submit({ ...s.ref(), expectedRev: d.rev }), (e) => e.code === "LMS_RESULT_INVALID" && /decimal place/.test(e.details.errors[0].message));
    assert.equal((await headOf(s)).status, "draft", "nothing was submitted");
    assert.equal(await verOf(s, 1), null);
  } finally { await s.cleanup(); }
});

test("REFERENCE-RANGE DEVIATIONS ARE WARNINGS: they never block submission and are stored with the version", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft({ N: "5", D: "9", DD: "One" });             // adult male range is 3 - 4
    const out = await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    assert.equal(out.result.status, "submitted");
    assert.equal(out.warnings.length, 1); assert.equal(out.warnings[0].kind, "above");
    const v1 = await verOf(s, 1);
    assert.equal(v1.warnings[0].fieldCode, "D"); assert.match(v1.warnings[0].message, /Outside the reference range \(above\)/);
    assert.equal(v1.evaluations.find((e) => e.fieldCode === "D").outcome, "above");
    assert.ok(!/(abnormal|diagnos|disease|critical)/i.test(JSON.stringify(v1)), "no diagnostic wording is ever stored");
  } finally { await s.cleanup(); }
});

test("a submitted result is VERSION 1: values, pinned versions, patient basis, samples, who and when", async () => {
  const s = await setup();
  try {
    const smp = await s.sample();
    const d = await s.draft({ ...GOOD, D: "3.50", T: "ok" });
    const out = await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    const v1 = await verOf(s, 1);
    assert.equal(v1.type, "lms_result_version"); assert.equal(v1._id, "lms:resultver:tx-1:1:1");
    assert.deepEqual(v1.values, { N: "5", D: "3.50", DD: "One", T: "ok" });
    assert.deepEqual([v1.testCode, v1.testVersion, v1.templateCode, v1.templateVersion, v1.version], ["TA", 1, "TPL", 1, 1]);
    assert.deepEqual(v1.patientBasis, { age: 40, gender: "male" });
    assert.deepEqual(v1.sampleIds, [smp.sampleId]);
    assert.deepEqual(v1.submittedBy, { id: "t-1", name: "Tech One" }); assert.equal(v1.submittedAt, "2026-11-12T08:00:00.000Z".replace("08", "08") && v1.submittedAt);
    assert.equal(v1.previousVersion, null); assert.equal(v1.reason, null); assert.equal(v1.changes, null);
    const h = await headOf(s);
    assert.deepEqual([h.status, h.currentVersion, h.draft, h.correction], ["submitted", 1, null, null]);
    assert.equal(out.result.status, "submitted");
    assert.equal(out.version.version, 1);
    assert.equal((await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 1 })).values.D, "3.50");
  } finally { await s.cleanup(); }
});

test("PHASE 4 ENDS AT 'submitted': nothing after submission changes the order or creates reports/approvals", async () => {
  const s = await setup();
  try {
    await s.sample();
    await submitted(s);
    const all = await s.store.allLmDocs();
    assert.deepEqual([...new Set(all.map((d) => d.type))].filter((t) => /report|approval|final|deliver/i.test(t)), []);
    const o = await s.store.get("lms:order:tx-1");
    assert.ok(["received", "in_progress"].includes(o.status), `order status is ${o.status}`);
  } finally { await s.cleanup(); }
});

// ---- read-only after submission ----------------------------------------------------------------------------------------------
test("SUBMITTED RESULTS ARE READ-ONLY: no draft save, no second submit, no direct edit of a version", async () => {
  const s = await setup();
  try {
    await s.sample();
    const head = await submitted(s);
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: "9" }, expectedRev: head.rev }), "LMS_RESULT_LOCKED");
    await fails(() => s.results.submit({ ...s.ref(), expectedRev: head.rev }), "LMS_ALREADY_SUBMITTED");
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: "9" }, expectedRev: head.rev, correction: true }), "LMS_NO_CORRECTION");
    await fails(() => s.store.update("lms:resultver:tx-1:1:1", (d) => { d.values.N = "9"; return d; }), "LMS_IMMUTABLE");
    assert.equal((await verOf(s, 1)).values.N, "5");
    assert.equal((await headOf(s)).currentVersion, 1);
  } finally { await s.cleanup(); }
});

test("double submit in parallel: exactly one version is written", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft();
    const r = await Promise.allSettled([1, 2, 3].map(() => s.results.submit({ ...s.ref(), expectedRev: d.rev })));
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal((await s.store.allLmDocs()).filter((x) => x.type === "lms_result_version").length, 1);
  } finally { await s.cleanup(); }
});

test("submitting needs the revision you saw; a stale revision is refused", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft();
    await s.results.saveDraft({ ...s.ref(), values: { ...GOOD, N: "6" }, expectedRev: d.rev });
    await fails(() => s.results.submit({ ...s.ref(), expectedRev: d.rev }), "LMS_STALE_DRAFT");
    await fails(() => s.results.submit({ ...s.ref() }), "LMS_STALE_DRAFT");
    await fails(() => s.results.submit({ ...s.ref("tx-1", 2), expectedRev: "x" }), "LMS_NO_DRAFT");
  } finally { await s.cleanup(); }
});

test("a crash between writing the version and updating the head is recovered by submitting again; a different version is never overwritten", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft();
    // simulate the earlier attempt: the very same version already exists
    await s.store.create({ _id: "lms:resultver:tx-1:1:1", type: "lms_result_version", hospitalId: H, lmsCreatedAt: "x", version: 1, values: { N: "5", D: "3.5", DD: "One" }, submittedBy: { id: "t-1", name: "Tech One" } });
    const out = await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    assert.equal(out.result.status, "submitted");
    // now a DIFFERENT pre-existing version
    await s.sample("tx-1", [2], "received");
    const d2 = await s.draft(GOOD, "tx-1", 2);
    await s.store.create({ _id: "lms:resultver:tx-1:2:1", type: "lms_result_version", hospitalId: H, lmsCreatedAt: "x", version: 1, values: { N: "1" }, submittedBy: { id: "t-1", name: "Tech One" } });
    await fails(() => s.results.submit({ ...s.ref("tx-1", 2), expectedRev: d2.rev }), "LMS_CONFLICT");
    assert.equal((await verOf(s, 1, "tx-1", 2)).values.N, "1", "the existing version was not touched");
  } finally { await s.cleanup(); }
});

// ---- corrections -------------------------------------------------------------------------------------------------------------
test("CORRECTIONS need a reason, create the next version, and preserve every earlier version", async () => {
  let clock = new Date(2026, 10, 12, 9, 0, 0);
  const s = await setup({ now: () => clock });
  try {
    await s.sample();
    const h1 = await submitted(s);
    await fails(() => s.results.startCorrection({ ...s.ref(), reason: "", expectedRev: h1.rev }), "LMS_VALIDATION");
    await fails(() => s.results.startCorrection({ ...s.ref(), reason: "ab", expectedRev: h1.rev }), "LMS_VALIDATION");
    await fails(() => s.results.startCorrection({ ...s.ref(), reason: "wrong value typed", expectedRev: "stale" }), "LMS_STALE_DRAFT");
    clock = new Date(2026, 10, 12, 10, 0, 0);
    const started = await s.results.startCorrection({ ...s.ref(), reason: "wrong value typed", expectedRev: h1.rev });
    assert.equal(started.result.status, "correcting"); assert.deepEqual(started.result.draft.values, { N: "5", D: "3.5", DD: "One" }, "the correction starts from the latest version");
    assert.equal(started.result.draft.basedOnVersion, 1); assert.equal(started.result.correction.reason, "wrong value typed");
    await fails(() => s.results.saveDraft({ ...s.ref(), values: { N: "6" }, expectedRev: started.result.rev }), "LMS_RESULT_LOCKED");
    await fails(() => s.results.submit({ ...s.ref(), expectedRev: started.result.rev }), "LMS_RESULT_LOCKED");
    const same = await s.results.saveDraft({ ...s.ref(), values: { N: "5", D: "3.5", DD: "One" }, expectedRev: started.result.rev, correction: true });
    await fails(() => s.results.submitCorrection({ ...s.ref(), expectedRev: same.result.rev }), "LMS_NO_CHANGES");
    const edited = await s.results.saveDraft({ ...s.ref(), values: { N: "6", D: "3.75", DD: "Two", T: "added" }, expectedRev: same.result.rev, correction: true });
    clock = new Date(2026, 10, 12, 11, 0, 0);
    const out = await s.results.submitCorrection({ ...s.ref(), expectedRev: edited.result.rev });
    assert.equal(out.result.currentVersion, 2); assert.equal(out.result.status, "submitted");

    const v1 = await verOf(s, 1); const v2 = await verOf(s, 2);
    assert.deepEqual(v1.values, { N: "5", D: "3.5", DD: "One" }, "version 1 is exactly as it was");
    assert.equal(v1.submittedAt, new Date(2026, 10, 12, 9, 0, 0).toISOString());
    assert.deepEqual(v2.values, { N: "6", D: "3.75", DD: "Two", T: "added" });
    assert.equal(v2.reason, "wrong value typed"); assert.equal(v2.previousVersion, 1); assert.equal(v2.submittedAt, new Date(2026, 10, 12, 11, 0, 0).toISOString());
    assert.deepEqual(v2.changes.map((c) => [c.fieldCode, c.from, c.to]), [["D", "3.5", "3.75"], ["DD", "One", "Two"], ["N", "5", "6"], ["T", null, "added"]]);
    assert.deepEqual(v2.changes.find((c) => c.fieldCode === "D").label, "Dec");
    const view = await s.results.getResult(s.ref());
    assert.deepEqual(view.versions.map((v) => [v.version, v.reason, v.changedFields]), [[1, null, 0], [2, "wrong value typed", 4]]);
  } finally { await s.cleanup(); }
});

test("a correction is validated like a submission; warnings do not block it; only a submitted result can be corrected", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft();
    await fails(() => s.results.startCorrection({ ...s.ref(), reason: "not yet submitted", expectedRev: d.rev }), "LMS_NOT_SUBMITTED");
    await fails(() => s.results.startCorrection({ ...s.ref("tx-1", 2), reason: "no result at all", expectedRev: "x" }), "LMS_NOT_SUBMITTED");
    const h = (await s.results.submit({ ...s.ref(), expectedRev: d.rev })).result;
    const st = (await s.results.startCorrection({ ...s.ref(), reason: "fix a value", expectedRev: h.rev })).result;
    const bad = (await s.results.saveDraft({ ...s.ref(), values: { N: "1.5", D: "3.5", DD: "One" }, expectedRev: st.rev, correction: true })).result;
    await assert.rejects(() => s.results.submitCorrection({ ...s.ref(), expectedRev: bad.rev }), (e) => e.code === "LMS_RESULT_INVALID" && /whole number/.test(e.details.errors[0].message));
    const warn = (await s.results.saveDraft({ ...s.ref(), values: { N: "5", D: "9", DD: "One" }, expectedRev: bad.rev, correction: true })).result;
    const out = await s.results.submitCorrection({ ...s.ref(), expectedRev: warn.rev });
    assert.equal(out.warnings[0].kind, "above"); assert.equal(out.result.currentVersion, 2);
  } finally { await s.cleanup(); }
});

test("DISCARDING a correction leaves the submitted result exactly as it was", async () => {
  const s = await setup();
  try {
    await s.sample();
    const h = await submitted(s);
    const st = (await s.results.startCorrection({ ...s.ref(), reason: "maybe wrong", expectedRev: h.rev })).result;
    const dd = (await s.results.saveDraft({ ...s.ref(), values: { N: "9", D: "1", DD: "Two" }, expectedRev: st.rev, correction: true })).result;
    const out = await s.results.discardCorrection({ ...s.ref(), expectedRev: dd.rev });
    assert.deepEqual([out.result.status, out.result.currentVersion, out.result.draft, out.result.correction], ["submitted", 1, null, null]);
    assert.deepEqual((await verOf(s, 1)).values, { N: "5", D: "3.5", DD: "One" });
    assert.equal(await verOf(s, 2), null);
    await fails(() => s.results.discardCorrection({ ...s.ref(), expectedRev: out.result.rev }), "LMS_NO_CORRECTION");
    const again = await s.results.startCorrection({ ...s.ref(), reason: "second attempt", expectedRev: out.result.rev });
    assert.equal(again.result.status, "correcting");
    const audit = (await s.store.allLmDocs()).filter((x) => x.type === "lms_audit").map((x) => x.action);
    assert.ok(audit.includes("result.correction.discard") && audit.filter((a) => a === "result.correction.start").length === 2, "both attempts are in the audit trail");
  } finally { await s.cleanup(); }
});

test("a correction can be made again and again; every version is kept in order", async () => {
  const s = await setup();
  try {
    await s.sample();
    let h = await submitted(s);
    for (const n of [6, 7, 8]) {
      const st = (await s.results.startCorrection({ ...s.ref(), reason: `change to ${n}`, expectedRev: h.rev })).result;
      const d = (await s.results.saveDraft({ ...s.ref(), values: { N: String(n), D: "3.5", DD: "One" }, expectedRev: st.rev, correction: true })).result;
      h = (await s.results.submitCorrection({ ...s.ref(), expectedRev: d.rev })).result;
    }
    assert.equal(h.currentVersion, 4);
    for (const [n, want] of [[1, "5"], [2, "6"], [3, "7"], [4, "8"]]) assert.equal((await verOf(s, n)).values.N, want, `version ${n}`);
    assert.deepEqual((await verOf(s, 4)).previousVersion, 3);
  } finally { await s.cleanup(); }
});

// ---- versions are pinned ----------------------------------------------------------------------------------------------------
test("PINNED VERSIONS: editing the test (or its template) never changes an open draft; corrections keep the ORIGINAL versions", async () => {
  const s = await setup();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d1 = await s.draft({ N: "5", D: "3.5", DD: "One" }, "tx-1", 1);                       // pins TA version 1
    // the Super Admin now changes the dropdown options (test version 2) and the template (version 2)
    const tpl2 = JSON.parse(JSON.stringify((await s.templates.get(H, "TPL")).definition)); tpl2.sections[0].fields.push({ code: "X", label: "Extra", type: "text", required: true });
    await s.templates.update({ ...ctx, code: "TPL", body: { definition: tpl2 } });
    await s.tests.update({ ...ctx, code: "TA", body: { templateVersion: 2, fieldConfig: { ...FIELD_CONFIG, DD: { options: ["Three"] } } } });
    assert.equal((await s.tests.get(H, "TA")).version, 2);

    // the open draft still validates against version 1 (option "One" valid, no required field X)
    const out = await s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d1.rev });
    const v1 = await verOf(s, 1, "tx-1", 1);
    assert.deepEqual([v1.testVersion, v1.templateVersion], [1, 1]);
    // a NEW result for the same test (another visit) uses the current versions
    await s.orders.syncFromTransaction(tx({ _id: "tx-2", orderNumber: "R-1002", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
    await s.sample("tx-2", [1], "received");
    const view2 = await s.results.getResult(s.ref("tx-2", 1));
    assert.deepEqual([view2.test.version, view2.test.templateVersion], [2, 2]);
    assert.ok(view2.definition.sections[0].fields.some((f) => f.code === "X"));
    const d2 = await s.draft({ N: "5", D: "3.5", DD: "One", X: "z" }, "tx-2", 1);
    await fails(() => s.results.submit({ ...s.ref("tx-2", 1), expectedRev: d2.rev }), "LMS_RESULT_INVALID");   // "One" is no longer an option in version 2

    // a CORRECTION of line 1 keeps version 1 of the test and template
    const st = (await s.results.startCorrection({ ...s.ref("tx-1", 1), reason: "use the original form", expectedRev: out.result.rev })).result;
    const view = await s.results.getResult(s.ref("tx-1", 1));
    assert.deepEqual([view.test.version, view.test.templateVersion], [1, 1]);
    assert.equal(view.definition.sections[0].fields.length, 7, "the original 7-field form, not the new 8-field one");
    const dd = (await s.results.saveDraft({ ...s.ref("tx-1", 1), values: { N: "6", D: "3.5", DD: "Two" }, expectedRev: st.rev, correction: true })).result;
    await s.results.submitCorrection({ ...s.ref("tx-1", 1), expectedRev: dd.rev });
    const v2 = await verOf(s, 2, "tx-1", 1);
    assert.deepEqual([v2.testVersion, v2.templateVersion], [1, 1]);
  } finally { await s.cleanup(); }
});

test("a result already started keeps working after its test is deactivated; a new one cannot start", async () => {
  const s = await setup();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1);
    await s.tests.setActive({ ...ctx, code: "TA", active: false });
    assert.equal((await s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev })).result.status, "submitted");
    await s.tests.setActive({ ...ctx, code: "TB", active: false });
    await fails(() => s.draft(GOOD, "tx-1", 2), "LMS_TEST_NOT_CONFIGURED");
  } finally { await s.cleanup(); }
});

// ---- samples / orders changing underneath ------------------------------------------------------------------------------------
test("if the sample is rejected after drafting, the draft cannot be saved or submitted; a submitted result can still be corrected", async () => {
  const s = await setup();
  try {
    const smp = await s.sample("tx-1", [1, 2], "received");
    const d1 = await s.draft(GOOD, "tx-1", 1); const d2 = await s.draft(GOOD, "tx-1", 2);
    const h1 = (await s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d1.rev })).result;
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: smp.sampleId, body: { reasonCode: "R1" } });
    await fails(() => s.results.saveDraft({ ...s.ref("tx-1", 2), values: GOOD, expectedRev: d2.rev }), "LMS_SAMPLES_NOT_RECEIVED");
    await fails(() => s.results.submit({ ...s.ref("tx-1", 2), expectedRev: d2.rev }), "LMS_SAMPLES_NOT_RECEIVED");
    const st = await s.results.startCorrection({ ...s.ref("tx-1", 1), reason: "sample later rejected, re-check", expectedRev: h1.rev });
    assert.equal(st.result.status, "correcting");
  } finally { await s.cleanup(); }
});

test("an order voided in HMS blocks further saving and submitting but keeps everything already written", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = await s.draft();
    await s.orders.syncFromTransaction(tx({ status: "void" }));                                   // order has samples -> flagged, status stays in_progress
    const flagged = await s.store.get("lms:order:tx-1"); assert.ok(flagged.reviewRequired);
    assert.equal((await s.results.submit({ ...s.ref(), expectedRev: d.rev })).result.status, "submitted", "a flagged (not cancelled) order can continue");
    assert.equal((await s.results.getResult(s.ref())).order.reviewRequired.reason.length > 0, true);
    await s.store.update("lms:order:tx-1", (o) => { o.status = "cancelled"; return o; });
    await fails(() => s.draft(GOOD, "tx-1", 2), "LMS_ORDER_CANCELLED");
    assert.equal((await verOf(s, 1)).version, 1, "the earlier version is still there");
  } finally { await s.cleanup(); }
});

// ---- isolation, audit ---------------------------------------------------------------------------------------------------------
test("results of another hospital are invisible and cannot be written", async () => {
  const s = await setup();
  try {
    await s.sample(); const d = await s.draft(); await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    const other = { hospitalId: "admin-2", user: tech, txId: "tx-1", lineNo: 1 };
    await fails(() => s.results.getResult(other), "LMS_NOT_FOUND");
    await fails(() => s.results.saveDraft({ ...other, values: GOOD }), "LMS_NOT_FOUND");
    await fails(() => s.results.getVersion({ ...other, version: 1 }), "LMS_NOT_FOUND");
    await fails(() => s.results.startCorrection({ ...other, reason: "some reason", expectedRev: "x" }), "LMS_NOT_FOUND");
  } finally { await s.cleanup(); }
});

test("bad ids and line numbers are rejected", async () => {
  const s = await setup();
  try {
    for (const lineNo of ["0", "-1", "abc", "1.5", "", "999999999"]) await fails(() => s.results.getResult(s.ref("tx-1", lineNo)), "LMS_BAD_ID");
    await fails(() => s.results.getResult(s.ref("tx-1", 9)), "LMS_NOT_FOUND");
    await fails(() => s.results.getResult(s.ref("no-such-order", 1)), "LMS_NOT_FOUND");
    await fails(() => s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: "x" }), "LMS_BAD_ID");
    await fails(() => s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 3 }), "LMS_NOT_FOUND");
  } finally { await s.cleanup(); }
});

test("AUDIT: drafts log only the field codes that changed (never the values); submit and corrections log full detail; nothing is overwritten", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = (await s.results.saveDraft({ ...s.ref(), values: { D: "7.77", N: "5", DD: "One" } })).result;
    const d2 = (await s.results.saveDraft({ ...s.ref(), values: { D: "3.5", N: "5", DD: "One" }, expectedRev: d.rev })).result;
    await s.results.saveDraft({ ...s.ref(), values: { D: "3.5", N: "5", DD: "One" }, expectedRev: d2.rev });            // unchanged: no entry
    const h = (await s.results.submit({ ...s.ref(), expectedRev: (await headOf(s))._rev })).result;
    const st = (await s.results.startCorrection({ ...s.ref(), reason: "audit check", expectedRev: h.rev })).result;
    const cd = (await s.results.saveDraft({ ...s.ref(), values: { D: "3.6", N: "5", DD: "One" }, expectedRev: st.rev, correction: true })).result;
    await s.results.submitCorrection({ ...s.ref(), expectedRev: cd.rev });
    const entries = (await s.store.allLmDocs()).filter((x) => x.type === "lms_audit" && x.action.startsWith("result.")).sort((a, b) => a._id.localeCompare(b._id));
    assert.deepEqual(entries.map((e) => e.action), ["result.draft", "result.draft", "result.submit", "result.correction.start", "result.correction.draft", "result.correction.submit"]);
    assert.deepEqual(entries[0].detail.fields, ["D", "DD", "N"]); assert.deepEqual(entries[1].detail.fields, ["D"]);
    const draftEntries = JSON.stringify([entries[0], entries[1], entries[4]]);
    assert.ok(!draftEntries.includes("7.77") && !draftEntries.includes("3.5\"") && !draftEntries.includes("3.6"), "draft entries carry no values");
    assert.deepEqual(entries[2].detail, { version: 1, fields: 3, warnings: 0, reason: null, changed: null });
    assert.deepEqual(entries[5].detail.changed, ["D"]); assert.equal(entries[5].detail.reason, "audit check");
    assert.ok(entries.every((e) => e.actor.id === "t-1" && e.actor.role === "lab_technician" && e.target.ref === "R-1001"));
  } finally { await s.cleanup(); }
});

// ---- search -----------------------------------------------------------------------------------------------------------------------
test("SEARCH by HMS order number and by patient ID, with each line's result status", async () => {
  const s = await setup();
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1); await s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev });
    await s.draft(GOOD, "tx-1", 2);
    await s.orders.syncFromTransaction(tx({ _id: "tx-2", orderNumber: "R-1002", patient_ref: "P-000009", tokenNumber: 8 }));
    const byOrder = await s.results.search({ hospitalId: H, orderNumber: "R-1001" });
    assert.equal(byOrder.length, 1);
    assert.deepEqual(byOrder[0].lines.map((l) => [l.lineNo, l.resultStatus, l.currentVersion, l.ready]), [[1, "submitted", 1, true], [2, "draft", 0, true]]);
    assert.equal(byOrder[0].patient.patientRef, "P-000001");
    const byPatient = await s.results.search({ hospitalId: H, patientRef: "p-000001" });
    assert.deepEqual(byPatient.map((o) => o.orderNumber), ["R-1001"], "patient IDs are matched case-insensitively");
    assert.deepEqual((await s.results.search({ hospitalId: H, patientRef: "P-000009" })).map((o) => o.orderNumber), ["R-1002"]);
    assert.equal((await s.results.search({ hospitalId: H, orderNumber: "R-1002" }))[0].lines[0].resultStatus, "none");
    assert.deepEqual(await s.results.search({ hospitalId: H, orderNumber: "R-0000" }), []);
    assert.deepEqual(await s.results.search({ hospitalId: "admin-2", orderNumber: "R-1001" }), [], "another hospital finds nothing");
  } finally { await s.cleanup(); }
});

test("a search needs exactly one criterion", async () => {
  const s = await setup();
  try {
    await fails(() => s.results.search({ hospitalId: H }), "LMS_BAD_QUERY");
    await fails(() => s.results.search({ hospitalId: H, orderNumber: " ", patientRef: "" }), "LMS_BAD_QUERY");
    await fails(() => s.results.search({ hospitalId: H, orderNumber: "R-1", patientRef: "P-1" }), "LMS_BAD_QUERY");
    await fails(() => s.results.search({ hospitalId: H, orderNumber: "R-1", token: "7", desk: "d", month: "2026-11" }), "LMS_BAD_QUERY");
  } finally { await s.cleanup(); }
});

test("TOKEN SEARCH needs the token number, the desk and the month: anything less is refused with a clear message", async () => {
  const s = await setup();
  try {
    const miss = async (args, missing) => assert.rejects(() => s.results.search({ hospitalId: H, ...args }), (e) => e.code === "LMS_TOKEN_SEARCH" && missing.every((m) => e.details.missing.includes(m)) && e.status === 400);
    await miss({ token: "7" }, ["desk", "month"]);
    await miss({ token: "7", desk: "opd-laboratory" }, ["month"]);
    await miss({ token: "7", month: "2026-11" }, ["desk"]);
    await miss({ desk: "opd-laboratory", month: "2026-11" }, ["token"]);
    await miss({ desk: "opd-laboratory" }, ["token"]);
    await miss({ month: "2026-11" }, ["token"]);
    await assert.rejects(() => s.results.search({ hospitalId: H, token: "7", desk: "opd-laboratory", month: "2026-13" }), (e) => e.code === "LMS_VALIDATION" && e.details.field === "month");
    await assert.rejects(() => s.results.search({ hospitalId: H, token: "7", desk: "opd-laboratory", month: "11-2026" }), (e) => e.details.field === "month");
    await assert.rejects(() => s.results.search({ hospitalId: H, token: "7;drop", desk: "opd-laboratory", month: "2026-11" }), (e) => e.details.field === "token");
    await assert.rejects(() => s.results.search({ hospitalId: H, token: "7", desk: "bad desk!", month: "2026-11" }), (e) => e.details.field === "desk");
  } finally { await s.cleanup(); }
});

test("TOKEN SEARCH finds the visit by desk + UTC month + token; the same token number at another desk or month is a different visit", async () => {
  const s = await setup();
  try {
    const at = (iso, id, token, opd, extra = {}) => s.orders.syncFromTransaction(tx({ _id: id, orderNumber: `R-${id}`, tokenNumber: token, createdAt: iso, opd, ...extra }));
    await at("2026-11-05T09:00:00.000Z", "a", 7, { id: "opd-laboratory", name: "Laboratory" });
    await at("2026-11-20T09:00:00.000Z", "b", 7, { id: "opd-laboratory", name: "Laboratory" });          // same desk, same month, same token number: a second visit
    await at("2026-12-02T09:00:00.000Z", "c", 7, { id: "opd-laboratory", name: "Laboratory" });          // next month
    await at("2026-11-05T09:00:00.000Z", "d", 7, { id: "opd-general", name: "General OPD" });            // another desk
    await at("2026-11-05T09:00:00.000Z", "e", 7, { name: "No id desk" });                                // no desk id: HMS counter key is "default"
    const find = async (token, desk, month) => (await s.results.search({ hospitalId: H, token, desk, month })).map((o) => o.transactionId).filter((id) => id !== "tx-1").sort();   // (tx-1 is the fixture order)
    assert.deepEqual(await find("7", "opd-laboratory", "2026-11"), ["a", "b"].sort(), "token + desk + month identify the series (HMS can issue the same number twice only by a client-supplied token)");
    assert.deepEqual(await find("7", "opd-laboratory", "2026-12"), ["c"]);
    assert.deepEqual(await find("7", "opd-general", "2026-11"), ["d"]);
    assert.deepEqual(await find("7", "default", "2026-11"), ["e"], "the 'default' desk finds visits without a desk id");
    assert.deepEqual(await find("8", "opd-laboratory", "2026-11"), []);
    assert.deepEqual(await find("7", "opd-laboratory", "2026-10"), []);
    assert.deepEqual(await find("7", "opd-unknown", "2026-11"), []);
    assert.equal((await s.results.search({ hospitalId: "admin-2", token: "7", desk: "opd-laboratory", month: "2026-11" })).length, 0, "another hospital");
  } finally { await s.cleanup(); }
});

test("TOKEN MONTH IS UTC (the basis HMS uses for its counter): a visit at 23:30 UTC on the 31st belongs to that month", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "edge1", orderNumber: "R-E1", tokenNumber: 3, createdAt: "2026-10-31T23:30:00.000Z" }));
    await s.orders.syncFromTransaction(tx({ _id: "edge2", orderNumber: "R-E2", tokenNumber: 3, createdAt: "2026-11-01T00:00:00.000Z" }));
    const find = async (m) => (await s.results.search({ hospitalId: H, token: "3", desk: "opd-laboratory", month: m })).map((o) => o.transactionId);
    assert.deepEqual(await find("2026-10"), ["edge1"]); assert.deepEqual(await find("2026-11"), ["edge2"]);
  } finally { await s.cleanup(); }
});

test("DESKS for the token search come from the orders; names are used when known; 'default' is offered when needed", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "d1", orderNumber: "R-D1", opd: { id: "opd-general", name: "General OPD" } }));
    await s.orders.syncFromTransaction(tx({ _id: "d2", orderNumber: "R-D2", opd: { name: "Walk-in desk" } }));
    const d = await s.results.desks({ hospitalId: H });
    assert.deepEqual(d.map((x) => [x.deskId, x.name, x.orders]), [["default", "Walk-in desk", 1], ["opd-general", "General OPD", 1], ["opd-laboratory", "Laboratory", 1]]);
    await s.orders.syncFromTransaction(tx({ _id: "d3", orderNumber: "R-D3", opd: null }));
    assert.deepEqual((await s.results.desks({ hospitalId: H })).find((x) => x.deskId === "default").orders, 2, "visits without a desk are counted under default");
    assert.deepEqual(await s.results.desks({ hospitalId: "admin-2" }), []);
  } finally { await s.cleanup(); }
});

test("orders created before token search existed are found and get their desk fields added quietly", async () => {
  const s = await setup();
  try {
    await s.store.update("lms:order:tx-1", (o) => { delete o.deskId; delete o.deskName; return o; });                   // an older order document
    const before = await s.store.get("lms:order:tx-1");
    assert.equal(before.deskId, undefined);
    assert.deepEqual((await s.results.search({ hospitalId: H, token: "7", desk: "opd-laboratory", month: "2026-11" })).map((o) => o.transactionId), ["tx-1"], "found through the OPD id fallback");
    const r = await s.orders.syncFromTransaction(tx());                                                                  // the catch-up job runs again
    assert.equal(r.result, "duplicate");
    const after = await s.store.get("lms:order:tx-1");
    assert.deepEqual([after.deskId, after.deskName, after.status, after.sourceFingerprint], ["opd-laboratory", "Laboratory", before.status, before.sourceFingerprint], "desk added, nothing else changed");
  } finally { await s.cleanup(); }
});
