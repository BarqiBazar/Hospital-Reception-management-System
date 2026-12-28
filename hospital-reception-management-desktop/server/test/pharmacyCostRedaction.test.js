const { test } = require("node:test");
const assert = require("node:assert");
const { redactCost, stripCost, COST_FIELDS } = require("../pharmacy/common/redactCost");

/** A stock batch as pharmacyStock.controller.js stores it — purchase-cost fields plus the one field
 * (retailPrice) that must survive redaction so the pharmacist can still see what to charge. */
const stockDoc = () => ({
  _id: "s1", type: "stock", batchNumber: "B-1",
  retailPrice: 150, purchasePrice: 90, tradePrice: 100, decreaseSalePercent: 2, withHoldingTax: 1,
});
const distributorDoc = () => ({
  _id: "d1", type: "distributor", title: "Acme Pharma",
  ledger: [{ kind: "invoice", amount: 500 }], outstandingBalance: 500,
});

const pharmacist = { role: "staff", permissions: {} };
const superAdmin = { role: "admin" };
// pharmacy.purchase.* is admin-only at the `can()` level regardless of a staff account's own
// `permissions` object (server/pharmacy/authorization/access.js) — there is no staff bypass to test.
const pharmacistWithTamperedPermissions = { role: "staff", permissions: { pharmacypurchase: { view: true, manage: true } } };

test("a pharmacist (no pharmacy.purchase.*) never receives purchase-cost fields", () => {
  const out = redactCost(pharmacist, stockDoc());
  for (const f of COST_FIELDS) assert.strictEqual(out[f], undefined, `${f} leaked to a pharmacist`);
  assert.strictEqual(out.retailPrice, 150, "retailPrice must survive — the pharmacist charges from it");
});

test("a distributor's financial ledger and its running balance never reach a pharmacist", () => {
  const out = redactCost(pharmacist, distributorDoc());
  assert.strictEqual(out.ledger, undefined);
  assert.strictEqual(out.outstandingBalance, undefined);
});

test("the Super Admin sees cost fields intact", () => {
  const out = redactCost(superAdmin, stockDoc());
  assert.strictEqual(out.purchasePrice, 90);
  assert.strictEqual(out.tradePrice, 100);
});

test("a staff account can never see cost fields even if its own `permissions` object is tampered with", () => {
  const out = redactCost(pharmacistWithTamperedPermissions, stockDoc());
  for (const f of COST_FIELDS) assert.strictEqual(out[f], undefined);
});

test("redaction recurses through arrays (a stock list, a dispense history list, etc.)", () => {
  const out = stripCost([stockDoc(), stockDoc()]);
  assert.strictEqual(out.length, 2);
  out.forEach((s) => assert.strictEqual(s.purchasePrice, undefined));
});

test("redaction reaches nested snapshots (a stockhistory entry's stock_snapshot/changes)", () => {
  const entry = {
    type: "stockhistory",
    stock_snapshot: stockDoc(),
    previous_snapshot: stockDoc(),
    changes: { purchasePrice: { old: 80, new: 90 } },
  };
  const out = stripCost(entry);
  assert.strictEqual(out.stock_snapshot.purchasePrice, undefined);
  assert.strictEqual(out.previous_snapshot.tradePrice, undefined);
  assert.strictEqual(out.changes.purchasePrice, undefined);
});
