/**
 * Fee-refund controller — the money-back path. These tests pin the financial invariants:
 * only authorized roles, only within the collected amount, duplicate-proof, append-only, audited.
 */
const test = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

const ADMIN = "admin-1";
const accountant = { role: "staff", staffRole: "accountant", _id: "u-1", adminId: ADMIN, name: "Acct" };
const receptionist = { role: "staff", staffRole: "receptionist", _id: "u-9", adminId: ADMIN, name: "Desk" };

const seedTx = (over = {}) => ({
  _id: "tx-1",
  adminId: ADMIN,
  status: "paid",
  receiptNumber: "T-5-2026",
  patient_id: "p-uuid",
  patient_name: "Test Patient",
  patient_ref: "P-000001",
  category: { code: "laboratory", name: "Laboratory" },
  grandTotal: 700,
  paidAmount: 700,
  fee: { collected: 700, programme: 0, recovery: 0, total: 700 },
  createdAt: "2026-08-22T09:00:00.000Z",
  ...over,
});

const refundViews = {
  "refunds/byAdminAndTransaction": (docs, opts) =>
    docs
      .filter((d) => d.type === "refund" && d.adminId === opts.key[0] && d.transactionId === opts.key[1])
      .map((d) => ({ id: d._id, key: opts.key, value: { ...d }, doc: { ...d } })),
  "refunds/byAdminAndDate": (docs, opts) =>
    docs
      .filter((d) => d.type === "refund" && d.adminId === opts.startkey[0])
      .filter((d) => d.createdAt >= opts.startkey[1] && d.createdAt <= opts.endkey[1])
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((d) => ({ id: d._id, key: [d.adminId, d.createdAt], value: null, doc: { ...d } })),
  "refunds/byAdminAndRefundId": (docs, opts) =>
    docs
      .filter((d) => d.type === "refund" && d.adminId === opts.key[0] && d.refundId === opts.key[1])
      .map((d) => ({ id: d._id, key: opts.key, value: { ...d }, doc: { ...d } })),
};
const refundRefViews = {
  "refund_ref/latestRefundRef": (docs) =>
    docs.filter((d) => d._id === "id_counter").map((d) => ({ id: d._id, key: d._id, value: d.last_refund_ref })),
};

const load = (txOver = {}) => {
  const dbTransactions = new FakeDb().seed([seedTx(txOver)]);
  const dbRefund = new FakeDb(refundViews);
  const dbRefundRef = new FakeDb(refundRefViews);
  const dbAudit = new FakeDb();
  mockDbConfig({ dbTransactions, dbRefund, dbRefundRef, dbAudit });
  // audit.js resolves db/config lazily at call time, so the mock above is what it sees.
  const controller = freshRequire("controllers/refund.controller");
  return { dbTransactions, dbRefund, dbRefundRef, dbAudit, controller };
};

const doRefund = (controller, body, user = accountant, id = "tx-1") =>
  (async () => {
    const res = mockRes();
    await controller.createRefund({ user, params: { id }, body }, res);
    return res;
  })();

test("a receptionist cannot refund — the role gate answers 403 before any money math", async () => {
  const { controller, dbRefund } = load();
  const res = await doRefund(controller, { amount: 100, reason: "x" }, receptionist);
  assert.equal(res.statusCode, 403);
  assert.equal(dbRefund.all().length, 0, "no refund doc may exist");
});

test("a refund demands a reason", async () => {
  const { controller } = load();
  const res = await doRefund(controller, { amount: 100, reason: "   " });
  assert.equal(res.statusCode, 400);
});

