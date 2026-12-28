const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService, dayKey } = require("../../lm/samples/sampleService");
const { makeTempDb, labTx } = require("./helpers");

/** Samples: registration, one sample for several tests (same order only), status machine, rejection and recollection. Fixtures are fake. */
const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const tech = { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech One" };
const ctx = { hospitalId: H, user: admin };
const FIXED = new Date(2026, 10, 12, 9, 0, 0);          // 12 Nov 2026 09:00 local -> L-261112-....
const catalogue = [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }, { id: "gamma", name: "Test Gamma", price: 3 }];

const tx = (over = {}) => labTx({ _id: "tx-1", orderNumber: "R-1001", createdAt: new Date(2026, 10, 12, 8, 0, 0).toISOString(),
  fee: { tests: [{ id: "alpha", name: "Test Alpha" }, { id: "beta", name: "Test Beta" }, { id: "gamma", name: "Test Gamma" }] }, ...over });

const setup = async ({ now = () => FIXED } = {}) => {
  const t = await makeTempDb("samples");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  let tests;
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => catalogue });
  const labelConfig = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig, now });
  await categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  for (const c of ["SA", "SB"]) await sampleTypes.create({ ...ctx, body: { code: c, name: `Sample ${c}` } });
  await reasons.create({ ...ctx, body: { code: "r1", name: "Fixture reason" } });
  await technicians.create({ ...ctx, body: { code: "T1", name: "Tech One" } });
  await templates.create({ ...ctx, body: { code: "tpl", name: "T", definition: { sections: [{ code: "S", title: "S", fields: [{ code: "F", label: "F", type: "text", required: true }] }] } } });
  const mk = async (code, hms, types, active = true) => { await tests.create({ ...ctx, body: { code, name: `Test ${code}`, hmsTestId: hms, categoryCode: "cat", sampleRequirements: types.map((x) => ({ sampleTypeCode: x })), templateCode: "TPL", fieldConfig: {}, active } }); };
  await mk("TA", "alpha", ["SA"]); await mk("TB", "beta", ["SA"]); await mk("TG", "gamma", ["SB", "SA"]);
  await orders.syncFromTransaction(tx());
  return { ...t, store, audit, orders, tests, sampleTypes, reasons, technicians, samples, mk };
};
// Every registration needs a performedByCode (mandatory); default it to the fixture technician so existing bodies need not repeat it.
const reg = (s, body, user = tech, txId = "tx-1") => s.samples.register({ hospitalId: H, user, txId, body: { performedByCode: "T1", ...body } });
const order = (s, txId = "tx-1") => s.store.get(`lms:order:${txId}`);
const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

test("a sample gets the short ID L1, L2 ..., which is also its Code 128 barcode value, and starts as 'collected' with the collector recorded", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "sa", lineNos: [1] });
    assert.equal(sample.sampleId, "L1"); assert.equal(sample.barcode, sample.sampleId); assert.equal(sample._id, "lms:sample:L1");
    assert.equal(dayKey(FIXED), "261112");
    assert.equal(sample.status, "collected");
    assert.deepEqual(sample.collectedBy, { id: "t-1", name: "Tech One" });
    assert.equal(sample.hmsOrderNumber, "R-1001");
    assert.equal(sample.patient.patientRef, "P-000001");
    assert.deepEqual(sample.lines, [{ lineNo: 1, name: "Test Alpha", testCode: "TA" }]);
    assert.equal(sample.history.length, 1); assert.equal(sample.history[0].to, "collected");
    assert.match(sample.sampleId, /^L\d+$/);
  } finally { await s.cleanup(); }
});

