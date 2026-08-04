const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Recording a fee — the one write in this system that must never take the client's word for anything.
 *
 * The desk chooses WHAT was sold (which desk, which specialty, which tests) and HOW the patient handed
 * over their share. Every amount is priced here, from the server's own settings. These tests pin that
 * boundary: a crafted request must not be able to move a single rupee.
 */

const SETTINGS = {
  _id: "set-1", createdBy: "admin-1", hospitalType: "government", opdFee: 20,
  specialtyTypes: [{ name: "Cardiology", fee: 600 }],
  labTests: [{ name: "CBC", price: 400 }, { name: "X-Ray Chest", price: 600 }],
  patientTypes: [
    { name: "Civil" },
    {
      name: "Health Card", requiresCard: true,
      billing: { laboratory: { mode: "charge", method: "health_card", items: { "X-Ray Chest": { mode: "fixed", value: 300, method: "cash" } } } },
    },
  ],
};

const PATIENTS = [
  { _id: "p-civil", patient_id: "P-000001", name: "Civil Person", patientType: "Civil" },
  { _id: "p-card", patient_id: "P-000002", name: "Card Person", patientType: "Health Card", cardNumber: "HC-1" },
];

const load = () => {
  const dbTransactions = new FakeDb({
    "transactions/byPatient": () => [],
    "transactions/listByDate": () => [],
    "transactions/facets": () => [],
  });
  const dbSettings = new FakeDb({
    "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })),
  }).seed([SETTINGS]);
  const dbPatients = new FakeDb({
    "patients/byUserIdAndId": (docs, opts) => {
      const [, id] = opts.key || [];
      return docs.filter((d) => d._id === id).map((d) => ({ id: d._id, doc: { ...d } }));
    },
  }).seed(PATIENTS);

  // Receipt numbers and per-OPD day tokens live in their own counter database.
  const dbTransactionsRef = new FakeDb({ "transaction_ref/latestTransactionRef": () => [] });

  mockDbConfig({
    dbTransactions, dbSettings, dbPatients, dbTransactionsRef,
    dbProducts: new FakeDb(), dbStock: new FakeDb(), dbExpenses: new FakeDb(), dbRefund: new FakeDb(),
    dbAppointments: new FakeDb(), dbRollups: new FakeDb(), dbStaff: new FakeDb(),
    dbPatientsId: new FakeDb(),
  });
  freshRequire("utils/helpers");
  freshRequire("utils/rollup");
  freshRequire("controllers/settings.controller");
  const controller = freshRequire("controllers/transaction.controller");
  return { dbTransactions, controller };
};

const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };

const record = async (body) => {
  const { dbTransactions, controller } = load();
  const res = mockRes();
  await controller.createTransaction({ user: admin, body }, res);
  return { res, saved: dbTransactions.all()[0], dbTransactions };
};

test("a General OPD fee is priced from settings, not from the request", async () => {
  const { res, saved } = await record({
    patient_id: "p-civil",
    category: { code: "general", name: "General OPD" },
    // A client claiming the visit is free.
    fee: { base: 0, tests: [], discount: 0, total: 0 },
  });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(saved.grandTotal, 20, "the server's own OPD fee must win");
  assert.equal(saved.fee.collected, 20);
  assert.equal(saved.paidAmount, 20);
});

test("an inflated total in the request is ignored", async () => {
  const { saved } = await record({
    patient_id: "p-civil",
    category: { code: "general", name: "General OPD" },
    fee: { base: 99999, tests: [], discount: 0, total: 99999 },
  });
  assert.equal(saved.grandTotal, 20);
});

test("a card patient still pays the OPD fee — the card starts working past the front counter", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "general", name: "General OPD" },
    fee: { base: 20, tests: [], discount: 0, total: 20 },
  });
  assert.equal(saved.fee.collected, 20);
  assert.equal(saved.fee.programme, 0);
  assert.equal(saved.paymentStatus, "paid");
});

test("a card patient's lab visit is owed by the card, not collected as cash", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "laboratory", name: "Laboratory" },
    fee: { base: 0, tests: [{ name: "CBC", price: 400 }], discount: 0, total: 400 },
  });
  assert.equal(saved.fee.programme, 400, "the card owes the fee");
  assert.equal(saved.fee.collected, 0, "nothing is taken at the desk");
  assert.equal(saved.paidAmount, 0);
  assert.equal(saved.paymentStatus, "health_card");
});

