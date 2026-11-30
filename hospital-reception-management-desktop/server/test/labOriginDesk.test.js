const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");
const { transactionDesignDoc } = require("../designDocs/transaction.design");
const { collectionsDesignDoc } = require("../designDocs/collections.design");

/**
 * A receptionist registers only at the desk(s) the admin assigned in User Management, so a laboratory test is ordered by
 * an account that has the laboratory desk; the order records the account's own (main) desk. An account without that desk
 * (for example, one whose tick was removed later) is never shown, and cannot handle, a laboratory order that another
 * account raised, and keeps its own. Laboratory desk, Super Admin, Medical Superintendent and Accountant see everything.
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

// ---- every index runs its REAL map function.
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
const view = (source) => (docs, opts) => {
  const rows = [];
  for (const doc of docs) {
    // eslint-disable-next-line no-new-func
    new Function("emit", `return (${source});`)((key, value) => rows.push({ id: doc._id, key, value, doc: { ...doc } }))(doc);
  }
  const lo = opts.descending ? opts.endkey : opts.startkey;
  const hi = opts.descending ? opts.startkey : opts.endkey;
  const out = rows.filter((r) => (!lo || collate(r.key, lo) >= 0) && (!hi || collate(r.key, hi) <= 0)).sort((a, b) => collate(a.key, b.key));
  if (opts.descending) out.reverse();
  const skip = opts.skip || 0;
  return out.slice(skip, opts.limit === undefined ? undefined : skip + opts.limit);
};

const load = () => {
  const V = transactionDesignDoc.views;
  const dbTransactions = new FakeDb({
    "transactions/byPatient": view(V.byPatient.map),
    "transactions/listByDate": view(V.listByDate.map),
    "transactions/facets": view(V.facets.map),
    "transactions/byCategoryDate": view(V.byCategoryDate.map),
    "collections/byDate": view(collectionsDesignDoc.views.byDate.map),
  });
  const dbs = {
    dbTransactions,
    dbSettings: new FakeDb({ "settings/byUserId": (docs) => docs.map((d) => ({ id: d._id, doc: { ...d } })) }).seed([SETTINGS]),
    dbPatients: new FakeDb({ "patients/byUserIdAndId": (docs, o) => docs.filter((d) => d._id === o.key[1]).map((d) => ({ id: d._id, doc: { ...d } })), "patients/search": () => [] }).seed(PATIENTS),
    dbTransactionsRef: new FakeDb({ "transaction_ref/latestTransactionRef": (docs) => docs.filter((d) => d.last_transaction_ref).map((d) => ({ value: d.last_transaction_ref })) }),
    dbRefund: new FakeDb({ "refunds/byAdminAndDate": () => [], "refunds/byAdminAndTransaction": () => [] }),
    dbRefundRef: new FakeDb(), dbRollups: new FakeDb(), dbAudit: new FakeDb(),
    dbClaims: new FakeDb({ "claims/byTransaction": () => [], "claims/byRef": () => [], "claims/latestRef": () => [] }),
    dbExpenses: new FakeDb({ "expenses/byDateRange": () => [] }),
    dbStaff: new FakeDb({ "staff/byAdminId": () => [] }),
    dbProducts: new FakeDb(), dbStock: new FakeDb(), dbAppointments: new FakeDb(), dbPatientsId: new FakeDb(), dbDoctors: new FakeDb(),
  };
  mockDbConfig(dbs);
  for (const m of ["utils/helpers", "utils/audit", "utils/collections", "utils/rollup", "controllers/settings.controller", "controllers/claim.controller"]) freshRequire(m);
  return { ...dbs, tx: freshRequire("controllers/transaction.controller") };
};

const staff = (_id, name, over = {}) => ({ role: "staff", _id, adminId: "admin-1", staffRole: "receptionist", name, ...over });
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const ms = staff("ms-1", "Superintendent", { staffRole: "admin" });
const accountant = staff("a-1", "Accounts", { staffRole: "accountant" });
const labDesk = staff("r-lab", "Lab Reception", { allowedOpds: ["laboratory"] });
const general = staff("r-gen", "General One", { allowedOpds: ["general"] });
const general2 = staff("r-gen2", "General Two", { allowedOpds: ["general"] });
const emergency = staff("r-emg", "Emergency", { allowedOpds: ["emergency"] });
const specialist = staff("r-spc", "Specialist", { allowedOpds: ["specialist"] });
const multi = staff("r-multi", "General And Lab", { allowedOpds: ["general", "laboratory"] });
const unassigned = staff("r-free", "No Desk");
const opdTypeOnly = staff("r-type", "Old Single Desk", { opdType: "emergency" });
const legacy = staff("r-old", "Old Assignment", { allowedOpds: [{ id: "opd-general", name: "General OPD" }] });

/** The same account while the admin also had the laboratory desk ticked for it (which is how it could order a test). */
const withLab = (user) => staff(user._id, user.name, { opdType: user.opdType || user.allowedOpds[0], allowedOpds: [...(user.allowedOpds || [user.opdType]), "laboratory"] });

