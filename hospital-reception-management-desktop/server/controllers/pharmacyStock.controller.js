/**
 * @module Controllers/PharmacyStock
 * Stock batches: physical fields (pharmacist-managed; `retailPrice` travels WITH them, required only
 * in private hospitals) + purchase-cost fields (Super Admin only, entered separately via
 * `setStockPurchase`, never gating the pharmacist). See development-utils/Pharmacy-Module-Plan.md
 * §3/§4 for the full rule set.
 */
const { dbPharmacy, dbSettings } = require("../db/config");
const { v4: uuid } = require("uuid");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");
const { redactCost } = require("../pharmacy/common/redactCost");
const { scopeKey, listByType, findOwnedDoc } = require("./pharmacyCatalog.controller");

const canManageCatalog = (user) => can(user, "pharmacy.catalog.manage");
const canViewStock = (user) => can(user, "pharmacy.catalog.view") || can(user, "pharmacy.catalog.manage")
  || can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create");
const canManagePurchase = (user) => can(user, "pharmacy.purchase.manage");

const getHospitalType = async (key) => {
  const res = await dbSettings.query("settings/byUserId", { key, include_docs: true });
  return res.rows[0]?.doc?.hospitalType === "private" ? "private" : "government";
};

const computeStockTotals = (packing, regularStock, bonusStock, subQuantity) => {
  const looseAsPacks = packing > 0 ? subQuantity / packing : 0;
  const totalStock = regularStock + bonusStock + looseAsPacks;
  return { totalStock, totalPacking: Math.round(packing * totalStock) };
};

