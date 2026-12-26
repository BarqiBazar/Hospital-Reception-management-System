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
  createDistributor, getDistributors, editDistributor, deleteDistributor,
} = require("../controllers/pharmacyCatalog.controller");

const {
  createStock, getStock, editStock, setStockPurchase, deleteStock,
} = require("../controllers/pharmacyStock.controller");

const { createDispense, getDispenses } = require("../controllers/pharmacyDispense.controller");
const { getStockSummary, getDashboard } = require("../controllers/pharmacyReports.controller");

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

// ---- Stock (batches) ----
router.get("/pharmacy/stock", getStock);
router.post("/pharmacy/stock", createStock);
router.put("/pharmacy/stock/:id", editStock);
router.put("/pharmacy/stock/:id/purchase", setStockPurchase); // Super Admin only
router.delete("/pharmacy/stock/:id", deleteStock);

// ---- Dispense (against a real, already-registered patient; no walk-ins) ----
router.get("/pharmacy/dispense", getDispenses);
router.post("/pharmacy/dispense", createDispense);

// ---- Reports (read-only) ----
router.get("/pharmacy/reports/stock-summary", getStockSummary);
router.get("/pharmacy/reports/dashboard", getDashboard);

module.exports = router;