test("SAMPLE IDS ARE UNIQUE under parallel registration and run on in one sequence", async () => {
  const s = await setup();
  try {
    const orders = []; for (let i = 0; i < 6; i += 1) { await s.orders.syncFromTransaction(tx({ _id: `tx-p${i}`, orderNumber: `R-P${i}` })); orders.push(`tx-p${i}`); }
    const made = await Promise.all(orders.map((id) => reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, id)));
    const ids = made.map((m) => m.sampleId).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    assert.equal(new Set(ids).size, 6, "no duplicates");
    assert.deepEqual(ids, ["L1", "L2", "L3", "L4", "L5", "L6"]);
    const next = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal(next.sampleId, "L7");
  } finally { await s.cleanup(); }
});

test("the number keeps running across days (no day or zero padding in the ID)", async () => {
  let clock = new Date(2026, 10, 12, 9, 0, 0);
  const s = await setup({ now: () => clock });
  try {
    assert.equal((await reg(s, { sampleTypeCode: "SA", lineNos: [1] })).sampleId, "L1");
    clock = new Date(2026, 10, 13, 9, 0, 0);
    await s.orders.syncFromTransaction(tx({ _id: "tx-2", orderNumber: "R-2", createdAt: new Date(2026, 10, 13, 8, 0, 0).toISOString() }));
    assert.equal((await reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-2")).sampleId, "L2");
    await s.store.update("lms:seq:sample:all", (d) => { d.n = 9999; return d; });
    await s.orders.syncFromTransaction(tx({ _id: "tx-3", orderNumber: "R-3", createdAt: new Date(2026, 10, 13, 8, 0, 0).toISOString() }));
    assert.equal((await reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-3")).sampleId, "L10000");
  } finally { await s.cleanup(); }
});

test("ONE SAMPLE FOR SEVERAL TESTS of the same order", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] });
    assert.deepEqual(sample.lineNos, [1, 2]);
    assert.deepEqual(sample.lines.map((l) => l.testCode), ["TA", "TB"]);
    const o = await order(s);
    assert.deepEqual(o.tests.map((t) => [t.lineNo, t.lineStatus, t.sampleIds]), [[1, "collected", [sample.sampleId]], [2, "collected", [sample.sampleId]], [3, "awaiting_sample", []]]);
    assert.equal(o.status, "in_progress", "the first sample moves the order on");
  } finally { await s.cleanup(); }
});

test("a sample can never serve two orders: lines are always those of the one order in the request", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "tx-b", orderNumber: "R-B" }));
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal(sample.orderId, "lms:order:tx-1");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [9] }), "LMS_VALIDATION");                       // a line the order does not have
    const forOther = await reg(s, { sampleTypeCode: "SA", lineNos: [1], orderId: "lms:order:tx-1" }, tech, "tx-b");
    assert.equal(forOther.orderId, "lms:order:tx-b", "an orderId in the body is ignored: the order comes from the URL");
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-1")).length, 1);
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-b")).length, 1);
  } finally { await s.cleanup(); }
});

test("a test needing two sample types is only fully covered when both are present", async () => {
  const s = await setup();
  try {
    await reg(s, { sampleTypeCode: "SA", lineNos: [3] });
    assert.equal((await order(s)).tests[2].lineStatus, "partial_samples");
    await reg(s, { sampleTypeCode: "SB", lineNos: [3] });
    assert.equal((await order(s)).tests[2].lineStatus, "collected");
  } finally { await s.cleanup(); }
});

test("registration rules: type must be allowed for every test, one sample per type per test, tests must be configured and active", async () => {
  const s = await setup();
  try {
    await fails(() => reg(s, { sampleTypeCode: "SB", lineNos: [1] }), "LMS_SAMPLE_TYPE_MISMATCH");               // TA only uses SA
    await fails(() => reg(s, { sampleTypeCode: "SB", lineNos: [1, 3] }), "LMS_SAMPLE_TYPE_MISMATCH");            // one bad line fails the whole sample
    await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] }), "LMS_ALREADY_SAMPLED");
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-1")).length, 1, "a refused registration leaves nothing behind");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [] }), "LMS_VALIDATION");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [2, 2] }), "LMS_VALIDATION");
    await fails(() => reg(s, { sampleTypeCode: "NOPE", lineNos: [2] }), "LMS_VALIDATION");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: ["x"] }), "LMS_VALIDATION");
    await s.tests.setActive({ ...ctx, code: "TB", active: false });
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [2] }), "LMS_TEST_NOT_CONFIGURED");
    await s.sampleTypes.setActive({ ...ctx, code: "SA", active: false });
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [2] }), "LMS_VALIDATION");                          // an inactive sample type cannot be used
  } finally { await s.cleanup(); }
});