const LAB = { code: "laboratory", name: "Laboratory" };
const LAB_OPD = { id: "opd-laboratory", name: "Laboratory" };
let n = 0;
const key = () => `00000000-0000-4000-9000-${String((n += 1)).padStart(12, "0")}`;
const call = async (handler, req) => { const res = mockRes(); await handler({ params: {}, query: {}, body: {}, ...req }, res); return res; };

/** A laboratory order, as the Laboratory button sends it. */
const order = (env, user, over = {}) => call(env.tx.createTransaction, {
  user,
  body: { patient_id: "p-civil", category: LAB, opd: LAB_OPD, clientRequestId: key(), allowDuplicate: true, fee: { tests: [{ name: "CBC" }] }, ...over },
});
const saved = async (env, user, over) => {
  const res = await order(env, user, over);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  await new Promise((r) => setTimeout(r, 2));   // distinct createdAt: the lists are ordered by it
  return res.body.transaction;
};
const visit = async (env, user, code) => {
  const res = await call(env.tx.createTransaction, { user, body: { patient_id: "p-civil", category: { code, name: code }, opd: { id: `opd-${code}`, name: code }, clientRequestId: key(), allowDuplicate: true, fee: {} } });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  await new Promise((r) => setTimeout(r, 2));
  return res.body.transaction;
};
const ids = (list) => list.map((t) => t._id).sort();

// ---------------------------------------------------------------- ordering

/** A visit at one desk, as its button sends it; returns the response. */
const register = (env, user, code) => (code === "laboratory" ? order(env, user)
  : call(env.tx.createTransaction, { user, body: { patient_id: "p-civil", category: { code, name: code }, opd: { id: `opd-${code}`, name: code }, clientRequestId: key(), allowDuplicate: true, fee: {} } }));

test("an account with the laboratory desk orders at the laboratory price; its own desk is recorded on the order", async () => {
  const env = load();
  const labByType = staff("r-lab2", "Lab Reception Two", { opdType: "laboratory", allowedOpds: [] });
  for (const [user, desk] of [[withLab(general), "general"], [withLab(emergency), "emergency"], [withLab(specialist), "specialist"], [withLab(opdTypeOnly), "emergency"], [labDesk, "laboratory"], [labByType, "laboratory"]]) {
    const t = await saved(env, user, { fee: { tests: [{ name: "CBC" }, { name: "LFT" }] } });
    assert.equal(t.originDesk, desk, user.name);
    assert.equal(t.category.code, "laboratory"); assert.equal(t.opd.id, "opd-laboratory");
    assert.equal(t.createdBy, user._id);
    assert.deepEqual([t.grandTotal, t.paidAmount, t.paymentStatus], [1000, 1000, "paid"], desk);
  }
  for (const user of [unassigned, admin]) assert.equal((await saved(env, user)).originDesk, "laboratory", user.name);
});

test("the desk is the server's: whatever the screen sends is ignored, and a non-laboratory visit carries none", async () => {
  const env = load();
  assert.equal((await saved(env, withLab(emergency), { originDesk: "general", originOpd: { id: "opd-general" } })).originDesk, "emergency");
  const res = await call(env.tx.createTransaction, { user: general, body: { patient_id: "p-civil", category: { code: "general", name: "General OPD" }, originDesk: "emergency", fee: {} } });
  assert.equal(res.statusCode, 201);
  assert.equal("originDesk" in res.body.transaction, false);
});

