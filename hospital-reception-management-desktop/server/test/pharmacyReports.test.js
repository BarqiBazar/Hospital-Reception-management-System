const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Pharmacy reporting: expiry alerts, low-stock/reorder, stock valuation and profit/best-sellers —
 * built to close the gaps flagged in development-utils/Pharmacy-Module-Plan.md (expiry buckets with
 * write-off value, stock valuation at cost, profit/best-sellers, a dedicated low-stock view). Each one
 * is checked for the two things that actually matter here: the Super-Admin-only cost figures never
 * leak to a pharmacist, and a government hospital (free dispensing, no money) gets a sensible flexible
 * answer rather than a crash or a 403.
 */

const owner = (d) => d.admin || d.createdBy;

const pharmacyViews = {
  "pharmacy/byAdminAndType": (docs, opts) => {
    const [key, type] = opts.key || [];
    return docs.filter((d) => !d._deleted && d.type === type && owner(d) === key).map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "pharmacy/byAdminTypeAndDate": (docs, opts) => {
    const a = opts.startkey || [];
    const b = opts.endkey || [];
    const key = a[0];
    const type = a[1];
    const clean = (s) => `${s || ""}`.replace(/\ufff0/g, "");
    const [loDate, hiDate] = [clean(a[2]), clean(b[2])].sort();
    return docs
      .filter((d) => !d._deleted && d.type === type && owner(d) === key)
      .filter((d) => {
        const date = d.dispensedDate || (d.createdAt ? `${d.createdAt}`.slice(0, 10) : null);
        return !!date && date >= loDate && date <= hiDate;
      })
      .map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "pharmacy/byAdminAndOutstanding": (docs, opts) =>
    docs
      .filter((d) => !d._deleted && d.type === "dispense" && d.paymentStatus && d.paymentStatus !== "paid" && owner(d) === opts.key)
      .map((d) => ({ id: d._id, doc: { ...d } })),
};

const settingsViews = {
  "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })),
};

const today = () => new Date().toISOString().slice(0, 10);
const daysFromToday = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

const category = (id, name) => ({ _id: id, type: "category", name, createdBy: "admin-1", createdAt: "2026-01-01" });
const product = (id, name, categoryId, packing) => ({ _id: id, type: "product", name, category_id: categoryId, packing, createdBy: "admin-1", createdAt: "2026-01-01" });
const stock = (id, productId, overrides = {}) => ({
  _id: id, type: "stock", product_id: productId, distributor_id: "dist-1", batchNumber: id,
  regularStock: 0, bonusStock: 0, subQuantity: 0, totalStock: 0, totalPacking: 0, stockWarning: 0,
  purchasePrice: 0, retailPrice: 0, createdBy: "admin-1", createdAt: "2026-01-01", expiryDate: daysFromToday(365),
  ...overrides,
});

const superAdmin = { role: "admin", _id: "admin-1" };
const pharmacist = { role: "staff", adminId: "admin-1", permissions: { pharmacyreports: { view: true }, pharmacycatalog: { view: true } } };

/** Seeds a small, realistic catalogue + two stock situations (low/out of stock, near-expiry) used by
 * every test below, plus one private-hospital dispense for the profit report. */
const seedDocs = () => [
  category("c-tab", "Tablets"),
  category("c-syr", "Syrups"),
  product("p-panadol", "Panadol", "c-tab", 10),
  product("p-syrupx", "Syrup X", "c-syr", 1),
  product("p-vitc", "Vitamin C", "c-tab", 1),
  // Panadol: one thin batch, expiring soon, below its own reorder threshold.
  stock("s-panadol-1", "p-panadol", {
    regularStock: 1, bonusStock: 0, subQuantity: 0, totalStock: 1, totalPacking: 10, stockWarning: 2,
    purchasePrice: 100, retailPrice: 150, expiryDate: daysFromToday(10),
  }),
  // Syrup X: one empty batch (expired, but zero stock so it must NOT appear in the expiry report) and
  // one healthy batch far from expiring — the product overall is NOT low/out, despite one dead batch.
  stock("s-syrupx-1", "p-syrupx", {
    regularStock: 0, bonusStock: 0, subQuantity: 0, totalStock: 0, totalPacking: 0, stockWarning: 5,
    purchasePrice: 50, retailPrice: 80, expiryDate: daysFromToday(-5),
  }),
  stock("s-syrupx-2", "p-syrupx", {
    regularStock: 20, bonusStock: 0, subQuantity: 0, totalStock: 20, totalPacking: 20, stockWarning: 5,
    purchasePrice: 50, retailPrice: 80, expiryDate: daysFromToday(200),
  }),
  // Vitamin C: genuinely out of stock everywhere.
  stock("s-vitc-1", "p-vitc", {
    regularStock: 0, bonusStock: 0, subQuantity: 0, totalStock: 0, totalPacking: 0, stockWarning: 3,
    purchasePrice: 20, retailPrice: 30, expiryDate: daysFromToday(-1),
  }),
  {
    _id: "dispense-1", type: "dispense", hospitalType: "private", dispensedDate: today(), createdAt: `${today()}T10:00:00.000Z`,
    createdBy: "admin-1", totalAmount: 150, netAmount: 140, refundedAmount: 0, paymentStatus: "paid",
    items: [{ product_id: "p-panadol", stock_id: "s-panadol-1", qty: 1, unit: "pack", qtyUnits: 10 }],
  },
];

const load = (settingsDoc, seed = seedDocs()) => {
  const dbPharmacy = new FakeDb(pharmacyViews).seed(seed);
  const dbSettings = new FakeDb(settingsViews).seed([settingsDoc]);
  mockDbConfig({ dbPharmacy, dbSettings });
  // pharmacyReports.controller.js imports scopeKey/listByType/listByTypeInRange from
  // pharmacyCatalog.controller.js — `freshRequire` only clears ITS OWN target, so that cross-import
  // would otherwise keep pointing at whichever db/config was live the first time this process loaded
  // it. Refresh it first so every test here truly gets its own seed, not a stale earlier one.
  freshRequire("controllers/pharmacyCatalog.controller");
  const controller = freshRequire("controllers/pharmacyReports.controller");
  return { dbPharmacy, dbSettings, controller };
};

const privateSettings = { _id: "set-1", createdBy: "admin-1", hospitalType: "private" };
const governmentSettings = { _id: "set-1", createdBy: "admin-1", hospitalType: "government" };

// ---------------- Expiry report ----------------

test("expiry report lists only batches in hand, bucketed by days left, cost hidden from a pharmacist", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getExpiryReport(req, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.showCost, false);
  const names = res.body.rows.map((r) => r.name).sort();
  // Syrup X's empty, expired batch must not appear — it has nothing left to write off.
  assert.deepStrictEqual(names, ["Panadol"]);
  assert.strictEqual(res.body.rows[0].bucket, "critical"); // expires in 10 days
  assert.strictEqual(res.body.rows[0].costValue, undefined, "a pharmacist must never see write-off cost");
  assert.strictEqual(res.body.summary.criticalCount, 1);
  assert.strictEqual(res.body.summary.expiredValue, undefined);
});

test("expiry report shows write-off cost value to the Super Admin", async () => {
  const { controller } = load(privateSettings);
  const req = { user: superAdmin, query: {} };
  const res = mockRes();
  await controller.getExpiryReport(req, res);
  assert.strictEqual(res.body.showCost, true);
  assert.strictEqual(res.body.rows[0].costValue, 100); // 1 pack x purchasePrice 100
  assert.strictEqual(res.body.summary.criticalValue, 100);
});

test("expiry report refuses a caller with no pharmacy reports permission at all", async () => {
  const { controller } = load(privateSettings);
  const req = { user: { role: "staff", adminId: "admin-1", permissions: {} }, query: {} };
  const res = mockRes();
  await controller.getExpiryReport(req, res);
  assert.strictEqual(res.statusCode, 403);
});

// ---------------- Low-stock report ----------------

test("low-stock report aggregates per medicine across batches — a dead empty batch doesn't flag a product that's fine overall", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getLowStockReport(req, res);
  assert.strictEqual(res.statusCode, 200);
  const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r]));
  assert.strictEqual(byName["Panadol"].status, "low"); // remaining 1 <= threshold 2
  assert.strictEqual(byName["Vitamin C"].status, "out"); // remaining 0
  assert.strictEqual(byName["Syrup X"], undefined, "20 remaining against a threshold of 10 is fine");
  assert.strictEqual(res.body.outCount, 1);
  assert.strictEqual(res.body.lowCount, 1);
});