const createStock = async (req, res) => {
  try {
    if (!canManageCatalog(req.user)) {
      return res.status(403).json({ message: "You do not have permission to add stock." });
    }
    const key = scopeKey(req);
    const { product_id, distributor_id, batchNumber, expiryDate, barcode, qrCode } = req.body;

    const product = await findOwnedDoc(key, "product", product_id);
    if (!product) return res.status(404).json({ message: "Medicine not found.", field: "product_id" });
    const distributor = await findOwnedDoc(key, "distributor", distributor_id);
    if (!distributor) return res.status(404).json({ message: "Supplier not found.", field: "distributor_id" });
    if (!`${batchNumber || ""}`.trim()) return res.status(400).json({ message: "A batch number is required.", field: "batchNumber" });
    if (!expiryDate) return res.status(400).json({ message: "An expiry date is required.", field: "expiryDate" });

    const hospitalType = await getHospitalType(key);
    const retailPriceRaw = req.body.retailPrice;
    if (hospitalType === "private" && !(Number(retailPriceRaw) > 0)) {
      return res.status(400).json({ message: "A sale price is required for a private hospital.", field: "retailPrice" });
    }

    const packing = Number(product.packing) || 1;
    const regularStock = Number(req.body.regularStock) || 0;
    const bonusStock = Number(req.body.bonusStock) || 0;
    const subQuantity = Number(req.body.subQuantity) || 0;
    const { totalStock, totalPacking } = computeStockTotals(packing, regularStock, bonusStock, subQuantity);

    const stock = {
      _id: uuid(),
      type: "stock",
      product_id: product._id,
      distributor_id: distributor._id,
      batchNumber: batchNumber.trim(),
      expiryDate,
      regularStock, bonusStock, subQuantity, totalStock, totalPacking,
      stockWarning: Number(req.body.stockWarning) || Math.ceil(totalStock * 0.1),
      barcode: `${barcode || ""}`.trim(),
      qrCode: `${qrCode || ""}`.trim(),
      status: totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
      // The ONE price field the pharmacist ever sets. Government hospitals never charge, so nothing
      // is stored there.
      retailPrice: hospitalType === "private" ? Number(retailPriceRaw) : 0,
      // Purchase-cost fields start empty; only setStockPurchase (Super Admin only) ever writes them.
      purchasePrice: 0, tradePrice: 0, decreaseSalePercent: 0, withHoldingTax: 0,
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") stock.admin = req.user.adminId;
    await dbPharmacy.put(stock);
    res.status(201).json({ message: "Stock added successfully", stock: redactCost(req.user, stock) });
  } catch (err) {
    logError("PHARMACY STOCK - CREATE STOCK: ", err.message);
    res.status(500).json({ message: "Error adding stock", error: err.message });
  }
};

const getStock = async (req, res) => {
  try {
    if (!canViewStock(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view pharmacy stock." });
    }
    const key = scopeKey(req);
    const [stocks, products, distributors] = await Promise.all([
      listByType(key, "stock"), listByType(key, "product"), listByType(key, "distributor"),
    ]);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const distributorMap = Object.fromEntries(distributors.map((d) => [d._id, d]));
    const filter = `${req.query.filter || ""}`.toLowerCase();

    let enriched = stocks.map((s) => ({
      ...s,
      product: productMap[s.product_id] || null,
      distributor: distributorMap[s.distributor_id] ? { _id: s.distributor_id, title: distributorMap[s.distributor_id].title } : null,
    }));
    if (filter) {
      enriched = enriched.filter((s) =>
        s.product?.name?.toLowerCase().includes(filter) ||
        s.batchNumber?.toLowerCase().includes(filter) ||
        s.distributor?.title?.toLowerCase().includes(filter));
    }
    enriched.sort((a, b) => (a.product?.name || "").localeCompare(b.product?.name || ""));
    res.status(200).json({ stock: redactCost(req.user, enriched), stockCount: enriched.length });
  } catch (err) {
    logError("PHARMACY STOCK - GET STOCK: ", err.message);
    res.status(500).json({ message: "Error fetching stock", error: err.message });
  }
};

const editStock = async (req, res) => {
  try {
    if (!canManageCatalog(req.user)) return res.status(403).json({ message: "You do not have permission to edit stock." });
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "stock", req.params.id);
    if (!existing) return res.status(404).json({ message: "Stock batch not found." });

    const hospitalType = await getHospitalType(key);
    let retailPrice = existing.retailPrice;
    if (req.body.retailPrice !== undefined) {
      if (hospitalType === "private" && !(Number(req.body.retailPrice) > 0)) {
        return res.status(400).json({ message: "A sale price is required for a private hospital.", field: "retailPrice" });
      }
      retailPrice = hospitalType === "private" ? Number(req.body.retailPrice) : 0;
    }

    const product = await findOwnedDoc(key, "product", existing.product_id);
    const packing = Number(product?.packing) || 1;
    const regularStock = req.body.regularStock !== undefined ? Number(req.body.regularStock) : existing.regularStock;
    const bonusStock = req.body.bonusStock !== undefined ? Number(req.body.bonusStock) : existing.bonusStock;
    const subQuantity = req.body.subQuantity !== undefined ? Number(req.body.subQuantity) : existing.subQuantity;
    const { totalStock, totalPacking } = computeStockTotals(packing, regularStock, bonusStock, subQuantity);

    const updated = {
      ...existing,
      batchNumber: req.body.batchNumber !== undefined ? `${req.body.batchNumber}`.trim() : existing.batchNumber,
      expiryDate: req.body.expiryDate || existing.expiryDate,
      regularStock, bonusStock, subQuantity, totalStock, totalPacking,
      stockWarning: req.body.stockWarning !== undefined ? Number(req.body.stockWarning) : existing.stockWarning,
      barcode: req.body.barcode !== undefined ? `${req.body.barcode}`.trim() : existing.barcode,
      qrCode: req.body.qrCode !== undefined ? `${req.body.qrCode}`.trim() : existing.qrCode,
      retailPrice,
      status: totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
      updatedBy: req.user._id,
      updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Stock updated successfully", stock: redactCost(req.user, updated) });
  } catch (err) {
    logError("PHARMACY STOCK - EDIT STOCK: ", err.message);
    res.status(500).json({ message: "Error updating stock", error: err.message });
  }
};

/** Super-Admin-only: purchase price / trade price / decrease-sale % / withholding tax. Never gates the pharmacist. */
const setStockPurchase = async (req, res) => {
  try {
    if (!canManagePurchase(req.user)) return res.status(403).json({ message: "You do not have permission to manage purchase pricing." });
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "stock", req.params.id);
    if (!existing) return res.status(404).json({ message: "Stock batch not found." });
    const updated = {
      ...existing,
      purchasePrice: Number(req.body.purchasePrice) || 0,
      tradePrice: Number(req.body.tradePrice) || Number(req.body.purchasePrice) || 0,
      decreaseSalePercent: Number(req.body.decreaseSalePercent) || 0,
      withHoldingTax: Number(req.body.withHoldingTax) || 0,
      updatedBy: req.user._id,
      updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Purchase pricing saved", stock: updated });
  } catch (err) {
    logError("PHARMACY STOCK - SET PURCHASE: ", err.message);
    res.status(500).json({ message: "Error saving purchase pricing", error: err.message });
  }
};

const deleteStock = async (req, res) => {
  try {
    if (!canManageCatalog(req.user)) return res.status(403).json({ message: "You do not have permission to delete stock." });
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "stock", req.params.id);
    if (!existing) return res.status(404).json({ message: "Stock batch not found." });
    await dbPharmacy.remove(existing);
    res.status(200).json({ message: "Stock deleted successfully" });
  } catch (err) {
    logError("PHARMACY STOCK - DELETE STOCK: ", err.message);
    res.status(500).json({ message: "Error deleting stock", error: err.message });
  }
};

module.exports = { createStock, getStock, editStock, setStockPurchase, deleteStock };
