/**
 * Receptionist account tracking and automatic report visibility.
 *
 * Five receptionists bill laboratory orders across a 24-hour day (morning / evening / night shifts). For every order the
 * creating account is stored on the LM order; once the technician submits a result the report is listed AT ONCE for the
 * receptionist who created the order and for the Super Admin, and for nobody else. Patient id, order id, test id and the
 * approval workflow are unchanged; duplicates are impossible and other accounts get 404.
 */
const test = require("node:test");
const assert = require("node:assert");
const { setup, tx, H, admin, tech, GOOD } = require("./phase5Env");

const recep = (id, name) => ({ _id: id, adminId: "admin-1", staffRole: "receptionist", name, username: name.toLowerCase().replace(/\s+/g, "."), permissions: { labreports: { view: true, edit: true } } });
const R = {
  A: recep("rcp-aaaa1111", "Asma Morning"),
  B: recep("rcp-bbbb2222", "Bilal Morning"),
  C: recep("rcp-cccc3333", "City Evening"),
  D: recep("rcp-dddd4444", "Danish Night"),
  E: recep("rcp-eeee5555", "Erum Night"),
};
const creator = (u) => ({ createdBy: u._id, createdByUser: { _id: u._id, role: "staff", name: u.name, username: u.username, staffRole: "receptionist", adminId: "admin-1" } });
// Two orders per receptionist, spread over 24 hours (07:00 ... 05:00 next day).
const PLAN = [
  ["A", "tx-a1", "2026-11-12T07:10:00.000Z"], ["A", "tx-a2", "2026-11-12T11:40:00.000Z"],
  ["B", "tx-b1", "2026-11-12T08:05:00.000Z"], ["B", "tx-b2", "2026-11-12T13:30:00.000Z"],
  ["C", "tx-c1", "2026-11-12T15:20:00.000Z"], ["C", "tx-c2", "2026-11-12T20:45:00.000Z"],
  ["D", "tx-d1", "2026-11-12T23:10:00.000Z"], ["D", "tx-d2", "2026-11-13T02:30:00.000Z"],
  ["E", "tx-e1", "2026-11-13T00:15:00.000Z"], ["E", "tx-e2", "2026-11-13T05:55:00.000Z"],
];
const code = async (p) => { try { await p; return "OK"; } catch (e) { return e.code || e.message; } };

let s;
test.before(async () => {
  s = await setup();
  let n = 0;
  for (const [who, id, at] of PLAN) {
    n += 1;
    const r = await s.orders.syncFromTransaction(tx({ _id: id, orderNumber: `R-${2000 + n}`, tokenNumber: n, createdAt: at, patient_ref: `P-00010${n}`, patient_name: `Patient ${n}`, ...creator(R[who]) }));
    assert.equal(r.result, "created", id);
  }
});
test.after(async () => { if (s) await s.cleanup(); });

test("1-3: every order stores the creating receptionist's account id and name; the technician's order list shows them", async () => {
  for (const [who, id] of PLAN) {
    const o = await s.orders.get({ hospitalId: H, orderId: `lms:order:${id}` });
    assert.equal(o.orderedBy.accountId, R[who]._id);
    assert.equal(o.orderedBy.name, R[who].name);
    assert.equal(o.orderedBy.username, R[who].username);
    assert.equal(o.orderedBy.staffRole, "receptionist");
    assert.equal(o.orderedBy.accountCode, R[who]._id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase());
  }
  const ids = new Set(Object.values(R).map((u) => u._id));
  assert.equal(ids.size, 5, "five distinct account ids");
  const codes = new Set(Object.values(R).map((u) => u._id.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()));
  assert.equal(codes.size, 5, "five distinct short account codes");
  // The technician's worklist (GET /lms/orders returns these documents) carries orderedBy for every order.
  const list = await s.orders.list({ hospitalId: H, limit: 50 });
  assert.equal(list.filter((o) => PLAN.some(([, id]) => o._id === `lms:order:${id}`)).length, 10);
  for (const o of list) if (o._id !== "lms:order:tx-1") assert.ok(o.orderedBy && o.orderedBy.name, o._id);
});

