const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");
const { collectionsDesignDoc } = require("../designDocs/collections.design");
const { paymentSummary } = require("../utils/paymentSummary");

/**
 * Laboratory balance billing: a lab fee saved unpaid or part paid, collected later. Two things matter most: nobody can
 * collect more than is owed (or the same money twice), and every report counts each rupee once, on the day it was really
 * received and for the person who received it.
 */

const SETTINGS = {
  _id: "set-1", createdBy: "admin-1", hospitalType: "government", opdFee: 20,
  labTests: [{ name: "CBC", price: 400 }, { name: "LFT", price: 600 }, { name: "X-Ray Chest", price: 500 }],
  patientTypes: [
    { name: "Civil" },
    { name: "Health Card", requiresCard: true, billing: { laboratory: { mode: "charge", method: "health_card", items: { "X-Ray Chest": { mode: "fixed", value: 300, method: "cash" } } } } },
  ],
};
const PATIENTS = [
  { _id: "p-civil", patient_id: "P-000001", name: "Civil Person", patientType: "Civil", cnic: "12345-1234567-1" },
  { _id: "p-card", patient_id: "P-000002", name: "Card Person", patientType: "Health Card", cardNumber: "HC-1", cnic: "12345-1234567-2" },
];

// ---- views: the collections index runs its REAL map function; the others state what they depend on.
const collate = (a, b) => {
  const rank = (v) => (v === null || v === undefined ? 0 : typeof v === "number" ? 1 : typeof v === "string" ? 2 : Array.isArray(v) ? 3 : 4);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) { const c = collate(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  if (rank(a) === 4) return 0;
  return a < b ? -1 : a > b ? 1 : 0;
};
const inRange = (key, o) => (!o.startkey || collate(key, o.startkey) >= 0) && (!o.endkey || collate(key, o.endkey) <= 0);
const mapView = (source) => (docs, opts) => {
  const rows = [];
  for (const doc of docs) {
    // eslint-disable-next-line no-new-func
    new Function("emit", `return (${source});`)((key, value) => rows.push({ id: doc._id, key, value, doc }))(doc);
  }
  return rows.filter((r) => inRange(r.key, opts)).sort((a, b) => collate(a.key, b.key));
};

const load = () => {
  const dbTransactions = new FakeDb({
    "transactions/byPatient": () => [],
    "transactions/listByDate": (docs, o) => docs.map((d) => ({ id: d._id, key: [d.adminId, d.createdAt], value: { ...d } })).filter((r) => inRange(r.key, o)),
    "transactions/facets": (docs, o) => docs.filter((d) => `r:${String(d.receiptNumber).toLowerCase()}` === o.startkey[1]).map((d) => ({ id: d._id, doc: { ...d } })),
    "collections/byDate": mapView(collectionsDesignDoc.views.byDate.map),
  });
  const refundRows = (docs) => docs.filter((d) => d.type === "refund").map((d) => ({ id: d._id, doc: { ...d } }));
  const dbs = {
    dbTransactions,
    dbSettings: new FakeDb({ "settings/byUserId": (docs) => docs.map((d) => ({ id: d._id, doc: { ...d } })) }).seed([SETTINGS]),
    dbPatients: new FakeDb({ "patients/byUserIdAndId": (docs, o) => docs.filter((d) => d._id === o.key[1]).map((d) => ({ id: d._id, doc: { ...d } })) }).seed(PATIENTS),
    dbTransactionsRef: new FakeDb({ "transaction_ref/latestTransactionRef": (docs) => docs.filter((d) => d.last_transaction_ref).map((d) => ({ value: d.last_transaction_ref })) }),
    dbRefund: new FakeDb({
      "refunds/byAdminAndDate": (docs) => refundRows(docs),
      "refunds/byAdminAndTransaction": (docs, o) => refundRows(docs).filter((r) => r.doc.transactionId === o.key[1]),
    }),
    dbRefundRef: new FakeDb({ "refund_ref/latestRefundRef": (docs) => docs.filter((d) => d.last_refund_ref).map((d) => ({ value: d.last_refund_ref })) }),
    dbRollups: new FakeDb(), dbAudit: new FakeDb(),
    dbClaims: new FakeDb({ "claims/byTransaction": () => [], "claims/byRef": () => [], "claims/latestRef": () => [] }),
    dbExpenses: new FakeDb({ "expenses/byDateRange": () => [] }),
    dbStaff: new FakeDb({ "staff/byAdminId": () => [] }),
    dbProducts: new FakeDb(), dbStock: new FakeDb(), dbAppointments: new FakeDb(), dbPatientsId: new FakeDb(), dbDoctors: new FakeDb(),
  };
  mockDbConfig(dbs);
  for (const m of ["utils/helpers", "utils/audit", "utils/collections", "utils/rollup", "controllers/settings.controller", "controllers/claim.controller"]) freshRequire(m);
  return {
    ...dbs,
    tx: freshRequire("controllers/transaction.controller"),
    refunds: freshRequire("controllers/refund.controller"),
    fees: freshRequire("controllers/feereport.controller"),
    overview: freshRequire("controllers/staffoverview.controller"),
    rollup: require("../utils/rollup"),
  };
};

const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const billing = { role: "staff", _id: "r-1", adminId: "admin-1", staffRole: "receptionist", name: "Reception One", allowedOpds: ["laboratory"] };
const collector = { role: "staff", _id: "r-2", adminId: "admin-1", staffRole: "receptionist", name: "Reception Two", allowedOpds: ["laboratory"] };
const generalDesk = { ...collector, _id: "r-3", allowedOpds: ["general"] };
const technician = { role: "staff", _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech" };
const accountant = { role: "staff", _id: "a-1", adminId: "admin-1", staffRole: "accountant", name: "Accounts" };

const LAB = { code: "laboratory", name: "Laboratory" };
let n = 0;
const key = () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`;

const call = async (handler, req) => { const res = mockRes(); await handler({ params: {}, query: {}, body: {}, ...req }, res); return res; };
const bill = async (env, over = {}, user = billing) => {
  const res = await call(env.tx.createTransaction, { user, body: { patient_id: "p-civil", category: LAB, clientRequestId: key(), fee: { tests: [{ name: "CBC" }, { name: "LFT" }] }, ...over } });
  return { res, saved: res.body && res.body.transaction };
};
const collect = (env, id, amount, user = collector, over = {}) => call(env.tx.collectBalance, { user, params: { id }, body: { amount, method: "cash", clientRequestId: key(), ...over } });
const stored = (env, id) => env.dbTransactions.get(id);

const pad = (v) => String(v).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = ymd(new Date());
const PAST = ymd(new Date(Date.now() - 3 * 86400000));
/** Move a billed visit three days into the past, as if it had been recorded then. */
const backdate = async (env, id) => {
  const doc = await stored(env, id);
  await env.dbTransactions.put({ ...doc, createdAt: new Date(`${PAST}T10:00:00`).toISOString() });
};

// ---------------------------------------------------------------- billing

test("a lab fee paid in full is recorded exactly as before: no balance fields at all", async () => {
  const env = load();
  for (const over of [{}, { amountPaid: 1000 }]) {
    const { res, saved } = await bill(env, over);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(saved.paidAmount, 1000); assert.equal(saved.fee.collected, 1000); assert.equal(saved.paymentStatus, "paid");
    for (const f of ["balance", "collections", "collectedLater"]) assert.equal(f in saved, false, f);
  }
});

test("an unpaid and a part-paid lab fee record only what was received; the bill is unchanged", async () => {
  const env = load();
  const unpaid = (await bill(env, { amountPaid: 0, paymentMethod: "card", paymentRef: "SLIP" })).saved;
  assert.equal(unpaid.grandTotal, 1000); assert.equal(unpaid.paidAmount, 0); assert.equal(unpaid.fee.collected, 0);
  assert.equal(unpaid.paymentStatus, "unpaid"); assert.equal(unpaid.paymentRef, ""); assert.equal(unpaid.status, "paid", "the record status is unchanged");
  assert.deepEqual(unpaid.balance, { patientDue: 1000, settledStatus: "paid" });
  assert.deepEqual([paymentSummary(unpaid).status, paymentSummary(unpaid).outstanding], ["unpaid", 1000]);

  const part = (await bill(env, { amountPaid: 250 })).saved;
  assert.equal(part.paidAmount, 250); assert.equal(part.paymentStatus, "partial");
  assert.deepEqual([paymentSummary(part).status, paymentSummary(part).amountPaid, paymentSummary(part).outstanding], ["partial", 250, 750]);
});

test("a blank, text, negative or excessive amount is refused; nothing is recorded", async () => {
  const env = load();
  for (const bad of ["", "0", -1, 1000.01, Number.NaN, {}]) {
    const { res } = await bill(env, { amountPaid: bad });
    assert.equal(res.statusCode, 400, `amountPaid ${String(bad)}`);
    assert.equal(res.body.code, "INVALID_AMOUNT_PAID");
  }
  assert.equal(env.dbTransactions.all().length, 0);
});

test("only the laboratory has balances: other desks ignore the field", async () => {
  const env = load();
  const res = await call(env.tx.createTransaction, { user: admin, body: { patient_id: "p-civil", category: { code: "general", name: "General OPD" }, amountPaid: 0, fee: {} } });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.transaction.paidAmount, 20); assert.equal("balance" in res.body.transaction, false);
});

test("Health Card: the card's share is not owed by the patient; an inactive card must pay in full", async () => {
  const env = load();
  const mixed = (await bill(env, { patient_id: "p-card", amountPaid: 100, healthCard: { status: "active" }, fee: { tests: [{ name: "CBC" }, { name: "X-Ray Chest" }] } })).saved;
  assert.deepEqual(mixed.balance, { patientDue: 300, settledStatus: "partial" });
  assert.deepEqual([paymentSummary(mixed).coveredByProgramme, paymentSummary(mixed).outstanding], [400, 200]);

  const inactive = await bill(env, { patient_id: "p-card", amountPaid: 0, healthCard: { status: "inactive" }, fee: { tests: [{ name: "CBC" }] } });
  assert.equal(inactive.res.statusCode, 400); assert.equal(inactive.res.body.code, "PART_PAYMENT_NOT_ALLOWED");
});

// ---------------------------------------------------------------- collecting

test("collecting the balance in instalments: billing figures never move, the visit ends up paid", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 250 });
  const first = await collect(env, saved._id, 300);
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  assert.equal(first.body.transaction.paymentStatus, "partial");
  const second = await collect(env, saved._id, 450, accountant, { method: "bank_transfer", paymentRef: "TRX-9" });
  assert.equal(second.statusCode, 200);
  const doc = await stored(env, saved._id);
  assert.equal(doc.paidAmount, 250); assert.equal(doc.fee.collected, 250);
  assert.equal(doc.collectedLater, 750); assert.equal(doc.paymentStatus, "paid");
  assert.deepEqual(doc.collections.map((c) => [c.amount, c.method, c.ref, c.receivedBy.name]), [[300, "cash", "", "Reception Two"], [450, "bank_transfer", "TRX-9", "Accounts"]]);
  const s = paymentSummary(doc);
  assert.deepEqual([s.status, s.amountPaid, s.outstanding, s.payments.length], ["paid", 1000, 0, 2]);
  assert.equal(env.dbAudit.all().filter((a) => a.action === "transaction.collect").length, 2);
  assert.equal((await collect(env, saved._id, 1)).statusCode, 400, "nothing is left to collect");
});

test("the same submission twice is one payment; the same key with another amount is refused", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 0 });
  const id = key();
  assert.equal((await collect(env, saved._id, 400, collector, { clientRequestId: id })).statusCode, 200);
  const again = await collect(env, saved._id, 400, collector, { clientRequestId: id });
  assert.equal(again.statusCode, 200); assert.equal(again.body.duplicate, true);
  assert.equal((await collect(env, saved._id, 500, collector, { clientRequestId: id })).statusCode, 409);
  assert.equal((await stored(env, saved._id)).collectedLater, 400);
});

test("two desks collecting at the same moment cannot take more than is owed", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 0 });
  const results = await Promise.all([collect(env, saved._id, 1000, collector), collect(env, saved._id, 1000, billing)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 400]);
  assert.equal((await stored(env, saved._id)).collectedLater, 1000);
});

test("refused: overpayment, bad amounts, a bill with no balance, a voided visit, and people who may not take money", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 0 });
  assert.equal((await collect(env, saved._id, 1001)).body.code, "OVERPAYMENT");
  for (const amount of [0, -5, "100", undefined]) assert.equal((await collect(env, saved._id, amount)).statusCode, 400);
  assert.equal((await collect(env, saved._id, 100, collector, { method: "health_card" })).statusCode, 400);
  assert.equal((await collect(env, saved._id, 100, collector, { clientRequestId: "" })).statusCode, 400);
  assert.equal((await collect(env, saved._id, 100, technician)).statusCode, 403);
  assert.equal((await collect(env, saved._id, 100, generalDesk)).statusCode, 403);
  assert.equal((await collect(env, saved._id, 100, { ...collector, adminId: "other-hospital" })).statusCode, 404);
  const full = (await bill(env)).saved;
  assert.equal((await collect(env, full._id, 100)).body.code, "NO_BALANCE");
  assert.equal((await call(env.tx.voidTransaction, { user: accountant, params: { id: saved._id }, body: { reason: "wrong patient" } })).statusCode, 200);
  assert.equal((await collect(env, saved._id, 100)).body.code, "NOT_COLLECTABLE");
});

test("a receptionist finds a colleague's visit by receipt number; a technician does not", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 0 });
  const found = await call(env.tx.findByReceipt, { user: collector, query: { receipt: saved.receiptNumber } });
  assert.deepEqual(found.body.transactions.map((t) => t._id), [saved._id]);
  assert.deepEqual((await call(env.tx.findByReceipt, { user: technician, query: { receipt: saved.receiptNumber } })).body.transactions, []);
  assert.equal((await call(env.tx.findByReceipt, { user: collector, query: { receipt: "" } })).statusCode, 400);
});

test("a refund can return money received later, never more than was received", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 200 });
  await collect(env, saved._id, 300);
  const tooMuch = await call(env.refunds.createRefund, { user: accountant, params: { id: saved._id }, body: { amount: 600, reason: "x" } });
  assert.equal(tooMuch.statusCode, 400, JSON.stringify(tooMuch.body));
  const ok = await call(env.refunds.createRefund, { user: accountant, params: { id: saved._id }, body: { amount: 500, reason: "test cancelled" } });
  assert.ok(ok.statusCode < 300, JSON.stringify(ok.body));
  assert.equal((await stored(env, saved._id)).status, "refund");
  assert.equal((await collect(env, saved._id, 100)).body.code, "NOT_COLLECTABLE");
});

// ---------------------------------------------------------------- reports

/** One visit billed three days ago (200 of 1000, by Reception One), 500 collected today by Reception Two. */
const scenario = async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 200 });
  await backdate(env, saved._id);
  await env.rollup.getDay("admin-1", PAST);   // cached before the payment: it must be rebuilt, not left stale
  await env.rollup.getDay("admin-1", TODAY);
  assert.equal((await collect(env, saved._id, 500)).statusCode, 200);
  return { env, id: saved._id };
};
const report = async (env, handler, query = {}, user = admin) => (await call(handler, { user, query: { startDate: PAST, endDate: TODAY, ...query } })).body;

test("daily rollup (ledger and revenue screens): each day and person gets exactly the money received", async () => {
  const { env } = await scenario();
  const past = await env.rollup.getDay("admin-1", PAST);
  assert.deepEqual([past.totals.revenue, past.totals.visits, past.totals.outstanding, past.totals.later], [200, 1, 300, 0]);
  assert.deepEqual([past.byReceptionist["r-1"].paidCash, past.byReceptionist["r-1"].total, past.byReceptionist["r-1"].count], [200, 200, 1]);
  const today = await env.rollup.getDay("admin-1", TODAY);
  assert.deepEqual([today.totals.revenue, today.totals.cash, today.totals.visits, today.totals.later], [500, 500, 0, 500]);
  assert.deepEqual([today.byReceptionist["r-2"].paidCash, today.byReceptionist["r-2"].total, today.byReceptionist["r-2"].count], [500, 500, 0]);
  assert.equal(today.byReceptionist["r-1"], undefined);
  const range = await env.rollup.getRange("admin-1", PAST, TODAY);
  assert.deepEqual([range.totals.revenue, range.totals.visits, range.totals.outstanding], [700, 1, 300]);
  assert.equal(range.byDesk.find((d) => d.key === "laboratory").total, 700);
});

test("fee report: unfiltered and filtered agree, and filtering by the collector shows only their money", async () => {
  const { env } = await scenario();
  const all = await report(env, env.fees.getFeeReport);
  assert.deepEqual([all.totals.revenue, all.totals.visits], [700, 1]);
  const byCollector = await report(env, env.fees.getFeeReport, { receptionist: "r-2" });
  assert.deepEqual([byCollector.totals.revenue, byCollector.totals.cash, byCollector.totals.visits], [500, 500, 0]);
  assert.equal(byCollector.series.find((s) => s.date === TODAY).revenue, 500);
  const byBiller = await report(env, env.fees.getFeeReport, { receptionist: "r-1" });
  assert.deepEqual([byBiller.totals.revenue, byBiller.totals.visits, byBiller.totals.outstanding], [200, 1, 300]);
  assert.equal(byCollector.totals.revenue + byBiller.totals.revenue, all.totals.revenue);
  const todayOnly = await report(env, env.fees.getFeeReport, { startDate: TODAY, receptionist: "r-2" });
  assert.equal(todayOnly.totals.revenue, 500);
});

test("department, laboratory, staff overview and transaction reports count later money once, on its own day", async () => {
  const { env } = await scenario();
  const today = { startDate: TODAY, endDate: TODAY };
  const dept = await report(env, env.fees.getDepartmentReport, today);
  assert.deepEqual([dept.totals.revenue, dept.totals.visits], [500, 0]);
  const lab = await report(env, env.fees.getLabReport, today);
  assert.deepEqual([lab.totals.revenue, lab.totals.labVisits], [500, 0]);
  assert.equal((await report(env, env.fees.getLabReport, { ...today, test: "ESR" })).totals.revenue, 0);
  const whole = await report(env, env.fees.getLabReport);
  assert.deepEqual([whole.totals.revenue, whole.totals.outstanding, whole.totals.labVisits], [700, 300, 1]);

  const staff = await report(env, env.overview.getStaffOverview, { date: TODAY });
  assert.deepEqual([staff.snapshot.revenue, staff.snapshot.cash, staff.snapshot.visits], [500, 500, 0]);
  assert.equal(staff.byOpd[0].cash, 500);

  const txToday = await report(env, env.tx.getTransactionsReport, today);
  assert.deepEqual([txToday.reportTotals.totalPaidAmount, txToday.reportTotals.totalGrandTotal, txToday.reportTotals.totalCollections], [500, 0, 500]);
  assert.equal(txToday.collections.length, 1);
  const txMine = await report(env, env.tx.getTransactionsReport, { createdBy: "r-1" });
  assert.deepEqual([txMine.reportTotals.totalPaidAmount, txMine.reportTotals.totalGrandTotal, txMine.reportTotals.totalOutstanding], [200, 1000, 300]);
});

test("an unpaid visit never counts as cash anywhere", async () => {
  const env = load();
  await bill(env, { amountPaid: 0 });
  const day = await env.rollup.getDay("admin-1", TODAY);
  assert.deepEqual([day.totals.revenue, day.totals.cash, day.byReceptionist["r-1"].paidCash, day.byReceptionist["r-1"].total], [0, 0, 0, 0]);
  const staff = await report(env, env.overview.getStaffOverview, { date: TODAY });
  assert.equal(staff.byOpd[0].cash, 0);
});

test("voiding or deleting a visit removes every payment of it from every day", async () => {
  for (const action of ["void", "delete"]) {
    const { env, id } = await scenario();
    const res = action === "void"
      ? await call(env.tx.voidTransaction, { user: accountant, params: { id }, body: { reason: "mistake" } })
      : await call(env.tx.deleteTransaction, { user: accountant, params: { id } });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const range = await env.rollup.getRange("admin-1", PAST, TODAY);
    assert.deepEqual([range.totals.revenue, range.totals.visits, range.totals.outstanding], [0, 0, 0], action);
  }
});

test("a rollup being built while a payment arrives does not cache the old figures", async () => {
  const env = load();
  const { saved } = await bill(env, { amountPaid: 0 });
  const query = env.dbTransactions.query.bind(env.dbTransactions);
  let raced = false;
  env.dbTransactions.query = async (name, opts) => {
    const out = await query(name, opts);
    if (name === "collections/byDate" && !raced) { raced = true; await collect(env, saved._id, 600); }
    return out;
  };
  await env.rollup.getDay("admin-1", TODAY);
  assert.equal((await env.rollup.getDay("admin-1", TODAY)).totals.revenue, 600);
});

test("the collections index works in a real database and skips voided visits", async () => {
  const { makeTempDb } = require("./lm/helpers");
  const t = await makeTempDb("collections");
  try {
    await t.db.put(JSON.parse(JSON.stringify(collectionsDesignDoc)));
    const base = { adminId: "h", category: LAB, createdAt: "2026-11-01T00:00:00.000Z", collections: [{ id: "a", amount: 5, method: "cash", receivedAt: "2026-11-02T08:00:00.000Z" }] };
    await t.db.put({ _id: "ok", status: "paid", ...base });
    await t.db.put({ _id: "gone", status: "void", ...base });
    const rows = (await t.db.query("collections/byDate", { startkey: ["h", "2026-11-02T00:00:00.000Z"], endkey: ["h", "2026-11-02T23:59:59.999Z"] })).rows;
    assert.deepEqual(rows.map((r) => [r.value.transactionId, r.value.amount]), [["ok", 5]]);
  } finally { await t.cleanup(); }
});