test("a receptionist registers only at the assigned desks; a refused registration saves nothing", async () => {
  const env = load();
  const all = ["general", "emergency", "specialist", "laboratory"];
  const cases = [[general, ["general"]], [emergency, ["emergency"]], [specialist, ["specialist"]], [labDesk, ["laboratory"]], [opdTypeOnly, ["emergency"]],
    [multi, ["general", "laboratory"]], [withLab(emergency), ["emergency", "laboratory"]], [unassigned, all], [ms, all], [accountant, all], [admin, all]];
  for (const [user, desks] of cases) {
    for (const code of all) {
      const before = env.dbTransactions.docs.size;
      const res = await register(env, user, code);
      const allowed = desks.includes(code);
      assert.equal(res.statusCode, allowed ? 201 : 403, `${user.name} at ${code}: ${JSON.stringify(res.body)}`);
      if (!allowed) {
        assert.match(res.body.message, /not assigned to this OPD desk/);
        assert.equal(env.dbTransactions.docs.size, before, `${user.name} at ${code} saved nothing`);
      }
    }
  }
  // An old OPD-document assignment is still matched by the OPD's id.
  assert.equal((await register(env, legacy, "general")).statusCode, 201);
  assert.equal((await register(env, legacy, "emergency")).statusCode, 403);
  assert.equal((await register(env, legacy, "laboratory")).statusCode, 403);
});

test("an Emergency account's laboratory order is priced like the laboratory desk's, with the patient's category; an Emergency visit stays free", async () => {
  const env = load();
  const body = { patient_id: "p-card", healthCard: { status: "active" }, fee: { tests: [{ name: "CBC" }, { name: "X-Ray Chest" }] } };
  const fromLab = await saved(env, labDesk, body);
  const fromEmergency = await saved(env, withLab(emergency), body);
  assert.deepEqual(fromEmergency.fee, fromLab.fee);
  assert.deepEqual([fromEmergency.fee.programme, fromEmergency.fee.collected], [400, 300]);
  const er = await visit(env, emergency, "emergency");
  assert.deepEqual([er.grandTotal, er.paymentStatus], [0, "free"]);
  assert.equal("originDesk" in er, false);
});

test("an account whose laboratory tick was removed can still collect for and link its own order", async () => {
  const env = load();
  const mine = await saved(env, withLab(emergency), { amountPaid: 0 });
  assert.equal((await call(env.tx.collectBalance, { user: emergency, params: { id: mine._id }, body: { amount: 50, method: "cash", clientRequestId: key() } })).statusCode, 200);
  assert.notEqual((await call(env.tx.getReportLink, { user: emergency, params: { id: mine._id } })).statusCode, 403);
});

// ---------------------------------------------------------------- the ordering desk's own money and receipt

test("only the ordering account (and those who could before) can collect, find or link a desk's order", async () => {
  const env = load();
  const mine = await saved(env, withLab(general), { amountPaid: 0 });
  const collect = (user) => call(env.tx.collectBalance, { user, params: { id: mine._id }, body: { amount: 50, method: "cash", clientRequestId: key() } });   // 6 x 50 of the 400 owed
  for (const other of [general2, emergency, specialist, legacy]) {
    assert.equal((await collect(other)).statusCode, 403, other.name);
    assert.equal((await call(env.tx.getReportLink, { user: other, params: { id: mine._id } })).statusCode, 403, other.name);
    assert.deepEqual((await call(env.tx.findByReceipt, { user: other, query: { receipt: mine.receiptNumber } })).body.transactions, [], other.name);
    assert.equal((await call(env.tx.markReceived, { user: other, params: { id: mine._id } })).statusCode, 403, other.name);
  }
  for (const user of [general, labDesk, accountant, ms, admin, multi]) {
    assert.equal((await collect(user)).statusCode, 200, user.name);
    assert.notEqual((await call(env.tx.getReportLink, { user, params: { id: mine._id } })).statusCode, 403, user.name);
    assert.deepEqual(ids((await call(env.tx.findByReceipt, { user, query: { receipt: mine.receiptNumber } })).body.transactions), [mine._id], user.name);
  }
  assert.equal((await call(env.tx.markReceived, { user: general, params: { id: mine._id } })).statusCode, 200);
  assert.equal((await env.dbTransactions.get(mine._id)).originDesk, "general", "kept through payments and the handover stamp");
  assert.equal((await call(env.tx.voidTransaction, { user: accountant, params: { id: mine._id }, body: { reason: "mistake" } })).statusCode, 200);
  assert.equal((await env.dbTransactions.get(mine._id)).originDesk, "general");
});

test("a desk account gains nothing over the laboratory desk's orders", async () => {
  const env = load();
  const theirs = await saved(env, labDesk, { amountPaid: 0 });
  assert.equal((await call(env.tx.collectBalance, { user: general, params: { id: theirs._id }, body: { amount: 100, method: "cash", clientRequestId: key() } })).statusCode, 403);
  assert.equal((await call(env.tx.getReportLink, { user: general, params: { id: theirs._id } })).statusCode, 403);
});

// ---------------------------------------------------------------- nobody else's laboratory orders are shown

