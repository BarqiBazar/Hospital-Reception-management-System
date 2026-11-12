const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("../helpers/fakeDb");
const { makeTempDb } = require("./helpers");

/**
 * END TO END through the REAL HMS billing controller: recording a laboratory fee creates the LMS order, a void
 * cancels it, a failing LMS database never breaks billing, and non-laboratory visits create nothing.
 */
const SETTINGS = {
  _id: "set-1", createdBy: "admin-1", hospitalType: "government", opdFee: 20,
  specialtyTypes: [{ name: "Cardiology", fee: 600 }],
  labTests: [{ name: "CBC", price: 400 }, { name: "X-Ray Chest", price: 600 }],
  patientTypes: [{ name: "Civil" }],
};
const PATIENTS = [{ _id: "p-civil", patient_id: "P-000001", name: "Civil Person", patientType: "Civil", gender: "male", age: 40 }];
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };

const load = async ({ brokenLms = false, noLms = false } = {}) => {
  const lmsDb = await makeTempDb("hook");
  const dbTransactions = new FakeDb({
    "transactions/byPatient": () => [], "transactions/listByDate": () => [], "transactions/facets": () => [],
  });
  const dbSettings = new FakeDb({ "settings/byUserId": (docs, o) => docs.filter((d) => d.createdBy === o.key).map((d) => ({ id: d._id, doc: { ...d } })) }).seed([SETTINGS]);
  const dbPatients = new FakeDb({ "patients/byUserIdAndId": (docs, o) => docs.filter((d) => d._id === (o.key || [])[1]).map((d) => ({ id: d._id, doc: { ...d } })) }).seed(PATIENTS);
  const cfg = {
    dbTransactions, dbSettings, dbPatients, dbTransactionsRef: new FakeDb({ "transaction_ref/latestTransactionRef": () => [] }),
    dbProducts: new FakeDb(), dbStock: new FakeDb(), dbExpenses: new FakeDb(), dbRefund: new FakeDb(), dbAppointments: new FakeDb(),
    dbRollups: new FakeDb(), dbStaff: new FakeDb(), dbPatientsId: new FakeDb(), dbAudit: new FakeDb(), dbClaims: new FakeDb(),
    dbAdmin: new FakeDb(),
  };
  if (!noLms) cfg.dbLabTests = brokenLms ? { get: async () => { throw new Error("lms disk failure"); }, put: async () => { throw new Error("lms disk failure"); }, query: async () => { throw new Error("x"); } } : lmsDb.db;
  mockDbConfig(cfg);
  for (const m of ["utils/helpers", "utils/rollup", "controllers/settings.controller", "lms/index"]) freshRequire(m);
  const controller = freshRequire("controllers/transaction.controller");
  return { controller, dbTransactions, lmsDb };
};

const labBody = { patient_id: "p-civil", category: { code: "laboratory", name: "Laboratory" }, fee: { base: 0, tests: [{ name: "CBC", price: 1 }, { name: "X-Ray Chest", price: 1 }], total: 2 } };

test("recording a laboratory fee creates the LMS order with the stable catalogue ids", async () => {
  const { controller, dbTransactions, lmsDb } = await load();
  try {
    const res = mockRes();
    await controller.createTransaction({ user: admin, body: labBody }, res);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const tx = dbTransactions.all()[0];
    assert.deepEqual(tx.fee.tests.map((t) => t.name), ["CBC", "X-Ray Chest"]);
    assert.ok(tx.fee.tests.every((t) => typeof t.id === "string" && t.id), "billed tests now carry the catalogue id");
    assert.equal(tx.fee.total, 1000, "billing is unchanged: priced by the server");
    const order = await lmsDb.db.get(`lms:order:${tx._id}`);
    assert.equal(order.status, "received");
    assert.equal(order.hmsOrderNumber, tx.orderNumber);
    assert.equal(order.patient.patientRef, "P-000001");
    assert.deepEqual(order.tests.map((t) => t.name), ["CBC", "X-Ray Chest"]);
    assert.deepEqual(order.tests.map((t) => t.hmsTestId), tx.fee.tests.map((t) => t.id));
  } finally { await lmsDb.cleanup(); }
});

test("a replayed request (same requestKey) does not create a second order", async () => {
  const { controller, dbTransactions, lmsDb } = await load();
  try {
    const body = { ...labBody, requestKey: "11111111-1111-4111-8111-111111111111", clientRequestId: "11111111-1111-4111-8111-111111111111" };
    await controller.createTransaction({ user: admin, body }, mockRes());
    await controller.createTransaction({ user: admin, body }, mockRes());
    const orders = (await lmsDb.db.allDocs({ startkey: "lms:order:", endkey: "lms:order:￰" })).rows;
    assert.equal(orders.length, 1);
    assert.equal(dbTransactions.all().length, 1);
  } finally { await lmsDb.cleanup(); }
});

test("non-laboratory visits create no LMS order", async () => {
  const { controller, lmsDb } = await load();
  try {
    const res = mockRes();
    await controller.createTransaction({ user: admin, body: { patient_id: "p-civil", category: { code: "general", name: "General OPD" }, fee: { base: 0, tests: [], total: 0 } } }, res);
    assert.equal(res.statusCode, 201);
    assert.equal((await lmsDb.db.allDocs({ startkey: "lms:", endkey: "lms:￰" })).rows.length, 0);
  } finally { await lmsDb.cleanup(); }
});

test("BILLING NEVER BREAKS: a failing LMS database still returns 201 and records the fee", async () => {
  const { controller, dbTransactions, lmsDb } = await load({ brokenLms: true });
  try {
    const res = mockRes();
    await controller.createTransaction({ user: admin, body: labBody }, res);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(dbTransactions.all().length, 1);
  } finally { await lmsDb.cleanup(); }
});

test("BILLING NEVER BREAKS: with no LMS database handle at all (older installs) the fee is still recorded", async () => {
  const { controller, dbTransactions, lmsDb } = await load({ noLms: true });
  try {
    const res = mockRes();
    await controller.createTransaction({ user: admin, body: labBody }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(dbTransactions.all().length, 1);
  } finally { await lmsDb.cleanup(); }
});

test("voiding the HMS fee cancels the LMS order", async () => {
  const { controller, dbTransactions, lmsDb } = await load();
  try {
    await controller.createTransaction({ user: admin, body: labBody }, mockRes());
    const tx = dbTransactions.all()[0];
    const res = mockRes();
    await controller.voidTransaction({ user: admin, params: { id: tx._id }, body: { reason: "wrong patient" } }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const order = await lmsDb.db.get(`lms:order:${tx._id}`);
    assert.equal(order.status, "cancelled");
    assert.equal(order.hmsStatus, "void");
  } finally { await lmsDb.cleanup(); }
});