test("4-6: nothing before submission; after the technician submits, ONLY the creating receptionist and the Super Admin see the report, whatever the shift", async () => {
  // Every order has two test lines (Test Alpha, Test Beta): 2 orders x 2 lines = 4 rows per receptionist, all "pending",
  // nothing can be opened yet.
  for (const u of Object.values(R)) {
    const rows = await s.reports.deskSearch({ hospitalId: H, user: u });
    assert.equal(rows.length, 4, u.name);
    assert.ok(rows.every((r) => r.status === "pending" && !r.canDownload && r.orderedBy.accountId === u._id));
  }
  // Night shift: the technician submits line 1 of every order (including the morning shift's orders).
  for (const [, id] of PLAN) await s.submitted(id, 1);
  const all = await s.reports.deskSearch({ hospitalId: H, user: admin });
  const submittedAll = all.filter((r) => r.status === "pending_approval");
  assert.equal(submittedAll.length, 10, "the Super Admin sees every submitted report");
  for (const [who, id] of PLAN) {
    const u = R[who];
    const mine = (await s.reports.deskSearch({ hospitalId: H, user: u })).filter((r) => r.status === "pending_approval");
    assert.equal(mine.length, 2, `${u.name} sees exactly their own two submitted reports`);
    assert.ok(mine.every((r) => r.orderedBy.accountId === u._id));
    assert.ok(mine.some((r) => r.transactionId === id));
    for (const other of Object.values(R)) {
      if (other._id === u._id) continue;
      const theirs = await s.reports.deskSearch({ hospitalId: H, user: other });
      assert.ok(!theirs.some((r) => r.transactionId === id), `${other.name} must not see ${id}`);
    }
  }
  // A receptionist from the morning shift who logs in the next day still sees their reports (no shift/time limit).
  const morning = await s.reports.deskSearch({ hospitalId: H, user: R.A, from: "2026-11-12", to: "2026-11-13" });
  assert.equal(morning.filter((r) => r.status === "pending_approval").length, 2);
});

test("7: patient id, order id, test id and approval status are preserved in the receptionist's view", async () => {
  const row = (await s.reports.deskSearch({ hospitalId: H, user: R.C, orderNumber: "R-2005" })).find((r) => r.lineNo === 1);
  assert.equal(row.transactionId, "tx-c1");
  assert.equal(row.orderNumber, "R-2005");
  assert.equal(row.patient.patientRef, "P-000105");
  assert.equal(row.testName, "Test Alpha");
  assert.equal(row.approvalStatus, "Awaiting approval");
  assert.equal(row.final, false, "before the manual approval the copy is preliminary");
  const order = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-c1" });
  assert.equal(order.tests[0].hmsTestId, "alpha");
  // The workflow is unchanged: approval -> generate -> publish; the receptionist then sees the final report.
  await s.reports.approve({ ...s.r("tx-c1", 1), expectedVersion: 1 });
  await s.reports.generate(s.r("tx-c1", 1));
  await s.reports.publish(s.r("tx-c1", 1));
  const after = (await s.reports.deskSearch({ hospitalId: H, user: R.C, orderNumber: "R-2005" })).find((r) => r.lineNo === 1);
  assert.equal(after.status, "approved"); assert.equal(after.final, true); assert.equal(after.source, "report");
  const pub = await s.reports.deskList({ hospitalId: H, user: R.C });
  assert.deepEqual(pub.map((r) => r.transactionId), ["tx-c1"]);
  assert.equal(pub[0].orderedBy.name, "City Evening");
  assert.deepEqual(await s.reports.deskList({ hospitalId: H, user: R.D }), [], "another receptionist's published list stays empty");
  assert.equal((await s.reports.deskList({ hospitalId: H, user: admin })).length, 1, "the Super Admin sees it");
});

test("8a: unauthorized access - another receptionist (or no account) gets 404 for download and confirm; search by order number reveals nothing", async () => {
  assert.equal(await code(s.reports.downloadForReception({ hospitalId: H, user: R.D, txId: "tx-c1", lineNo: 1 })), "LMS_NOT_FOUND");
  assert.equal(await code(s.reports.confirm({ hospitalId: H, user: R.D, txId: "tx-c1", lineNo: 1 })), "LMS_NOT_FOUND");
  assert.equal(await code(s.reports.downloadForReception({ hospitalId: H, user: R.A, txId: "tx-d1", lineNo: 1 })), "LMS_NOT_FOUND", "even the preliminary copy");
  assert.equal(await code(s.reports.downloadForReception({ hospitalId: H, user: null, txId: "tx-c1", lineNo: 1 })), "LMS_NOT_FOUND");
  assert.deepEqual(await s.reports.deskSearch({ hospitalId: H, user: R.D, orderNumber: "R-2005" }), []);
  assert.deepEqual(await s.reports.deskSearch({ hospitalId: H, user: R.D, patientRef: "P-000105" }), []);
  assert.deepEqual(await s.reports.deskSearch({ hospitalId: H }), [], "no account: nothing");
  assert.deepEqual(await s.reports.deskSearch({ hospitalId: "other-hospital", user: admin }), [], "other hospital: nothing");
  // The owner can.
  const f = await s.reports.downloadForReception({ hospitalId: H, user: R.C, txId: "tx-c1", lineNo: 1 });
  assert.ok(f.buffer.length > 500);
  assert.equal((await s.reports.confirm({ hospitalId: H, user: R.C, txId: "tx-c1", lineNo: 1 })).report.stage, "confirmed");
  const head = await s.store.get("lms:report:tx-c1:1");
  assert.equal(head.viewedBy.id, R.C._id); assert.equal(head.confirmedBy.id, R.C._id);
});

