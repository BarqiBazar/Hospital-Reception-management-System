const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");
const {
  canTransition, statusAfterReceipt, refundableAmount, claimFromTransaction,
} = require("../utils/claims");

/**
 * The claim ledger holds PUBLIC money and money that belongs to patients. These tests pin the two
 * things that would be invisible if they went wrong: where a received claim lands (the hospital's
 * books, or the patient's hand), and that a visit can never be claimed twice.
 */

const txn = (over = {}) => ({
  _id: "tx-1", adminId: "admin-1", receiptNumber: "T-1-2026", createdAt: "2026-08-01T09:00:00.000Z",
  category: { code: "laboratory", name: "Laboratory" },
  patient_ref: "P-000002", patient_name: "Card Person",
  healthCard: { number: "HC-1", beneficiary: "Card Person", status: "active" },
  fee: { total: 400, programme: 400, collected: 0, recovery: 0 },
  ...over,
});

// ---- What kind of claim a visit produces ----

test("an active card produces a claim the SCHEME funds", () => {
  const c = claimFromTransaction(txn(), { claimRef: "C-000001", user: { _id: "u" } });
  assert.equal(c.fundedBy, "programme");
  assert.equal(c.amount, 400);
  assert.equal(c.status, "pending");
  assert.equal(c.card.status, "active");
});

test("an inactive card produces a claim the PATIENT funded — they get the money back", () => {
  const c = claimFromTransaction(
    txn({ fee: { total: 400, programme: 0, collected: 400, recovery: 400 }, healthCard: { number: "HC-1", status: "inactive" } }),
    { claimRef: "C-000002", user: { _id: "u" } });
  assert.equal(c.fundedBy, "patient");
  assert.equal(c.amount, 400);
  assert.equal(statusAfterReceipt(c), "refund_due", "the patient is owed this, not the hospital");
});

test("a visit that owes nobody raises no claim", () => {
  assert.equal(claimFromTransaction(txn({ fee: { total: 20, programme: 0, collected: 20, recovery: 0 } }), { claimRef: "C-1" }), null);
  assert.equal(claimFromTransaction(null, { claimRef: "C-1" }), null);
});

test("a received scheme-funded claim is simply settled — nobody is refunded", () => {
  const c = claimFromTransaction(txn(), { claimRef: "C-000003", user: {} });
  assert.equal(statusAfterReceipt(c), "settled");
});

// ---- The lifecycle refuses impossible moves ----

test("money does not un-arrive: a received claim cannot go back to pending", () => {
  assert.equal(canTransition("received", "pending"), false);
  assert.equal(canTransition("refunded", "refund_due"), false);
  assert.equal(canTransition("settled", "received"), false);
});

test("a rejected claim can be fixed and resubmitted", () => {
  assert.equal(canTransition("rejected", "submitted"), true);
});

test("a claim the scheme paid straight from an unrecorded batch is still accepted", () => {
  assert.equal(canTransition("pending", "received"), true);
});

// ---- A short payment ----

test("a short payment refunds only what actually arrived", () => {
  const claim = { amount: 400, fee: 400, receipt: { amount: 250 } };
  assert.equal(refundableAmount(claim), 250, "the hospital cannot hand over money it never received");
});

test("the accountant can deliberately refund in full and absorb the shortfall", () => {
  const claim = { amount: 400, fee: 400, receipt: { amount: 250 } };
  assert.equal(refundableAmount(claim, { refundInFull: true }), 400);
});

test("a refund never exceeds what the patient actually paid", () => {
  const claim = { amount: 400, fee: 400, receipt: { amount: 900 } };  // the scheme overpaid
  assert.equal(refundableAmount(claim), 400);
});

// ---- The controller: scope, idempotency, and the lifecycle end to end ----