test("PERFORMED BY is mandatory: an active Technician must be picked, separate from who is signed in", async () => {
  const s = await setup();
  try {
    await fails(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1] } }), "LMS_VALIDATION");           // missing entirely
    await fails(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "" } }), "LMS_VALIDATION");
    await fails(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "NOPE" } }), "LMS_VALIDATION");
    await s.technicians.create({ ...ctx, body: { code: "T2", name: "Tech Two" } });
    await s.technicians.setActive({ ...ctx, code: "T2", active: false });
    await fails(() => s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "T2" } }), "LMS_VALIDATION");   // inactive
    const sample = await s.samples.register({ hospitalId: H, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1], performedByCode: "t1" } });   // lower case, same as collector's own account
    assert.deepEqual(sample.performedBy, { code: "T1", name: "Tech One" });
    assert.deepEqual(sample.collectedBy, { id: "t-1", name: "Tech One" });
  } finally { await s.cleanup(); }
});

test("a Technician used by a real sample cannot be deleted (the samplesByTechnician view, wired as index.js wires it), an unused one can", async () => {
  const s = await setup();
  try {
    // Same wiring as server/lm/index.js: a Technician is "in use" once samplesByTechnician has a row for it.
    const usageCheck = async (hospitalId, code) => (await s.store.query("samplesByTechnician", { startkey: [hospitalId, code], endkey: [hospitalId, code, {}] })).length;
    const techWithUsage = createNamedListService({ store: s.store, audit: s.audit, prefix: "tech", type: "lms_technician", label: "Technician", usageCheck });

    await reg(s, { sampleTypeCode: "SA", lineNos: [1] });                 // the default performer in this file's reg() helper is T1
    await techWithUsage.setActive({ ...ctx, code: "T1", active: false });
    await fails(() => techWithUsage.remove({ ...ctx, code: "T1" }), "LMS_IN_USE");
    const kept = await techWithUsage.get(H, "T1");
    assert.ok(kept && !kept.active, "T1 stays, deactivated — not deleted, and not reactivated by the refused attempt");

    await techWithUsage.create({ ...ctx, body: { code: "T2", name: "Tech Two" } });   // never used by any sample
    await techWithUsage.setActive({ ...ctx, code: "T2", active: false });
    await techWithUsage.remove({ ...ctx, code: "T2" });
    assert.equal(await techWithUsage.get(H, "T2"), null, "an unused technician is really gone");
  } finally { await s.cleanup(); }
});

test("an unconfigured test (no definition) cannot be sampled", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "tx-u", orderNumber: "R-U", fee: { tests: [{ id: "unknown-test", name: "Mystery" }] } }));
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-u"), "LMS_TEST_NOT_CONFIGURED");
  } finally { await s.cleanup(); }
});

test("an old order line without a catalogue id is matched by exact name and marked as such", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "tx-old", orderNumber: "R-OLD", fee: { tests: [{ name: "test alpha" }] } }));
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-old");
    assert.equal(sample.lines[0].testCode, "TA");
    const detail = await s.samples.orderDetail({ hospitalId: H, txId: "tx-old" });
    assert.equal(detail.lines[0].matchedBy, "name");
  } finally { await s.cleanup(); }
});

