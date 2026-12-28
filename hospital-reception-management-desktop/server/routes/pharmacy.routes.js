/**
 * @module Routes/PharmacyRoutes
 * Phase 1: catalogue (categories/medicines/suppliers, pharmacist-managed) + stock batches (sale
 * price travels with the batch; purchase pricing is a separate Super-Admin-only endpoint). Every
 * handler checks its own permission (see server/pharmacy/authorization/access.js) — `authenticateToken`
 * already ran globally before this router is reached (server/index.js).
 */
const express = require("express");
const router = express.Router();

const {
  createCategory, getCategories, editCategory, deleteCategory,
  createProduct, getProducts, editProduct, deleteProduct,
  createDistributor, getDistributors, editDistributor, deleteDistributor, addDistributorLedgerEntry,
} = require("../controllers/pharmacyCatalog.controller");

const {
  createStock, getStock, editStock, restockStock, setStockPurchase, deleteStock, getStockHistory, scanLookup,
} = require("../controllers/pharmacyStock.controller");

const {
  createDispense, getDispenses, refundDispense, getRefunds, settleDispense,
} = require("../controllers/pharmacyDispense.controller");
const {
  getStockSummary, getDashboard, getExpiryReport, getLowStockReport, getValuationReport, getProfitReport,
} = require("../controllers/pharmacyReports.controller");

const {
  createExpenseCategory, getExpenseCategories, editExpenseCategory, deleteExpenseCategory,
  createExpense, getExpenses, deleteExpense,
} = require("../controllers/pharmacyExpenses.controller");

const { effectiveUser } = require("../pharmacy/authorization/access");

// `authenticateToken` (server/index.js) strips `permissions` from `req.user` for staff accounts;
// every handler below checks `req.user.permissions` via `can()`, so it must be restored first.
router.use((req, res, next) => {
  req.user = effectiveUser(req);
  next();
});

// ---- Categories ----
router.get("/pharmacy/categories", getCategories);
router.post("/pharmacy/categories", createCategory);
router.put("/pharmacy/category/:id", editCategory);
router.delete("/pharmacy/category/:id", deleteCategory);

// ---- Products (medicines / injections) ----
router.get("/pharmacy/products", getProducts);
router.post("/pharmacy/products", createProduct);
router.put("/pharmacy/product/:id", editProduct);
router.delete("/pharmacy/product/:id", deleteProduct);

// ---- Distributors (suppliers) ----
router.get("/pharmacy/distributors", getDistributors);
router.post("/pharmacy/distributors", createDistributor);
router.put("/pharmacy/distributor/:id", editDistributor);
router.delete("/pharmacy/distributor/:id", deleteDistributor);
router.post("/pharmacy/distributor/:id/ledger", addDistributorLedgerEntry); // Super Admin only

// ---- Stock (batches) ----
router.get("/pharmacy/stock", getStock);
router.get("/pharmacy/stock/scan/:code", scanLookup);
router.post("/pharmacy/stock", createStock);
router.put("/pharmacy/stock/:id", editStock);
router.put("/pharmacy/stock/:id/restock", restockStock);
router.put("/pharmacy/stock/:id/purchase", setStockPurchase); // Super Admin only
router.delete("/pharmacy/stock/:id", deleteStock);
router.get("/pharmacy/stock/:id/history", getStockHistory);

// ---- Dispense (against a real, already-registered patient; no walk-ins) ----
router.get("/pharmacy/dispense", getDispenses);
router.post("/pharmacy/dispense", createDispense);
router.post("/pharmacy/dispense/:id/refund", refundDispense);
router.put("/pharmacy/dispense/:id/settle", settleDispense);
router.get("/pharmacy/refunds", getRefunds);

// ---- Reports (read-only) ----
router.get("/pharmacy/reports/stock-summary", getStockSummary);
router.get("/pharmacy/reports/dashboard", getDashboard);
router.get("/pharmacy/reports/expiry", getExpiryReport);
router.get("/pharmacy/reports/low-stock", getLowStockReport);
router.get("/pharmacy/reports/valuation", getValuationReport); // Super Admin only (cost data)
router.get("/pharmacy/reports/profit", getProfitReport); // Super Admin only (cost data); government hospitals get applicable:false

// ---- Expenses (the pharmacy's own running costs — separate from HMS's own Expenses module) ----
router.get("/pharmacy/expense-categories", getExpenseCategories);
router.post("/pharmacy/expense-categories", createExpenseCategory);
router.put("/pharmacy/expense-category/:id", editExpenseCategory);
router.delete("/pharmacy/expense-category/:id", deleteExpenseCategory);
router.get("/pharmacy/expenses", getExpenses);
router.post("/pharmacy/expenses", createExpense);
router.delete("/pharmacy/expense/:id", deleteExpense);

module.exports = router;
