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
  { _id: "p-civil", patient_id: "P-000001", name: "Civil Person", patientType: "Civil", cnic: "12345-1234567-1" },
  { _id: "p-card", patient_id: "P-000002", name: "Card Person", patientType: "Health Card", cardNumber: "HC-1", cnic: "12345-1234567-2" },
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
  return { dbTransactions, dbPatients, controller };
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

test("every visit needs the patient's 13-digit CNIC, on every desk; nothing is recorded without it", async () => {
  const desks = ["general", "emergency", "specialist", "laboratory"];
  for (const [patient_id, cnic] of [["p-none", ""], ["p-short", "12345-1234567"], ["walk-in", undefined], [undefined, undefined]]) {
    for (const code of desks) {
      const { dbTransactions, dbPatients, controller } = load();
      if (cnic !== undefined) await dbPatients.put({ _id: patient_id, patient_id: "P-000009", name: "No Card", patientType: "Civil", cnic });
      const res = mockRes();
      // An unidentified emergency patient is no exception (the hospital's choice).
      await controller.createTransaction({ user: admin, body: { patient_id, category: { code, name: code }, isUnknown: code === "emergency", fee: { tests: [{ name: "CBC" }] } } }, res);
      assert.equal(res.statusCode, 400, `${patient_id} at ${code}`);
      assert.equal(res.body.code, "CNIC_REQUIRED", `${patient_id} at ${code}`);
      assert.match(res.body.message, /13-digit CNIC/);
      assert.equal(dbTransactions.all().length, 0, "nothing recorded");
    }
  }
  const { saved } = await record({ patient_id: "p-civil", category: { code: "general", name: "General OPD" }, fee: {} });
  assert.equal(saved.patient_cnic, "12345-1234567-1");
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

test("the ledger finds a patient's visits by the full or short form of a new ID, never by the fixed prefix", async () => {
  const { dbTransactions, controller } = load();
  const visit = { _id: "t-new", adminId: "admin-1", patient_name: "Sana", patient_ref: "THQ-KH-AAA-0001", orderNumber: "T-9-2026", status: "paid", createdAt: "2026-11-20T08:00:00.000Z" };
  const { patientDesignDoc } = require("../designDocs/patient.design");
  // The real patient index: [owner, token] built by the view's own map function, read as a prefix range.
  const config = require("../db/config");
  config.dbPatients.views["patients/search"] = (docs, opts) => {
    const rows = [];
    for (const d of docs) {
      // eslint-disable-next-line no-new-func
      new Function("emit", `return (${patientDesignDoc.views.search.map})`)((key) => rows.push({ id: d._id, key, doc: { ...d } }))(d);
    }
    return rows.filter((r) => r.key[0] === opts.startkey[0] && r.key[1] >= opts.startkey[1] && r.key[1] <= opts.endkey[1]);
  };
  config.dbPatients.seed([{ _id: "p-new", patient_id: "THQ-KH-AAA-0001", name: "Sana", createdBy: "admin-1" }]);
  dbTransactions.views["transactions/byPatient"] = (docs, opts) => docs.filter((d) => d.patient_ref === opts.startkey[1]).map((d) => ({ id: d._id, value: { ...d } }));
  dbTransactions.seed([visit]);
  const search = async (filter) => {
    const res = mockRes();
    await controller.getAllTransactions({ user: admin, query: { filter } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return res.body.transactions.map((t) => t._id);
  };
  for (const q of ["THQ-KH-AAA-0001", "thqkhaaa0001", "aaa-0001", "AAA1", "sana"]) assert.deepEqual(await search(q), ["t-new"], q);
  for (const q of ["thq", "thq-kh", "AAA2"]) assert.deepEqual(await search(q), [], q);
});