const claimViews = {
  "claims/byStatus": (docs, opts) => {
    const [owner, status] = opts.startkey || opts.key || [];
    return docs
      .filter((d) => d.type === "claim" && d.adminId === owner && (status === undefined || d.status === status))
      .map((d) => ({ key: [d.adminId, d.status, d.createdAt], id: d._id, doc: { ...d } }));
  },
  "claims/byTransaction": (docs, opts) => {
    const [owner, txId] = opts.key || [];
    return docs.filter((d) => d.type === "claim" && d.adminId === owner && d.transactionId === txId)
      .map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "claims/totalsByStatus": (docs, opts) => {
    const [owner] = opts.startkey || [];
    const sums = {};
    docs.filter((d) => d.type === "claim" && d.adminId === owner && d.status !== "voided")
      .forEach((d) => { sums[d.status] = (sums[d.status] || 0) + Number(d.amount || 0); });
    return Object.entries(sums).map(([status, value]) => ({ key: [owner, status], value }));
  },
};

const loadClaims = (seed = []) => {
  const dbClaims = new FakeDb(claimViews).seed(seed);
  const dbTransactionsRef = new FakeDb({});
  mockDbConfig({ dbClaims, dbTransactionsRef, dbTransactions: new FakeDb(), dbPatients: new FakeDb(), dbSettings: new FakeDb() });
  return { dbClaims, controller: freshRequire("controllers/claim.controller") };
};

const seedClaim = (over = {}) => ({
  _id: "cl-1", type: "claim", claimRef: "C-000001", adminId: "admin-1", transactionId: "tx-1",
  visitDate: "2026-08-01", amount: 400, fee: 400, fundedBy: "programme", status: "pending",
  patient: { patient_id: "P-000002", name: "Card Person" }, card: { number: "HC-1" },
  createdAt: "2026-08-01T09:00:00.000Z", history: [],
  ...over,
});

// The money-moving claim endpoints are role-gated (utils/txPolicy · canRefund): the acting user must
// actually BE an accountant / MS / Super Admin, exactly as in production.
const accountant = { role: "staff", staffRole: "accountant", _id: "u-1", adminId: "admin-1", name: "Acct" };

test("a receptionist cannot move claim money — submit/receive/refund/write-off are role-gated", async () => {
  const receptionist = { role: "staff", staffRole: "receptionist", _id: "u-9", adminId: "admin-1", name: "Desk" };
  const { controller } = loadClaims([seedClaim()]);
  for (const call of [
    (res) => controller.submitClaims({ user: receptionist, body: { ids: ["cl-1"], batchRef: "B" } }, res),
    (res) => controller.receiveClaims({ user: receptionist, body: { ids: ["cl-1"], paymentRef: "C" } }, res),
    (res) => controller.refundClaim({ user: receptionist, params: { id: "cl-1" }, body: { receiptNumber: "T-1-2026" } }, res),
    (res) => controller.writeOffClaims({ user: receptionist, body: { ids: ["cl-1"], reason: "x" } }, res),
  ]) {
    const res = mockRes();
    await call(res);
    assert.equal(res.statusCode, 403, "a receptionist must be refused");
  }
});

test("submitting stamps the batch every claim in it belongs to", async () => {
  const { dbClaims, controller } = loadClaims([seedClaim()]);
  const res = mockRes();
  await controller.submitClaims({ user: accountant, body: { ids: ["cl-1"], batchRef: "BATCH-7" } }, res);
  const saved = dbClaims.all()[0];
  assert.equal(saved.status, "submitted");
  assert.equal(saved.batch.ref, "BATCH-7");
  assert.equal(saved.history.length, 1, "every change writes one audit line");
});

test("a batch reference is required — it is how the scheme's reply is matched back", async () => {
  const { controller } = loadClaims([seedClaim()]);
  const res = mockRes();
  await controller.submitClaims({ user: accountant, body: { ids: ["cl-1"], batchRef: "  " } }, res);
  assert.equal(res.statusCode, 400);
});

test("receiving sends a patient-funded claim to refund_due and a scheme one to settled", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ _id: "cl-a", status: "submitted" }),
    seedClaim({ _id: "cl-b", status: "submitted", fundedBy: "patient", claimRef: "C-000002" }),
  ]);
  await controller.receiveClaims({ user: accountant, body: { ids: ["cl-a", "cl-b"], paymentRef: "CHQ-1" } }, mockRes());
  const byId = Object.fromEntries(dbClaims.all().map((d) => [d._id, d]));
  assert.equal(byId["cl-a"].status, "settled");
  assert.equal(byId["cl-b"].status, "refund_due", "the patient fronted this — it is theirs");
  assert.equal(byId["cl-a"].receipt.amount, 400);
});

test("a claim from ANOTHER hospital is untouchable", async () => {
  const { dbClaims, controller } = loadClaims([seedClaim({ adminId: "someone-else" })]);
  const res = mockRes();
  await controller.submitClaims({ user: accountant, body: { ids: ["cl-1"], batchRef: "B-1" } }, res);
  assert.equal(dbClaims.all()[0].status, "pending", "nothing was written");
  assert.equal(res.body.updated, 0);
  assert.equal(res.body.missed, 1);
});

