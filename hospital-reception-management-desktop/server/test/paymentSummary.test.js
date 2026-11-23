const { test } = require("node:test");
const assert = require("node:assert");
const { computeBill } = require("../utils/feeEngine");
const { paymentSummary } = require("../utils/paymentSummary");

/** What the laboratory screens and the token show for a transaction: derived only from the stored transaction. */
const settings = (cbc = 800) => ({
  hospitalType: "government", opdFee: 20,
  labTests: [{ name: "CBC", price: cbc }, { name: "LFT", price: 1200 }, { name: "ESR", price: 300 }],
  patientTypes: [{ name: "Civil" }, { name: "Health Card", requiresCard: true, billing: { laboratory: { mode: "charge", method: "health_card" } } }],
});
/** A transaction as the controller writes it (same fields), built from the real fee engine. */
const txFrom = (cfg, type, names, over = {}) => {
  const p = computeBill(cfg, { patientType: type }, { deskCode: "laboratory", testNames: names, cardStatus: "active" });
  return { _id: "t1", orderNumber: "R-1", receiptNumber: "R-1", status: "paid", createdAt: "2026-11-13T08:00:00.000Z", createdByUser: { name: "Cashier One" },
    fee: { base: p.fee.base, tests: p.fee.tests, discount: p.fee.discount, total: p.fee.total, programme: p.fee.programme, collected: p.fee.collected },
    discount: p.fee.discount, grandTotal: p.fee.total, paidAmount: p.settlement.collected, paymentMethod: p.settlement.method, paymentStatus: p.settlement.status, ...over };
};

test("full payment: total, paid, nothing outstanding, every test priced from the stored snapshot", () => {
  const s = paymentSummary(txFrom(settings(), "Civil", ["CBC", "LFT", "ESR"]));
  assert.equal(s.totalCharges, 2300); assert.equal(s.netPayable, 2300); assert.equal(s.amountPaid, 2300); assert.equal(s.outstanding, 0);
  assert.equal(s.status, "paid"); assert.equal(s.currency, "PKR");
  assert.deepEqual(s.tests.map((t) => [t.name, t.price, t.paymentStatus]), [["CBC", 800, "paid"], ["LFT", 1200, "paid"], ["ESR", 300, "paid"]]);
  assert.equal(s.receivedBy, "Cashier One"); assert.equal(s.receiptNumber, "R-1");
});

test("the arithmetic: net = charges - discount, remaining = net - paid; zero paid = unpaid; part paid = partial; never negative", () => {
  const base = { fee: { tests: [{ name: "CBC", price: 800 }, { name: "LFT", price: 1200 }, { name: "ESR", price: 300 }], programme: 0 }, status: "paid", discount: 0 };
  const a = paymentSummary({ ...base, grandTotal: 2300, paidAmount: 1000 });
  assert.equal(a.outstanding, 1300); assert.equal(a.status, "partial"); assert.equal(a.amountPaid, 1000);
  const b = paymentSummary({ ...base, discount: 300, grandTotal: 2000, paidAmount: 0 });
  assert.equal(b.totalCharges, 2300); assert.equal(b.discount, 300); assert.equal(b.netPayable, 2000); assert.equal(b.outstanding, 2000); assert.equal(b.status, "unpaid");
  const c = paymentSummary({ ...base, grandTotal: 2300, paidAmount: 2500 });
  assert.equal(c.outstanding, 0, "an overpayment never shows a negative balance"); assert.equal(c.status, "paid");
  const d = paymentSummary({ ...base, grandTotal: 2300, paidAmount: 1000.005 });
  assert.equal(d.outstanding, 1299.99 + 0.0, "amounts are rounded to 2 decimals") ;
});

test("Health Card: the programme's share is shown separately and the patient owes nothing more", () => {
  const s = paymentSummary(txFrom(settings(), "Health Card", ["CBC", "ESR"]));
  assert.equal(s.coveredByProgramme > 0, true); assert.equal(s.outstanding, 0);
  assert.ok(["covered", "paid"].includes(s.status));
});

