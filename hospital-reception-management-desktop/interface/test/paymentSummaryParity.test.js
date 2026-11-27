/**
 * The token's payment arithmetic (interface mirror) must equal the server's, on the same transactions.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { paymentSummary as ui } from "../src/utils/paymentSummary.js";

const server = createRequire(import.meta.url)("../../server/utils/paymentSummary.js").paymentSummary;
const T = (over) => ({ _id: "t", receiptNumber: "R-1", status: "paid", createdByUser: { name: "Cashier" }, fee: { tests: [{ name: "CBC", price: 800 }, { name: "LFT", price: 1200 }, { name: "ESR", price: 300 }], programme: 0 }, discount: 0, grandTotal: 2300, paidAmount: 2300, ...over });

test("interface and server summaries are identical for paid, partial, unpaid, discounted, overpaid, programme, free and reversed transactions", () => {
  const cases = [T({}), T({ paidAmount: 1000 }), T({ paidAmount: 0 }), T({ discount: 300, grandTotal: 2000, paidAmount: 2000 }), T({ paidAmount: 5000 }),
    T({ fee: { tests: [{ name: "CBC", price: 800 }], programme: 800 }, grandTotal: 800, paidAmount: 0 }), T({ grandTotal: 0, paidAmount: 0 }), T({ status: "void" }), T({ status: "refund" }), T({ fee: undefined })];
  for (const c of cases) assert.deepEqual(ui(c), server(c));
});

test("attribute-billed tests keep their attributes and individual prices, identically on both sides", () => {
  const c = T({ fee: { tests: [{ id: "cbc", name: "CBC", price: 260, attributes: [{ id: "CBC:HB", code: "HB", name: "Hemoglobin", price: 150 }, { id: "CBC:WBC", code: "WBC", name: "WBC count", price: 110 }] }, { name: "ESR", price: 300 }], programme: 0 }, grandTotal: 560, paidAmount: 560 });
  assert.deepEqual(ui(c), server(c));
  const s = ui(c);
  assert.deepEqual(s.tests[0].attributes, [{ name: "Hemoglobin", price: 150 }, { name: "WBC count", price: 110 }]);
  assert.equal(s.tests[1].attributes, undefined);
  assert.equal(s.totalCharges, 560);
});

test("the worked example: 800 + 1200 + 300 = 2300, paid 1000, remaining 1300, PARTIALLY PAID", () => {
  const s = ui(T({ paidAmount: 1000 }));
  assert.deepEqual([s.totalCharges, s.amountPaid, s.outstanding, s.status], [2300, 1000, 1300, "partial"]);
});

test("a minimum-priced test keeps its pricing snapshot (selected total, full price, percentage, minimum price, applied), identically on both sides", () => {
  const pricing = { model: "attributes", selectedTotal: 250, fullPrice: 1000, minPercent: 40, minPrice: 400, minimumApplied: true, finalPrice: 400 };
  const c = T({ fee: { tests: [{ id: "cbc", name: "CBC", price: 400, attributes: [{ id: "CBC:HB", code: "HB", name: "Hemoglobin", price: 250 }], pricing }, { name: "ESR", price: 300 }], programme: 0 }, grandTotal: 700, paidAmount: 700 });
  assert.deepEqual(ui(c), server(c));
  const s = ui(c);
  assert.deepEqual(s.tests[0].pricing, { selectedTotal: 250, fullPrice: 1000, minPercent: 40, minPrice: 400, minimumApplied: true, finalPrice: 400 });
  assert.equal(s.tests[0].price, 400); assert.equal(s.totalCharges, 700);
  assert.equal(s.tests[1].pricing, undefined, "a whole-test line has no snapshot");
});

test("a balance collected later counts as paid, with each payment listed, identically on both sides", () => {
  const c = T({ paidAmount: 300, collectedLater: 700, balance: { patientDue: 2300 }, collections: [
    { id: "a", amount: 500, method: "cash", receivedAt: "2026-11-27T09:00:00.000Z", receivedBy: { name: "Reception Two" } },
    { id: "b", amount: 200, method: "bank_transfer", ref: "TRX", receivedAt: "2026-11-28T09:00:00.000Z", receivedBy: { name: "Accounts" } }] });
  assert.deepEqual(ui(c), server(c));
  const s = ui(c);
  assert.deepEqual([s.amountPaid, s.outstanding, s.status], [1000, 1300, "partial"]);
  assert.deepEqual(s.payments.map((p) => [p.amount, p.by]), [[500, "Reception Two"], [200, "Accounts"]]);
  assert.equal(ui(T({})).payments, undefined, "a visit settled once has no payment list");
});