test("WALK-IN orders cannot be sampled: the patient must be registered in HMS first", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "tx-w", orderNumber: "R-W", patient_id: "walk-in", patient_ref: "", patient_name: "Walk-in" }));
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-w"), "LMS_WALKIN_NOT_ALLOWED");
    assert.equal((await s.samples.orderDetail({ hospitalId: H, txId: "tx-w" })).canRegister, false);
  } finally { await s.cleanup(); }
});

test("cancelled orders cannot be sampled; unknown orders are 404; other hospitals' orders are invisible", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ status: "void" }));
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1] }), "LMS_ORDER_CANCELLED");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "nope"), "LMS_NOT_FOUND");
    await assert.rejects(() => s.samples.register({ hospitalId: "admin-2", user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1] } }), (e) => e.code === "LMS_NOT_FOUND");
  } finally { await s.cleanup(); }
});

test("collection time: defaults to now, cannot be in the future or before the order", async () => {
  const s = await setup();
  try {
    const def = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal(def.collectedAt, FIXED.toISOString());
    const ok = await reg(s, { sampleTypeCode: "SA", lineNos: [2], collectedAt: new Date(2026, 10, 12, 8, 30, 0).toISOString() });
    assert.equal(ok.collectedAt, new Date(2026, 10, 12, 8, 30, 0).toISOString());
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [3], collectedAt: new Date(2026, 10, 12, 10, 0, 0).toISOString() }), "LMS_VALIDATION");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [3], collectedAt: new Date(2026, 10, 12, 7, 0, 0).toISOString() }), "LMS_VALIDATION");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [3], collectedAt: "yesterday" }), "LMS_VALIDATION");
  } finally { await s.cleanup(); }
});

test("COLLECTION AND RECEIPT ARE SEPARATE STEPS: collected -> received -> processing -> completed, each recorded with who and when", async () => {
  let clock = FIXED;
  const s = await setup({ now: () => clock });
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal((await order(s)).tests[0].lineStatus, "collected");
    clock = new Date(2026, 10, 12, 9, 10, 0);
    const r = await s.samples.receive({ hospitalId: H, user: tech, sampleId: sample.sampleId });
    assert.equal(r.status, "received"); assert.equal(r.receivedBy.id, "t-1"); assert.equal(r.receivedAt, clock.toISOString());
    assert.equal((await order(s)).tests[0].lineStatus, "received");
    clock = new Date(2026, 10, 12, 9, 20, 0);
    assert.equal((await s.samples.start({ hospitalId: H, user: tech, sampleId: sample.sampleId })).status, "processing");
    assert.equal((await order(s)).tests[0].lineStatus, "processing");
    clock = new Date(2026, 10, 12, 10, 0, 0);
    const c = await s.samples.complete({ hospitalId: H, user: tech, sampleId: sample.sampleId });
    assert.equal(c.status, "completed");
    assert.deepEqual(c.history.map((h) => h.to), ["collected", "received", "processing", "completed"]);
    assert.equal((await order(s)).tests[0].lineStatus, "completed");
  } finally { await s.cleanup(); }
});

test("STATE MACHINE: every invalid transition is refused, history only grows", async () => {
  const s = await setup();
  try {
    const sid = (await reg(s, { sampleTypeCode: "SA", lineNos: [1] })).sampleId;
    const a = { hospitalId: H, user: tech, sampleId: sid };
    await fails(() => s.samples.start(a), "LMS_BAD_TRANSITION");                    // cannot skip receipt
    await fails(() => s.samples.complete(a), "LMS_BAD_TRANSITION");
    await s.samples.receive(a);
    await fails(() => s.samples.receive(a), "LMS_BAD_TRANSITION");                  // not twice
    await fails(() => s.samples.complete(a), "LMS_BAD_TRANSITION");
    await s.samples.start(a);
    await fails(() => s.samples.start(a), "LMS_BAD_TRANSITION");
    await s.samples.complete(a);
    await fails(() => s.samples.receive(a), "LMS_BAD_TRANSITION");                  // completed is final
    await fails(() => s.samples.reject({ ...a, body: { reasonCode: "R1" } }), "LMS_BAD_TRANSITION");
    assert.equal((await s.samples.get(H, sid)).history.length, 4);
    await fails(() => s.samples.receive({ ...a, sampleId: "L-261112-0999" }), "LMS_NOT_FOUND");
    await fails(() => s.samples.receive({ ...a, sampleId: "not-an-id" }), "LMS_BAD_ID");
  } finally { await s.cleanup(); }
});

