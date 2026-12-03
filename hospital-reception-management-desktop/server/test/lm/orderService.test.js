const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createOrderService, isLabTransaction, orderIdFor } = require("../../lm/orders/orderService");
const { makeTempDb, labTx } = require("./helpers");

const setup = async () => {
  const t = await makeTempDb("orders");
  const store = createLmStore({ db: t.db });
  const orders = createOrderService({ store, now: () => new Date("2026-11-12T09:00:00.000Z") });
  return { ...t, store, orders };
};
const orderDocs = async (store) => (await store.allLmDocs()).filter((d) => d.type === "lms_order");
const events = async (store) => (await store.allLmDocs()).filter((d) => d.type === "lms_event");

test("isLabTransaction: laboratory category or billed tests; everything else is not", () => {
  assert.equal(isLabTransaction(labTx()), true);
  assert.equal(isLabTransaction(labTx({ category: { code: "general" }, fee: { tests: [] } })), false);
  assert.equal(isLabTransaction(labTx({ category: { code: "general" } })), true, "billed tests make it a lab visit");
  assert.equal(isLabTransaction(null), false);
});

test("a billed laboratory visit becomes one LM order carrying the HMS references", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    const r = await orders.syncFromTransaction(labTx());
    assert.deepEqual(r, { result: "created", orderId: "lms:order:tx-1" });
    const o = await store.get("lms:order:tx-1");
    assert.equal(o.type, "lms_order");
    assert.equal(o.hospitalId, "admin-1");
    assert.equal(o.hmsTransactionId, "tx-1");
    assert.equal(o.hmsOrderNumber, "R-1001");
    assert.equal(o.hmsTokenNumber, "7");
    assert.equal(o.status, "received");
    assert.equal(o.patient.patientRef, "P-000001");
    assert.equal(o.patient.hmsPatientId, "p-civil");
    assert.equal(o.patient.name, "Civil Person");
    assert.equal(o.walkIn, false);
    assert.deepEqual(o.tests.map((t) => [t.lineNo, t.hmsTestId, t.name]), [[1, "cbc", "CBC"], [2, "x-ray-chest", "X-Ray Chest"]]);
    assert.equal(o.orderedAt, "2026-11-12T08:00:00.000Z");
  } finally { await cleanup(); }
});

test("an order is found by typing just its number: 12, T12 or T-12 all find T-12-2026, and not T-123-2026", async () => {
  const { orders, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ _id: "tx-a", orderNumber: "T-12-2026" }));
    await orders.syncFromTransaction(labTx({ _id: "tx-b", orderNumber: "T-123-2026" }));
    for (const q of ["12", "T12", "t-12", " T-12 ", "T-12-2026"]) {
      const found = await orders.list({ hospitalId: "admin-1", orderNumber: q });
      assert.deepEqual(found.map((o) => o.hmsOrderNumber), ["T-12-2026"], `query ${q}`);
    }
    assert.deepEqual((await orders.list({ hospitalId: "admin-1", orderNumber: "123" })).map((o) => o.hmsOrderNumber), ["T-123-2026"]);
    assert.deepEqual(await orders.list({ hospitalId: "admin-1", orderNumber: "99" }), []);
    assert.deepEqual((await orders.list({ hospitalId: "admin-1", orderNumber: "R-1001" })).map((o) => o.hmsOrderNumber), [], "other formats stay an exact match");
  } finally { await cleanup(); }
});

test("the order never copies billing, card or contact data", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ patient_phone: "0300", patient_cnic: "12345", patient_card: "HC-1", paymentMethod: "cash", healthCard: { number: "X" } }));
    const text = JSON.stringify(await store.get("lms:order:tx-1"));
    for (const secret of ["0300", "12345", "HC-1", "paymentMethod", "healthCard", "grandTotal", "price"]) assert.ok(!text.includes(secret), `order must not contain ${secret}`);
  } finally { await cleanup(); }
});

test("a walk-in visit (no registered patient) is kept as a walk-in, never registered", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ _id: "tx-w", patient_id: "walk-in", patient_ref: "", patient_name: "Walk-in" }));
    const o = await store.get("lms:order:tx-w");
    assert.equal(o.walkIn, true);
    assert.equal(o.patient.hmsPatientId, null);
    assert.equal(o.patient.patientRef, null);
  } finally { await cleanup(); }
});

test("DUPLICATE PREVENTION: the same transaction synced again creates no second order", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    assert.equal((await orders.syncFromTransaction(labTx())).result, "created");
    assert.equal((await orders.syncFromTransaction(labTx())).result, "duplicate");
    assert.equal((await orders.syncFromTransaction(labTx())).result, "duplicate");
    assert.equal((await orderDocs(store)).length, 1);
  } finally { await cleanup(); }
});

test("DUPLICATE PREVENTION under a race: parallel syncs of one transaction create exactly one order", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    const results = await Promise.all(Array.from({ length: 10 }, () => orders.syncFromTransaction(labTx())));
    assert.equal(results.filter((r) => r.result === "created").length, 1);
    assert.equal(results.filter((r) => r.result === "duplicate").length, 9);
    assert.equal((await orderDocs(store)).length, 1);
  } finally { await cleanup(); }
});