// ---------------- Stock valuation (Super Admin only) ----------------

test("stock valuation is refused to a pharmacist outright — the whole report is cost data", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getValuationReport(req, res);
  assert.strictEqual(res.statusCode, 403);
});

test("stock valuation totals cost (and, in a private hospital, retail) across every batch in hand", async () => {
  const { controller } = load(privateSettings);
  const req = { user: superAdmin, query: {} };
  const res = mockRes();
  await controller.getValuationReport(req, res);
  assert.strictEqual(res.statusCode, 200);
  // Panadol: 1 x 100 = 100. Syrup X: 20 x 50 = 1000 (the empty batch contributes nothing). Vitamin C: 0.
  assert.strictEqual(res.body.totals.costValue, 1100);
  assert.strictEqual(res.body.totals.retailValue, 1750); // 1x150 + 20x80
  assert.strictEqual(res.body.hospitalType, "private");
});

test("stock valuation in a government hospital still totals cost — a free hospital still owns the stock — but no retail value", async () => {
  const { controller } = load(governmentSettings);
  const req = { user: superAdmin, query: {} };
  const res = mockRes();
  await controller.getValuationReport(req, res);
  assert.strictEqual(res.body.totals.costValue, 1100);
  assert.strictEqual(res.body.totals.retailValue, 0);
});