test("a tender cannot turn a card-owed visit into a cash sale", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "laboratory", name: "Laboratory" },
    paymentMethod: "cash",                     // the desk claiming cash was taken
    fee: { base: 0, tests: [{ name: "CBC", price: 400 }], discount: 0, total: 400 },
  });
  assert.equal(saved.fee.programme, 400);
  assert.equal(saved.fee.collected, 0);
  assert.equal(saved.paymentMethod, "health_card");
});

test("an inactive card is recorded as recoverable cash, with the status on the visit", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "laboratory", name: "Laboratory" },
    healthCard: { number: "HC-1", status: "inactive" },
    fee: { base: 0, tests: [{ name: "CBC", price: 400 }], discount: 0, total: 400 },
  });
  assert.equal(saved.fee.programme, 0, "an inactive card cannot be billed");
  assert.equal(saved.fee.collected, 400, "so the patient pays");
  assert.equal(saved.fee.recovery, 400, "…and is owed it back when the claim is paid");
  assert.equal(saved.grandTotal, 400, "the visit is still one 400-rupee visit");
  assert.equal(saved.healthCard.status, "inactive");
  assert.equal(saved.healthCard.number, "HC-1");
});

test("the desk MAY choose how the patient's own share is handed over", async () => {
  for (const [tender, expected] of [["card", "card"], ["bank_transfer", "bank_transfer"], ["nonsense", "cash"]]) {
    const { saved } = await record({
      patient_id: "p-civil",
      category: { code: "general", name: "General OPD" },
      paymentMethod: tender,
      fee: { base: 20, tests: [], discount: 0, total: 20 },
    });
    assert.equal(saved.paymentMethod, expected, `tender ${tender}`);
    assert.equal(saved.grandTotal, 20, "the tender must never change the amount");
  }
});

test("lab tests are priced per test, and a special price is honoured", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "laboratory", name: "Laboratory" },
    fee: { base: 0, tests: [{ name: "CBC", price: 1 }, { name: "X-Ray Chest", price: 1 }], discount: 0, total: 2 },
  });
  // CBC covered by the card (400), X-Ray a Rs 300 cash exception.
  assert.equal(saved.fee.programme, 400);
  assert.equal(saved.fee.collected, 300);
  assert.equal(saved.grandTotal, 700);
  assert.equal(saved.paymentStatus, "partial");
  // Prices come from settings, never from the request's `price` values.
  assert.deepEqual(saved.fee.tests.map((t) => t.price), [400, 600]);
});

test("a test the hospital does not offer is dropped, not invented", async () => {
  const { saved } = await record({
    patient_id: "p-civil",
    category: { code: "laboratory", name: "Laboratory" },
    fee: { base: 0, tests: [{ name: "CBC" }, { name: "Gold Plated Scan", price: 999999 }], discount: 0, total: 0 },
  });
  assert.equal(saved.fee.tests.length, 1);
  assert.equal(saved.grandTotal, 400);
});

test("Emergency is free for everyone and owes nothing to any card", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "emergency", name: "Emergency OPD" },
    fee: { base: 500, tests: [], discount: 0, total: 500 },
  });
  assert.equal(saved.grandTotal, 0);
  assert.equal(saved.fee.programme, 0);
  assert.equal(saved.paymentStatus, "free");
});

test("a fee without a category is refused", async () => {
  const { res } = await record({ patient_id: "p-civil", fee: { total: 20 } });
  assert.equal(res.statusCode, 400);
});

test("every visit records why it cost what it cost", async () => {
  const { saved } = await record({
    patient_id: "p-card",
    category: { code: "laboratory", name: "Laboratory" },
    fee: { base: 0, tests: [{ name: "CBC" }, { name: "X-Ray Chest" }], discount: 0, total: 0 },
  });
  assert.equal(saved.billing.category, "Health Card");
  assert.deepEqual(saved.billing.rules.map((r) => r.source), ["category", "exception"]);
  assert.deepEqual(saved.billing.rules.map((r) => r.due), [400, 300]);
});