test("one impossible claim does not lose the rest of the batch", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ _id: "cl-a", status: "pending" }),
    seedClaim({ _id: "cl-b", status: "refunded" }),     // already closed
  ]);
  const res = mockRes();
  await controller.submitClaims({ user: accountant, body: { ids: ["cl-a", "cl-b"], batchRef: "B-2" } }, res);
  assert.equal(res.body.updated, 1);
  assert.equal(res.body.refused.length, 1);
  assert.equal(dbClaims.all().find((d) => d._id === "cl-a").status, "submitted");
});

// ---- Paying a patient back: the receipt number off their slip is the check ----

test("a refund cannot be paid without the receipt number from the patient's slip", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ status: "refund_due", fundedBy: "patient", receipt: { amount: 400 }, receiptNumber: "T-1-2026" }),
  ]);
  const res = mockRes();
  await controller.refundClaim({ user: accountant, params: { id: "cl-1" }, body: { slipRef: "RS-9" } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(dbClaims.all()[0].status, "refund_due", "no money moved");
});

test("a receipt number from a DIFFERENT visit is refused, and says which one is expected", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ status: "refund_due", fundedBy: "patient", receipt: { amount: 400 }, receiptNumber: "T-1-2026" }),
  ]);
  const res = mockRes();
  await controller.refundClaim({ user: accountant, params: { id: "cl-1" }, body: { receiptNumber: "T-999-2026" } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /T-1-2026/);
  assert.equal(dbClaims.all()[0].status, "refund_due");
});

test("the receipt check ignores case and stray spaces — it is typed off a thermal slip", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ status: "refund_due", fundedBy: "patient", receipt: { amount: 400 }, receiptNumber: "T-1-2026" }),
  ]);
  await controller.refundClaim({ user: accountant, params: { id: "cl-1" }, body: { receiptNumber: "  t-1-2026 " } }, mockRes());
  assert.equal(dbClaims.all()[0].status, "refunded");
});

test("refunding records the money leaving the drawer, and who released it", async () => {
  const { dbClaims, controller } = loadClaims([
    seedClaim({ status: "refund_due", fundedBy: "patient", receipt: { amount: 400 }, receiptNumber: "T-1-2026" }),
  ]);
  const res = mockRes();
  await controller.refundClaim({ user: accountant, params: { id: "cl-1" }, body: { slipRef: "RS-9", receiptNumber: "T-1-2026" } }, res);
  const saved = dbClaims.all()[0];
  assert.equal(saved.status, "refunded");
  assert.equal(saved.refund.amount, 400);
  assert.equal(saved.refund.slipRef, "RS-9");
  assert.equal(saved.refund.by, "Acct");
});

test("a claim nobody has paid yet cannot be refunded out of the drawer", async () => {
  const { controller } = loadClaims([seedClaim({ status: "refund_due", fundedBy: "patient", receipt: { amount: 0 }, receiptNumber: "T-1-2026" })]);
  const res = mockRes();
  await controller.refundClaim({ user: accountant, params: { id: "cl-1" }, body: { receiptNumber: "T-1-2026" } }, res);
  assert.equal(res.statusCode, 400);
});

test("writing off public money demands a reason", async () => {
  const { controller } = loadClaims([seedClaim()]);
  const res = mockRes();
  await controller.writeOffClaims({ user: accountant, body: { ids: ["cl-1"] } }, res);
  assert.equal(res.statusCode, 400);
});

test("the summary reports what is owed, awaiting, and due back to patients", async () => {
  const { controller } = loadClaims([
    seedClaim({ _id: "c1", status: "pending", amount: 100 }),
    seedClaim({ _id: "c2", status: "submitted", amount: 200 }),
    seedClaim({ _id: "c3", status: "refund_due", amount: 50, fundedBy: "patient" }),
    seedClaim({ _id: "c4", status: "voided", amount: 999 }),
  ]);
  const res = mockRes();
  await controller.claimSummary({ user: accountant, query: {} }, res);
  assert.equal(res.body.outstanding, 100);
  assert.equal(res.body.awaiting, 200);
  assert.equal(res.body.refundsDue, 50);
  assert.equal(res.body.byStatus.voided, undefined, "a voided claim is not money");
});