test("REJECTION: needs an active reason, releases the test lines, and cannot be undone", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] });
    const a = { hospitalId: H, user: tech, sampleId: sample.sampleId };
    await fails(() => s.samples.reject({ ...a, body: {} }), "LMS_VALIDATION");
    await fails(() => s.samples.reject({ ...a, body: { reasonCode: "NOPE" } }), "LMS_VALIDATION");
    await s.reasons.create({ ...ctx, body: { code: "r2", name: "Second" } }); await s.reasons.setActive({ ...ctx, code: "R2", active: false });
    await fails(() => s.samples.reject({ ...a, body: { reasonCode: "R2" } }), "LMS_VALIDATION");
    const rej = await s.samples.reject({ ...a, body: { reasonCode: "r1", note: "clotted" } });
    assert.equal(rej.status, "rejected"); assert.equal(rej.rejection.reasonName, "Fixture reason"); assert.equal(rej.rejection.note, "clotted"); assert.equal(rej.rejection.by.id, "t-1");
    const o = await order(s);
    assert.deepEqual(o.tests.slice(0, 2).map((t) => [t.lineStatus, t.needsRecollection]), [["awaiting_sample", true], ["awaiting_sample", true]]);
    await fails(() => s.samples.receive(a), "LMS_BAD_TRANSITION");
    await fails(() => s.samples.reject({ ...a, body: { reasonCode: "R1" } }), "LMS_BAD_TRANSITION");
  } finally { await s.cleanup(); }
});

test("RECOLLECTION: a replacement keeps the link both ways and may cover only the rejected sample's tests", async () => {
  const s = await setup();
  try {
    const first = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] });
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: first.sampleId }), "LMS_VALIDATION");   // not rejected yet
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: first.sampleId });
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: first.sampleId, body: { reasonCode: "R1" } });
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [3], replacesSampleId: first.sampleId }), "LMS_VALIDATION");   // line 3 was never on it
    await fails(() => reg(s, { sampleTypeCode: "SB", lineNos: [1], replacesSampleId: first.sampleId }), "LMS_VALIDATION");   // wrong type
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: "L-261112-0777" }), "LMS_VALIDATION");
    const second = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2], replacesSampleId: first.sampleId });
    assert.equal(second.replacesSampleId, first.sampleId);
    assert.deepEqual((await s.samples.get(H, first.sampleId)).replacedBySampleIds, [second.sampleId]);
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: first.sampleId }), "LMS_ALREADY_REPLACED");
    const o = await order(s);
    assert.deepEqual(o.tests.slice(0, 2).map((t) => [t.lineStatus, t.needsRecollection, t.sampleIds]), [["collected", false, [second.sampleId]], ["collected", false, [second.sampleId]]]);
  } finally { await s.cleanup(); }
});