test("reversed transactions and free visits are labelled as such, never as 'paid'", () => {
  const base = { fee: { tests: [{ name: "CBC", price: 800 }], programme: 0 }, discount: 0, grandTotal: 800, paidAmount: 800 };
  assert.equal(paymentSummary({ ...base, status: "void" }).status, "voided");
  assert.equal(paymentSummary({ ...base, status: "refund" }).status, "refunded");
  assert.equal(paymentSummary({ ...base, status: "paid", grandTotal: 0, paidAmount: 0 }).status, "free");
  assert.equal(paymentSummary(null), null);
});

test("HISTORICAL PRICES: an old order keeps its price after the catalogue changes; a new order uses the new price", () => {
  const oldTx = txFrom(settings(800), "Civil", ["CBC"]);
  const oldSnapshot = JSON.stringify(oldTx);
  const newTx = txFrom(settings(1000), "Civil", ["CBC"]);               // the Super Admin changed CBC to 1000
  assert.equal(paymentSummary(oldTx).tests[0].price, 800, "the old order still shows 800");
  assert.equal(paymentSummary(oldTx).netPayable, 800);
  assert.equal(paymentSummary(newTx).tests[0].price, 1000, "the new order uses the current price");
  assert.equal(JSON.stringify(oldTx), oldSnapshot, "pricing a new order never touches an earlier transaction");
  assert.equal(JSON.stringify(paymentSummary(oldTx)), JSON.stringify(paymentSummary(JSON.parse(oldSnapshot))), "the summary depends only on the stored transaction");
});

test("the server prices from ITS settings: prices sent by a client are ignored (names only are used)", () => {
  const p = computeBill(settings(800), { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["CBC"], cardStatus: "active", tests: [{ name: "CBC", price: 1 }], total: 1 });
  assert.equal(p.fee.total, 800);
  assert.equal(p.fee.tests[0].price, 800);
});

test("an unknown test is refused, not priced at zero", () => {
  const p = computeBill(settings(), { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["CBC", "Nope"], cardStatus: "active" });
  assert.equal(p.fee.tests.length, 1); assert.ok(p.warnings.length >= 1);
});

test("laboratory order routes attach the payment read from HMS, separate from the laboratory status; a failed lookup never hides the order", async () => {
  const http = require("http"); const express = require("express");
  const { createLmRouter } = require("../lm/routes");
  const order = { _id: "lms:order:t1", hmsTransactionId: "t1", hmsOrderNumber: "R-1", status: "received", tests: [{ lineNo: 1, name: "CBC" }] };
  const orders = { list: async () => [order, { ...order, _id: "lms:order:t2", hmsTransactionId: "t2" }], get: async () => order };
  const fetchPayment = async (id) => { if (id === "t2") throw new Error("db down"); return paymentSummary(txFrom(settings(), "Civil", ["CBC"])); };
  const app = express();
  app.use((req, res, next) => { req.user = { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech", permissions: { laborders: { view: true } } }; next(); });
  app.use("/lms", createLmRouter({ orders, audit: { record: async () => {} }, backup: {}, fetchTransactions: async () => [], fetchPayment }));
  const server = http.createServer(app); await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const base = `http://127.0.0.1:${server.address().port}/lms`;
    const list = await (await fetch(`${base}/orders`)).json();
    assert.equal(list.orders[0].payment.status, "paid"); assert.equal(list.orders[0].status, "received", "laboratory status is separate");
    assert.equal(list.orders[0].payment.tests[0].price, 800);
    assert.equal(list.orders[1].payment, null);
    const one = await (await fetch(`${base}/orders/t1`)).json();
    assert.equal(one.order.payment.netPayable, 800); assert.equal(one.order.status, "received");
  } finally { await new Promise((r) => server.close(r)); }
});