const world = async () => {
  const env = load();
  const opd = await visit(env, general2, "general");
  const gen = await saved(env, withLab(general));
  const gen2 = await saved(env, withLab(general2));
  const emg = await saved(env, withLab(emergency));
  const lab = await saved(env, labDesk);
  return { env, opd, gen, gen2, emg, lab, all: ids([opd, gen, gen2, emg, lab]) };
};
const everyone = [labDesk, multi, unassigned, accountant, ms, admin];

test("patient history: another account's laboratory orders are left out; other visits and privileged viewers are unchanged", async () => {
  const w = await world();
  const history = async (user) => ids((await call(w.env.tx.getAllTransactions, { user, query: { patientId: "P-000001", rows: "500" } })).body.transactions);
  assert.deepEqual(await history(general), ids([w.opd, w.gen]));
  assert.deepEqual(await history(emergency), ids([w.opd, w.emg]));
  assert.deepEqual(await history(specialist), ids([w.opd]));
  for (const user of everyone) assert.deepEqual(await history(user), w.all, user.name);
});

test("status tab: filtered with full pages and search; privileged viewers are unchanged", async () => {
  const w = await world();
  const tab = (user, query = {}) => call(w.env.tx.getTransactionsByStatus, { user, params: { status: "paid" }, query: { rows: "50", ...query } });
  assert.deepEqual(ids((await tab(general)).body.transactions), ids([w.opd, w.gen]));
  for (const user of everyone) assert.deepEqual(ids((await tab(user)).body.transactions), w.all, user.name);
  // Hidden rows do not leave holes in a page, and the paginator still offers the next one.
  const first = (await tab(general, { rows: "1", page: "0" })).body;
  assert.deepEqual([first.transactions.map((t) => t._id), first.totalTransactions > 1], [[w.gen._id], true]);
  const second = (await tab(general, { rows: "1", page: "1" })).body;
  assert.deepEqual([second.transactions.map((t) => t._id), second.totalTransactions], [[w.opd._id], 2]);
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(ids((await tab(general, { startDate: today, endDate: today })).body.transactions), ids([w.opd, w.gen]));
  assert.deepEqual((await tab(general, { filter: w.lab.receiptNumber })).body.transactions, []);
  assert.deepEqual(ids((await tab(general, { filter: w.gen.receiptNumber })).body.transactions), [w.gen._id]);
});

test("queue and duplicate warning never hand over another account's laboratory order", async () => {
  const w = await world();
  const queue = async (user) => ids((await call(w.env.tx.getQueue, { user })).body.items);
  assert.deepEqual(await queue(general), ids([w.opd, w.gen]));
  for (const user of everyone) assert.deepEqual(await queue(user), w.all, user.name);
  const env = load();
  await saved(env, withLab(general));
  // Only an old OPD-document assignment can pass the desk check for a test and still not be shown the earlier order.
  const again = await order(env, legacy, { opd: { id: "opd-general", name: "General OPD" }, allowDuplicate: false });
  assert.equal(again.statusCode, 409); assert.equal(again.body.code, "DUPLICATE_SUSPECTED");
  assert.equal("transaction" in again.body, false);
  const atLab = await order(env, labDesk, { allowDuplicate: false });
  assert.equal(atLab.statusCode, 409); assert.ok(atLab.body.transaction);
});

test("transaction report: other accounts' laboratory money is neither listed nor totalled", async () => {
  const env = load();
  const mine = await saved(env, withLab(general), { amountPaid: 100 });
  const theirs = await saved(env, labDesk, { amountPaid: 50 });
  // Both balances are taken at the laboratory desk.
  for (const [t, amount] of [[mine, 30], [theirs, 20]]) {
    assert.equal((await call(env.tx.collectBalance, { user: labDesk, params: { id: t._id }, body: { amount, method: "cash", clientRequestId: key() } })).statusCode, 200);
  }
  const report = async (user) => (await call(env.tx.getTransactionsReport, { user })).body;
  const own = await report(general);
  assert.deepEqual(ids(own.transactions), [mine._id]);
  assert.deepEqual(own.collections.map((c) => c.transactionId), [mine._id]);
  assert.deepEqual([own.reportTotals.totalGrandTotal, own.reportTotals.totalPaidAmount, own.reportTotals.totalCollections], [400, 130, 30]);
  const none = await report(emergency);
  assert.deepEqual([none.transactions.length, none.collections.length, none.reportTotals.totalPaidAmount], [0, 0, 0]);
  for (const user of everyone) {
    const all = await report(user);
    assert.deepEqual([all.reportTotals.totalGrandTotal, all.reportTotals.totalPaidAmount, all.collections.length], [800, 200, 2], user.name);
  }
});