test("stock valuation's category filter narrows the same totals", async () => {
  const { controller } = load(privateSettings);
  const req = { user: superAdmin, query: { category_id: "c-tab" } };
  const res = mockRes();
  await controller.getValuationReport(req, res);
  const names = res.body.rows.map((r) => r.name);
  assert.ok(names.includes("Panadol") && !names.includes("Syrup X"));
});

// ---------------- Profit / best-sellers (Super Admin only, private hospitals only) ----------------

test("profit report is refused to a pharmacist outright", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getProfitReport(req, res);
  assert.strictEqual(res.statusCode, 403);
});

test("a government hospital's profit report says so plainly instead of 403ing or crashing — nothing to report, not an error", async () => {
  const { controller } = load(governmentSettings);
  const req = { user: superAdmin, query: { period: "custom", startDate: today(), endDate: today() } };
  const res = mockRes();
  await controller.getProfitReport(req, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.applicable, false);
  assert.deepStrictEqual(res.body.rows, []);
  assert.strictEqual(res.body.totals.netRevenue, 0);
});

test("a private hospital's profit report computes revenue, cost and profit per medicine for the window", async () => {
  const { controller } = load(privateSettings);
  const req = { user: superAdmin, query: { period: "custom", startDate: today(), endDate: today() } };
  const res = mockRes();
  await controller.getProfitReport(req, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.applicable, true);
  assert.strictEqual(res.body.rows.length, 1);
  const row = res.body.rows[0];
  assert.strictEqual(row.name, "Panadol");
  assert.strictEqual(row.revenue, 150); // 1 pack x retailPrice 150
  assert.strictEqual(row.cost, 100);    // 1 pack x purchasePrice 100
  assert.strictEqual(row.profit, 50);
  assert.strictEqual(res.body.totals.netRevenue, 140); // the dispense's own net (post-discount) figure
  assert.deepStrictEqual(res.body.bestSellers.map((r) => r.name), ["Panadol"]);
});

// ---------------- Stock Summary's low-stock flag (bug fix) ----------------

test("stock summary's low-stock flag reads the batch-level reorder threshold, not a nonexistent product field", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getStockSummary(req, res);
  assert.strictEqual(res.statusCode, 200);
  const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r]));
  assert.strictEqual(byName["Panadol"].lowStock, true, "1 remaining against a reorder point of 2 must flag low stock");
  assert.strictEqual(byName["Syrup X"].lowStock, false);
  assert.strictEqual(byName["Vitamin C"].lowStock, true);
});

// ---------------- Dashboard's low-stock chart data ----------------

test("dashboard lists low-stock medicines aggregated per product, most critical (out of stock) first", async () => {
  const { controller } = load(privateSettings);
  const req = { user: pharmacist, query: {} };
  const res = mockRes();
  await controller.getDashboard(req, res);
  assert.strictEqual(res.statusCode, 200);
  const names = res.body.lowStockItems.map((r) => r.name);
  assert.deepStrictEqual(names, ["Vitamin C", "Panadol"], "out of stock before merely low, Syrup X excluded (fine overall)");
  const byName = Object.fromEntries(res.body.lowStockItems.map((r) => [r.name, r]));
  assert.strictEqual(byName["Panadol"].remaining, 1);
  assert.strictEqual(byName["Panadol"].threshold, 2);
  assert.strictEqual(byName["Vitamin C"].remaining, 0);
});