test("a refund can never exceed the collected amount", async () => {
  const { controller } = load();
  const res = await doRefund(controller, { amount: 701, reason: "overcharge" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.refundable, 700, "the answer tells the operator the real headroom");
});

test("a partial refund records the doc, stamps the transaction, stays 'paid', and is audited", async () => {
  const { controller, dbTransactions, dbRefund, dbAudit } = load();
  const res = await doRefund(controller, { amount: 200, reason: "one test not performed" });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.refund.amount, 200);
  assert.match(res.body.refund.refundId, /^R-1-\d{4}$/, "sequential human refund number");
  assert.equal(res.body.refundable, 500);

  const tx = await dbTransactions.get("tx-1");
  assert.equal(tx.refundedTotal, 200);
  assert.equal(tx.status, "paid", "partially refunded stays paid");
  assert.equal(tx.refunds.length, 1);

  assert.equal(dbRefund.all().length, 1);
  const audit = dbAudit.all().find((a) => a.action === "transaction.refund");
  assert.ok(audit, "an audit entry is appended");
  assert.equal(audit.actor.role, "accountant");
  assert.equal(audit.meta.amount, 200);
});

test("refunding the rest flips the transaction to 'refund' and closes the headroom", async () => {
  const { controller, dbTransactions } = load();
  await doRefund(controller, { amount: 200, reason: "a" });
  const res = await doRefund(controller, { amount: 500, reason: "b" });
  assert.equal(res.statusCode, 201);
  const tx = await dbTransactions.get("tx-1");
  assert.equal(tx.refundedTotal, 700);
  assert.equal(tx.status, "refund", "fully refunded");

  const over = await doRefund(controller, { amount: 1, reason: "again" });
  assert.equal(over.statusCode, 400, "nothing further refundable");
});

test("the same submission retried (same idempotency key) pays out exactly once", async () => {
  const { controller, dbRefund } = load();
  const key = "3f2c8a10-1111-4222-8333-444455556666";
  const first = await doRefund(controller, { amount: 300, reason: "dup", clientRequestId: key });
  const second = await doRefund(controller, { amount: 300, reason: "dup", clientRequestId: key });
  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 200);
  assert.equal(second.body.duplicate, true);
  assert.equal(dbRefund.all().filter((d) => d.status === "completed").length, 1, "one payout only");
});

test("a card-scheme visit with no cash collected has nothing to refund at the desk", async () => {
  const { controller } = load({ paidAmount: 0, fee: { collected: 0, programme: 300, recovery: 0, total: 300 } });
  const res = await doRefund(controller, { amount: 100, reason: "x" });
  assert.equal(res.statusCode, 400);
});

test("a voided fee cannot be refunded", async () => {
  const { controller } = load({ status: "void" });
  const res = await doRefund(controller, { amount: 100, reason: "x" });
  assert.equal(res.statusCode, 400);
});

test("voiding a refund restores the headroom and the transaction status, and is audited", async () => {
  const { controller, dbTransactions, dbAudit } = load();
  const created = await doRefund(controller, { amount: 700, reason: "full" });
  assert.equal((await dbTransactions.get("tx-1")).status, "refund");

  const res = mockRes();
  await controller.voidRefund(
    { user: accountant, params: { refundId: created.body.refund._id }, body: { reason: "entered twice" } },
    res
  );
  assert.equal(res.statusCode, 200);
  const tx = await dbTransactions.get("tx-1");
  assert.equal(tx.refundedTotal, 0, "headroom restored");
  assert.equal(tx.status, "paid", "back to paid");
  assert.ok(dbAudit.all().some((a) => a.action === "refund.void"));

  // …and a receptionist may not void refunds either.
  const res2 = mockRes();
  await controller.voidRefund({ user: receptionist, params: { refundId: "anything" }, body: { reason: "x" } }, res2);
  assert.equal(res2.statusCode, 403);
});

test("refund state endpoint reports collected / refunded / refundable for the dialog", async () => {
  const { controller } = load();
  await doRefund(controller, { amount: 250, reason: "partial" });
  const res = mockRes();
  await controller.getRefundsForTransaction({ user: accountant, params: { id: "tx-1" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.collected, 700);
  assert.equal(res.body.refunded, 250);
  assert.equal(res.body.refundable, 450);
  assert.equal(res.body.refunds.length, 1);
});