test("8b: no duplicates - replayed billing, repeated submission/approval and repeated listing never create a second order or report", async () => {
  const [, id, at] = PLAN[0];
  const again = await s.orders.syncFromTransaction(tx({ _id: id, orderNumber: "R-2001", tokenNumber: 1, createdAt: at, patient_ref: "P-000101", patient_name: "Patient 1", ...creator(R.A) }));
  assert.equal(again.result, "duplicate");
  // Concurrent duplicate creation from two desks: exactly one order.
  const twin = tx({ _id: "tx-twin", orderNumber: "R-3001", tokenNumber: 31, createdAt: "2026-11-13T03:00:00.000Z", ...creator(R.E) });
  const outs = await Promise.all([s.orders.syncFromTransaction(twin), s.orders.syncFromTransaction(twin), s.orders.syncFromTransaction(twin)]);
  assert.equal(outs.filter((o) => o.result === "created").length, 1);
  const eRows = await s.reports.deskSearch({ hospitalId: H, user: R.E });
  const keys = eRows.map((r) => `${r.transactionId}:${r.lineNo}`);
  assert.equal(new Set(keys).size, keys.length, "one row per order line");
  // A second approval / generation / publication of the same version is refused.
  assert.equal(await code(s.reports.approve({ ...s.r("tx-c1", 1), expectedVersion: 1 })), "LMS_ALREADY_APPROVED");
  assert.equal(await code(s.reports.generate(s.r("tx-c1", 1))), "LMS_ALREADY_GENERATED");
  assert.equal(await code(s.reports.publish(s.r("tx-c1", 1))), "LMS_ALREADY_PUBLISHED");
  // Exactly one report head per line in the database.
  const heads = (await s.store.allLmDocs()).filter((d) => d.type === "lms_report" && d.hmsTransactionId === "tx-c1");
  assert.equal(heads.length, 1);
});

test("ownership is fixed at creation: a later HMS edit by another account never moves the order to them", async () => {
  const r = await s.orders.syncFromTransaction(tx({ _id: "tx-b2", orderNumber: "R-2004", tokenNumber: 4, createdAt: PLAN[3][2], patient_ref: "P-000104", patient_name: "Patient 4 (renamed)", createdBy: R.D._id, createdByUser: { _id: R.D._id, name: R.D.name, role: "staff" } }));
  assert.notEqual(r.result, "created");
  const o = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-b2" });
  assert.equal(o.orderedBy.accountId, R.B._id);
});

test("orders created before tracking: backfilled once from the HMS transaction, then visible to their receptionist only", async () => {
  const legacy = tx({ _id: "tx-legacy", orderNumber: "R-4001", tokenNumber: 41, createdAt: "2026-11-10T10:00:00.000Z", createdBy: R.B._id, createdByUser: undefined });
  await s.orders.syncFromTransaction(legacy);
  await s.store.update("lms:order:tx-legacy", (d) => { delete d.orderedBy; return d; });   // as stored by the earlier version
  await s.submitted("tx-legacy", 1);
  assert.ok(!(await s.reports.deskSearch({ hospitalId: H, user: R.B })).some((r) => r.transactionId === "tx-legacy"), "unknown creator: hidden from reception");
  assert.ok((await s.reports.deskSearch({ hospitalId: H, user: admin })).some((r) => r.transactionId === "tx-legacy"), "the Super Admin still sees it");
  const sum = await s.orders.backfillOrderedBy({ hospitalId: H, fetchTransaction: async (id) => (id === "tx-legacy" ? legacy : null) });
  assert.equal(sum.filled, 1);
  const o = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-legacy" });
  assert.equal(o.orderedBy.accountId, R.B._id);
  assert.equal(o.orderedBy.staffRole, null, "role unknown on an old transaction: not guessed");
  assert.ok((await s.reports.deskSearch({ hospitalId: H, user: R.B })).some((r) => r.transactionId === "tx-legacy"));
  assert.ok(!(await s.reports.deskSearch({ hospitalId: H, user: R.A })).some((r) => r.transactionId === "tx-legacy"));
  const again = await s.orders.backfillOrderedBy({ hospitalId: H, fetchTransaction: async () => legacy });
  assert.equal(again.filled, 0, "idempotent");
  // Even if every HMS transaction suddenly named another account, an existing owner is never replaced.
  const hostile = await s.orders.backfillOrderedBy({ hospitalId: H, fetchTransaction: async (id) => tx({ _id: id, ...creator(R.D) }) });
  assert.equal(hostile.filled, 0);
  for (const [who, id] of PLAN) assert.equal((await s.orders.get({ hospitalId: H, orderId: `lms:order:${id}` })).orderedBy.accountId, R[who]._id, id);
  assert.equal((await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-legacy" })).orderedBy.accountId, R.B._id);
});

test("the technician's report worklist names the creating receptionist", async () => {
  const rows = await s.reports.worklist({ hospitalId: H });
  const row = rows.find((r) => r.transactionId === "tx-e2");
  assert.equal(row.orderedBy.name, "Erum Night");
  assert.equal(row.orderedBy.accountId, R.E._id);
  void tech; void GOOD;
});
