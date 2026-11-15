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

test("the worked example: 800 + 1200 + 300 = 2300, paid 1000, remaining 1300, PARTIALLY PAID", () => {
  const s = ui(T({ paidAmount: 1000 }));
  assert.deepEqual([s.totalCharges, s.amountPaid, s.outstanding, s.status], [2300, 1000, 1300, "partial"]);
});
