/**
 * Payment summary of ONE HMS transaction, for the laboratory screens and the patient token.
 *
 * Pure and read-only. It never changes a transaction and never invents a payment: every figure is taken from the
 * transaction the server priced and wrote at the desk (the test prices in `fee.tests` are SNAPSHOTS taken at that moment,
 * so a later change of the catalogue price cannot alter them).
 *
 * HMS records a visit as a single settlement at the desk (record-only fee collection): the patient pays the net amount, or a
 * Health Card programme owes part of it. There are no instalments and no per-test payments, so every test of an order shares
 * the order's payment status; `allocation` says so.
 *
 *   net payable   = total test charges - discount                       (the stored grandTotal)
 *   outstanding   = net payable - paid by patient - covered by programme, never below zero
 *
 * MIRROR of server/utils/paymentSummary.js (the server owns the rules; the token needs the same arithmetic on screen). A parity test
 * (test/paymentSummaryParity.test.js) runs both on the same transactions and requires identical results.
 */
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const paymentSummary = (tx) => {
  if (!tx || typeof tx !== "object") return null;
  // A test billed by attribute carries the attributes (and their own prices) the desk charged; a whole-test line has none.
  const attributesOf = (t) => (Array.isArray(t.attributes) && t.attributes.length ? t.attributes.map((a) => ({ name: String((a && a.name) || ""), price: r2(a && a.price) })) : null);
  // ...and the snapshot of how its price was made (selected total, full price, minimum percentage and price): what a later receipt shows.
  const pricingOf = (p) => (p && typeof p === "object" ? { selectedTotal: r2(p.selectedTotal), fullPrice: r2(p.fullPrice), minPercent: Number(p.minPercent) || 0, minPrice: r2(p.minPrice), minimumApplied: !!p.minimumApplied, finalPrice: r2(p.finalPrice) } : null);
  const tests = (Array.isArray(tx.fee && tx.fee.tests) ? tx.fee.tests : []).map((t) => { const attrs = attributesOf(t); const pr = attrs ? pricingOf(t.pricing) : null; return { id: t.id || null, name: String(t.name || ""), price: r2(t.price), ...(attrs ? { attributes: attrs } : {}), ...(pr ? { pricing: pr } : {}) }; });
  const totalCharges = r2(tests.reduce((s, t) => s + t.price, 0));
  const net = r2(tx.grandTotal !== undefined ? tx.grandTotal : totalCharges);
  const discount = r2(tx.discount !== undefined ? tx.discount : Math.max(0, totalCharges - net));
  const programme = r2(tx.fee && tx.fee.programme);
  const paid = r2(r2(tx.paidAmount) + r2(tx.collectedLater));
  // The later payments of a balance, in the order received. Absent for a visit settled once at the desk.
  const payments = (Array.isArray(tx.collections) ? tx.collections : []).map((c) => ({ amount: r2(c && c.amount), method: (c && c.method) || "", ref: (c && c.ref) || "", at: (c && c.receivedAt) || null, by: (c && c.receivedBy && c.receivedBy.name) || "" }));
  const outstanding = Math.max(0, r2(net - paid - programme));
  const reversed = ["void", "delete", "refund"].includes(tx.status) ? tx.status : null;

  let status;
  if (reversed) status = reversed === "refund" ? "refunded" : "voided";
  else if (net <= 0) status = "free";
  else if (outstanding <= 0) status = paid <= 0 && programme > 0 ? "covered" : "paid";
  else if (paid + programme > 0) status = "partial";
  else status = "unpaid";

  return {
    currency: "PKR", status, allocation: "order",
    totalCharges, discount, netPayable: net, amountPaid: paid, coveredByProgramme: programme, outstanding,
    receiptNumber: tx.receiptNumber || tx.orderNumber || "", paymentMethod: tx.paymentMethod || "", paymentRef: tx.paymentRef || "",
    receivedBy: (tx.createdByUser && tx.createdByUser.name) || "",
    at: tx.createdAt || null,
    tests: tests.map((t) => ({ ...t, paymentStatus: status })),
    ...(payments.length ? { payments } : {}),
  };
};

const PAYMENT_LABELS = { paid: "Paid", partial: "Partially paid", unpaid: "Unpaid", covered: "Covered by Health Card", free: "No charge", refunded: "Refunded", voided: "Voided" };

export { paymentSummary, PAYMENT_LABELS, r2 };