test("non-laboratory transactions and ones without tests create nothing", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    assert.equal((await orders.syncFromTransaction(labTx({ category: { code: "general" }, fee: { tests: [] } }))).result, "skipped");
    assert.equal((await orders.syncFromTransaction(labTx({ fee: { tests: [] } }))).result, "skipped");
    assert.equal((await orders.syncFromTransaction(labTx({ adminId: undefined }))).result, "skipped");
    assert.equal((await orders.syncFromTransaction(labTx({ _id: undefined }))).result, "skipped");
    assert.equal((await orderDocs(store)).length, 0);
  } finally { await cleanup(); }
});

test("an old transaction without catalogue ids is accepted with hmsTestId null (matched by name later)", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ fee: { tests: [{ name: "CBC", price: 400 }] } }));
    assert.equal((await store.get("lms:order:tx-1")).tests[0].hmsTestId, null);
  } finally { await cleanup(); }
});

test("a voided HMS visit cancels a received order", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx());
    const r = await orders.syncFromTransaction(labTx({ status: "void" }));
    assert.equal(r.result, "cancelled");
    const o = await store.get("lms:order:tx-1");
    assert.equal(o.status, "cancelled");
    assert.equal(o.hmsStatus, "void");
    assert.ok(o.cancelledAt);
    assert.equal((await orders.syncFromTransaction(labTx({ status: "void" }))).result, "duplicate", "idempotent");
  } finally { await cleanup(); }
});

test("a deleted HMS visit also cancels the order", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx());
    assert.equal((await orders.syncFromTransaction(labTx({ status: "delete" }))).result, "cancelled");
    assert.equal((await store.get("lms:order:tx-1")).status, "cancelled");
  } finally { await cleanup(); }
});

test("a void after laboratory work started is FLAGGED for review, never silently cancelled", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx());
    await store.update("lms:order:tx-1", (d) => { d.status = "in_progress"; return d; });   // later phases move the order on
    const r = await orders.syncFromTransaction(labTx({ status: "void" }));
    assert.equal(r.result, "flagged");
    const o = await store.get("lms:order:tx-1");
    assert.equal(o.status, "in_progress");
    assert.match(o.reviewRequired.reason, /void/);
  } finally { await cleanup(); }
});

test("test changes follow HMS only while nothing has started; afterwards they are flagged", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx());
    const changed = labTx({ fee: { tests: [{ id: "cbc", name: "CBC", price: 400 }] } });
    assert.equal((await orders.syncFromTransaction(changed)).result, "updated");
    assert.equal((await store.get("lms:order:tx-1")).tests.length, 1);

    await store.update("lms:order:tx-1", (d) => { d.status = "in_progress"; return d; });
    const again = labTx({ fee: { tests: [{ id: "cbc", name: "CBC", price: 400 }, { id: "x", name: "ESR", price: 100 }] } });
    assert.equal((await orders.syncFromTransaction(again)).result, "flagged");
    assert.equal((await store.get("lms:order:tx-1")).tests.length, 1, "tests are not silently changed once work started");
  } finally { await cleanup(); }
});

test("the integration log records created, cancelled and error outcomes (not duplicates)", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx());
    await orders.syncFromTransaction(labTx());
    await orders.syncFromTransaction(labTx({ status: "void" }));
    const kinds = (await events(store)).map((e) => e.kind).sort();
    assert.deepEqual(kinds, ["order.cancelled", "order.created"]);
    assert.ok((await events(store)).every((e) => e.type === "lms_event" && e.hospitalId === "admin-1"));
  } finally { await cleanup(); }
});

test("syncSafe never throws: a failing LM database cannot break billing, and the failure is logged", async () => {
  const t = await makeTempDb("broken");
  try {
    const store = createLmStore({ db: t.db });
    const orders = createOrderService({ store });
    const realCreate = store.create;
    let failOnce = true;
    store.create = async (doc) => { if (failOnce && doc.type === "lms_order") { failOnce = false; throw new Error("disk full"); } return realCreate(doc); };
    const r = await orders.syncSafe(labTx());
    assert.equal(r.result, "error");
    const errs = (await store.allLmDocs()).filter((d) => d.type === "lms_event" && d.kind === "order.error");
    assert.equal(errs.length, 1);
    assert.equal((await orders.syncSafe(labTx())).result, "created", "a later retry (catch-up) succeeds");
  } finally { await t.cleanup(); }
});

test("syncSafe survives garbage input", async () => {
  const { orders, cleanup } = await setup();
  try {
    for (const bad of [null, undefined, 5, "x", {}, { fee: 7 }]) assert.notEqual((await orders.syncSafe(bad)).result, undefined);
  } finally { await cleanup(); }
});