test("a rejected shared sample can be replaced by separate samples, one per test", async () => {
  const s = await setup();
  try {
    const shared = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] });
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: shared.sampleId, body: { reasonCode: "R1" } });
    const one = await reg(s, { sampleTypeCode: "SA", lineNos: [1], replacesSampleId: shared.sampleId });
    let o = await order(s);
    assert.deepEqual([o.tests[0].lineStatus, o.tests[0].needsRecollection], ["collected", false]);
    assert.deepEqual([o.tests[1].lineStatus, o.tests[1].needsRecollection], ["awaiting_sample", true], "test 2 is still waiting for its own replacement");
    const two = await reg(s, { sampleTypeCode: "SA", lineNos: [2], replacesSampleId: shared.sampleId });
    o = await order(s);
    assert.deepEqual(o.tests.slice(0, 2).map((t) => [t.lineStatus, t.needsRecollection]), [["collected", false], ["collected", false]]);
    assert.deepEqual((await s.samples.get(H, shared.sampleId)).replacedBySampleIds, [one.sampleId, two.sampleId]);
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [2], replacesSampleId: shared.sampleId }), "LMS_ALREADY_REPLACED");
    await fails(() => reg(s, { sampleTypeCode: "SA", lineNos: [1, 2], replacesSampleId: shared.sampleId }), "LMS_ALREADY_REPLACED");
  } finally { await s.cleanup(); }
});

test("a line is 'received' only when every sample covering it is received (lowest progress wins)", async () => {
  const s = await setup();
  try {
    const a = await reg(s, { sampleTypeCode: "SA", lineNos: [3] });
    const b = await reg(s, { sampleTypeCode: "SB", lineNos: [3] });
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: a.sampleId });
    assert.equal((await order(s)).tests[2].lineStatus, "collected");
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: b.sampleId });
    assert.equal((await order(s)).tests[2].lineStatus, "received");
  } finally { await s.cleanup(); }
});

test("ORDER INTERPLAY: the first sample switches on the Phase 2 protection (HMS changes are flagged, not applied)", async () => {
  const s = await setup();
  try {
    assert.equal((await order(s)).status, "received");
    await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal((await order(s)).status, "in_progress");
    const r = await s.orders.syncFromTransaction(tx({ status: "void" }));
    assert.equal(r.result, "flagged");
    assert.equal((await order(s)).status, "in_progress");
    const r2 = await s.orders.syncFromTransaction(tx({ fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
    assert.equal(r2.result, "flagged");
    assert.equal((await order(s)).tests.length, 3, "the tests were not silently changed");
  } finally { await s.cleanup(); }
});

test("BARCODE SCAN: exact lookup by sample id, validated format, hospital isolation", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    assert.equal((await s.samples.byBarcode(H, sample.sampleId)).sampleId, sample.sampleId);
    assert.equal((await s.samples.byBarcode(H, ` ${sample.sampleId} `)).sampleId, sample.sampleId, "scanner whitespace is trimmed");
    await fails(() => s.samples.byBarcode(H, "L-261112-9999"), "LMS_NOT_FOUND");
    await fails(() => s.samples.byBarcode(H, "R-1001"), "LMS_BAD_BARCODE");
    assert.equal((await s.samples.byBarcode(H, sample.sampleId.toLowerCase())).sampleId, sample.sampleId, "a Sample ID typed by hand in lower case still finds the sample");
    await fails(() => s.samples.byBarcode(H, "l-261112"), "LMS_BAD_BARCODE");
    await fails(() => s.samples.byBarcode(H, ""), "LMS_BAD_BARCODE");
    await fails(() => s.samples.byBarcode("admin-2", sample.sampleId), "LMS_NOT_FOUND");
  } finally { await s.cleanup(); }
});

test("sample lists: by status, patient, order number and newest first", async () => {
  const s = await setup();
  try {
    const a = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    const b = await reg(s, { sampleTypeCode: "SA", lineNos: [2] });
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: b.sampleId });
    assert.deepEqual((await s.samples.list({ hospitalId: H, status: "collected" })).map((x) => x.sampleId), [a.sampleId]);
    assert.deepEqual((await s.samples.list({ hospitalId: H, status: "received" })).map((x) => x.sampleId), [b.sampleId]);
    assert.equal((await s.samples.list({ hospitalId: H, patientRef: "P-000001" })).length, 2);
    assert.equal((await s.samples.list({ hospitalId: H, orderNumber: "R-1001" })).length, 2);
    assert.equal((await s.samples.list({ hospitalId: H, orderNumber: "R-0000" })).length, 0);
    assert.equal((await s.samples.list({ hospitalId: "admin-2" })).length, 0);
    assert.equal((await s.samples.list({ hospitalId: H })).length, 2);
  } finally { await s.cleanup(); }
});