test("reconcile catches up what the hook missed, is idempotent, and applies voids", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    const txs = [labTx({ _id: "a" }), labTx({ _id: "b", orderNumber: "R-2" }), labTx({ _id: "c", status: "void", orderNumber: "R-3" }), labTx({ _id: "g", category: { code: "general" }, fee: { tests: [] } })];
    await orders.syncFromTransaction(labTx({ _id: "a" }));                           // hook already handled "a"
    const fetchTransactions = async (hospitalId, since) => { assert.equal(hospitalId, "admin-1"); assert.match(since, /^2026-11-0\d/); return txs; };
    const first = await orders.reconcile({ hospitalId: "admin-1", days: 7, fetchTransactions });
    assert.equal(first.examined, 4);
    assert.equal(first.created, 2);           // b and c
    assert.equal(first.duplicate, 1);         // a
    assert.equal(first.skipped, 1);           // g
    const second = await orders.reconcile({ hospitalId: "admin-1", days: 7, fetchTransactions });
    assert.equal(second.created, 0);
    assert.equal((await orderDocs(store)).length, 3);
    assert.equal((await store.get("lms:order:c")).status, "cancelled", "a visit voided before LM saw it is created as cancelled");
  } finally { await cleanup(); }
});

test("reconcile clamps the window to 1..400 days", async () => {
  const { orders, cleanup } = await setup();
  try {
    const f = async () => [];
    assert.equal((await orders.reconcile({ hospitalId: "admin-1", days: 99999, fetchTransactions: f })).days, 400);
    assert.equal((await orders.reconcile({ hospitalId: "admin-1", days: -5, fetchTransactions: f })).days, 1);
    assert.equal((await orders.reconcile({ hospitalId: "admin-1", days: "abc", fetchTransactions: f })).days, 7);
  } finally { await cleanup(); }
});

test("list: newest first, exact lookups by order number and patient id, status filter, hospital isolation", async () => {
  const { orders, store, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ _id: "t1", orderNumber: "R-1", createdAt: "2026-11-10T08:00:00.000Z" }));
    await orders.syncFromTransaction(labTx({ _id: "t2", orderNumber: "R-2", patient_ref: "P-000002", createdAt: "2026-11-11T08:00:00.000Z" }));
    await orders.syncFromTransaction(labTx({ _id: "t3", orderNumber: "R-3", createdAt: "2026-11-12T08:00:00.000Z", status: "void" }));
    await orders.syncFromTransaction(labTx({ _id: "other", orderNumber: "R-9", adminId: "admin-2" }));

    const all = await orders.list({ hospitalId: "admin-1" });
    assert.deepEqual(all.map((o) => o.hmsOrderNumber), ["R-3", "R-2", "R-1"]);
    assert.deepEqual((await orders.list({ hospitalId: "admin-1", orderNumber: "R-2" })).map((o) => o.hmsTransactionId), ["t2"]);
    assert.deepEqual((await orders.list({ hospitalId: "admin-1", patientRef: "P-000001" })).map((o) => o.hmsOrderNumber), ["R-3", "R-1"]);
    assert.deepEqual((await orders.list({ hospitalId: "admin-1", status: "cancelled" })).map((o) => o.hmsOrderNumber), ["R-3"]);
    assert.deepEqual((await orders.list({ hospitalId: "admin-2" })).map((o) => o.hmsOrderNumber), ["R-9"]);
    assert.equal((await orders.list({ hospitalId: "admin-1", orderNumber: "R-9" })).length, 0, "another hospital's order number is not found");
    assert.equal(await orders.get({ hospitalId: "admin-1", orderId: orderIdFor("other") }), null);
    assert.ok(await orders.get({ hospitalId: "admin-2", orderId: orderIdFor("other") }));
    assert.equal((await store.allLmDocs()).filter((d) => d.type === "lms_order").length, 4);
  } finally { await cleanup(); }
});

test("list: a patient ID is found by a part of it, with or without its dashes", async () => {
  const { orders, cleanup } = await setup();
  try {
    await orders.syncFromTransaction(labTx({ _id: "d1", orderNumber: "R-1", patient_ref: "THQ-KH-BEU-0800", createdAt: "2026-11-10T08:00:00.000Z" }));
    await orders.syncFromTransaction(labTx({ _id: "d2", orderNumber: "R-2", patient_ref: "THQ-KH-AAA-0003", createdAt: "2026-11-11T08:00:00.000Z" }));
    const find = async (q) => (await orders.list({ hospitalId: "admin-1", patientRef: q })).map((o) => o.hmsOrderNumber);
    for (const q of ["THQ-KH-BEU-0800", "BEU-0800", "BEU0800", "THQKHBEU0800", "beu0800", "B-E-U-0800"]) assert.deepEqual(await find(q), ["R-1"], q);
    assert.deepEqual(await find("AAA0003"), ["R-2"]);
    assert.deepEqual(await find("THQKH"), ["R-2", "R-1"]);
    assert.deepEqual(await find("BEU0801"), []);
  } finally { await cleanup(); }
});