test("order detail: each line shows its configuration status, test, sample requirements and samples", async () => {
  const s = await setup();
  try {
    await s.orders.syncFromTransaction(tx({ _id: "tx-d", orderNumber: "R-D", fee: { tests: [{ id: "alpha", name: "Test Alpha" }, { id: "unknown", name: "Mystery" }, { id: "beta", name: "Test Beta" }] } }));
    await s.tests.setActive({ ...ctx, code: "TB", active: false });
    await reg(s, { sampleTypeCode: "SA", lineNos: [1] }, tech, "tx-d");
    const d = await s.samples.orderDetail({ hospitalId: H, txId: "tx-d" });
    assert.deepEqual(d.lines.map((l) => [l.name, l.configStatus, l.lineStatus]), [["Test Alpha", "configured", "collected"], ["Mystery", "not_configured", "awaiting_sample"], ["Test Beta", "inactive", "awaiting_sample"]]);
    assert.deepEqual(d.lines[0].test.sampleRequirements, [{ sampleTypeCode: "SA", sampleTypeName: "Sample SA" }]);
    assert.equal(d.canRegister, true);
    assert.equal(d.samples.length, 1);
    assert.equal(await s.samples.orderDetail({ hospitalId: "admin-2", txId: "tx-d" }), null);
    assert.ok(!JSON.stringify(d).includes('"price"'), "no prices for the technician");
  } finally { await s.cleanup(); }
});

test("label data: everything for a Code 128 label, with the configured size", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1, 2] });
    const l = await s.samples.labelData({ hospitalId: H, sampleId: sample.sampleId });
    assert.equal(l.barcodeValue, sample.sampleId);
    assert.equal(l.patientName, "Civil Person"); assert.equal(l.orderNumber, "R-1001"); assert.equal(l.sampleType, "Sample SA");
    assert.deepEqual(l.tests.map((t) => t.code), ["TA", "TB"]);
    assert.deepEqual([l.label.widthMm, l.label.heightMm], [50, 30]);
    await fails(() => s.samples.labelData({ hospitalId: "admin-2", sampleId: sample.sampleId }), "LMS_NOT_FOUND");
  } finally { await s.cleanup(); }
});

test("sample actions are audited with the session identity", async () => {
  const s = await setup();
  try {
    const sample = await reg(s, { sampleTypeCode: "SA", lineNos: [1] });
    await s.samples.receive({ hospitalId: H, user: tech, sampleId: sample.sampleId });
    await s.samples.reject({ hospitalId: H, user: tech, sampleId: sample.sampleId, body: { reasonCode: "R1" } });
    const entries = (await s.store.allLmDocs()).filter((d) => d.type === "lms_audit" && d.target && d.target.id === sample.sampleId);
    assert.deepEqual(entries.map((e) => e.action).sort(), ["sample.receive", "sample.register", "sample.reject"]);
    assert.ok(entries.every((e) => e.actor.id === "t-1" && e.actor.role === "lab_technician"));
  } finally { await s.cleanup(); }
});

test("parallel registrations for the same test and type cannot both succeed", async () => {
  const s = await setup();
  try {
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => reg(s, { sampleTypeCode: "SA", lineNos: [1] })));
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(results.filter((r) => r.status === "rejected" && r.reason.code === "LMS_ALREADY_SAMPLED").length, 4);
    assert.equal((await s.samples.listForOrder(H, "lms:order:tx-1")).length, 1);
  } finally { await s.cleanup(); }
});
