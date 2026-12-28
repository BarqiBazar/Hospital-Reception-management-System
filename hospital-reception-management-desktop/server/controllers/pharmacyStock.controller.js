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
const { scopeKey, listByType, findOwnedDoc, listByTypeInRange, countByTypeInRange, bumpTotalCount, getCachedList, invalidateCatalog } = require("./pharmacyCatalog.controller");

const canManageCatalog = (user) => can(user, "pharmacy.catalog.manage");
const canViewStock = (user) => can(user, "pharmacy.catalog.view") || can(user, "pharmacy.catalog.manage")
  || can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create");
const canManagePurchase = (user) => can(user, "pharmacy.purchase.manage");

/**
 * Append-only audit trail for one stock batch (a `stockhistory` doc in the same `dbPharmacy` db,
 * read back via `pharmacy/byAdminTypeAndStockId`). Mirrors the shape of the dead generic
 * stockHistory.controller.js (stock_snapshot/previous_snapshot/changes/performedBy) but lives inside
 * the Pharmacy module's own db so it shares its scoping, cost-redaction and date-indexed views
 * instead of a second, disconnected database. Never throws — a logging failure must not break the
 * stock mutation it is recording.
 */
const recordStockHistory = async (key, user, { stock, previous = null, action, reason = "" }) => {
  try {
    const entry = {
      _id: uuid(),
      type: "stockhistory",
      stock_id: stock._id,
      action, // CREATE | UPDATE | PURCHASE_PRICING_SET | DISPENSE | RETURN_TO_STOCK | DELETE
      stock_snapshot: { ...stock, _rev: undefined },
      previous_snapshot: previous ? { ...previous, _rev: undefined } : null,
      changes: getStockChanges(previous, stock),
      performedBy: { userId: user._id, username: user.name || user.username || "Unknown", role: user.role },
      reason,
      createdAt: new Date().toISOString(),
      createdBy: user._id,
    };
    if (user.role !== "admin") entry.admin = user.adminId;
    await dbPharmacy.put(entry);
  } catch (e) {
    logError("PHARMACY STOCK - RECORD HISTORY: ", e.message);
  }
};

/** Compare two stock snapshots and return only the fields that actually changed. */
const getStockChanges = (oldStock, newStock) => {
  const changes = {};
  if (!oldStock) return changes;
  const fields = [
    "regularStock", "bonusStock", "subQuantity", "totalStock", "totalPacking", "stockWarning",
    "purchasePrice", "retailPrice", "tradePrice", "decreaseSalePercent", "withHoldingTax",
    "batchNumber", "expiryDate", "status",
  ];
  for (const field of fields) {
    if (oldStock[field] !== newStock[field]) changes[field] = { old: oldStock[field], new: newStock[field] };
  }
  return changes;
};

// Effective pharmacy billing: settings.pharmacyBillingMode ("auto"/"paid"/"free", Super-Admin-only, see
// updatePharmacyBillingMode) overrides the hospital's own niche for pharmacy specifically — e.g. a
// COVID/government hospital that still needs to sell certain medicines for a price.
const getHospitalType = async (key) => {
  const res = await dbSettings.query("settings/byUserId", { key, include_docs: true });
  const doc = res.rows[0]?.doc;
  if (doc?.pharmacyBillingMode === "paid") return "private";
  if (doc?.pharmacyBillingMode === "free") return "government";
  return doc?.hospitalType === "private" ? "private" : "government";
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

    const hospitalType = await getHospitalType(key);

    // A supplier is required in a private hospital (it buys from tracked distributors) but optional in
    // a government hospital, which often receives stock from central/provincial supply with no single
    // distributor to record.
    let distributor = null;
    if (`${distributor_id || ""}`.trim()) {
      distributor = await findOwnedDoc(key, "distributor", distributor_id);
      if (!distributor) return res.status(404).json({ message: "Supplier not found.", field: "distributor_id" });
    } else if (hospitalType === "private") {
      return res.status(400).json({ message: "A supplier is required.", field: "distributor_id" });
    }

    if (!`${batchNumber || ""}`.trim()) return res.status(400).json({ message: "A batch number is required.", field: "batchNumber" });
    if (!expiryDate) return res.status(400).json({ message: "An expiry date is required.", field: "expiryDate" });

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
      distributor_id: distributor?._id || null,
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
      purchasePrice: 0, tradePrice: 0, decreaseSalePercent: 0, withHoldingTax: 0, purchaseDate: null,
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") stock.admin = req.user.adminId;
    await dbPharmacy.put(stock);
    bumpTotalCount(key, "stock", 1);
    invalidateCatalog(key, "stock");
    await recordStockHistory(key, req.user, { stock, action: "CREATE" });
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
    const filter = `${req.query.filter || ""}`.toLowerCase();

    // FAST PATH (no search text): page straight off `byAdminTypeAndDate` — same DB-side skip/limit
    // indexing the patient list uses — instead of fetching every batch (plus every medicine and every
    // supplier, for the join below) on every load. Only the names referenced by THIS page are looked
    // up, not the whole catalogue.
    if (!filter) {
      const page = Math.max(parseInt(req.query.page) || 0, 0);
      const rows = Math.max(parseInt(req.query.rows) || 10, 1);
      const [stocks, stockCount] = await Promise.all([
        listByTypeInRange(key, "stock", { skip: page * rows, limit: rows }),
        countByTypeInRange(key, "stock"),
      ]);
      const productIds = [...new Set(stocks.map((s) => s.product_id))];
      const distributorIds = [...new Set(stocks.map((s) => s.distributor_id))];
      const [productDocs, distributorDocs] = await Promise.all([
        Promise.all(productIds.map((id) => findOwnedDoc(key, "product", id))),
        Promise.all(distributorIds.map((id) => findOwnedDoc(key, "distributor", id))),
      ]);
      const productMap = Object.fromEntries(productDocs.filter(Boolean).map((p) => [p._id, p]));
      const distributorMap = Object.fromEntries(distributorDocs.filter(Boolean).map((d) => [d._id, d]));
      const enriched = stocks.map((s) => ({
        ...s,
        product: productMap[s.product_id] || null,
        distributor: distributorMap[s.distributor_id] ? { _id: s.distributor_id, title: distributorMap[s.distributor_id].title } : null,
      }));
      return res.status(200).json({ stock: redactCost(req.user, enriched), stockCount });
    }

    // Filtered search: no text index yet, so this path still scans the whole collection once — served
    // from the in-memory catalogue cache (see getCachedList) instead of a fresh view query every time.
    const [stocksAll, products, distributors] = await Promise.all([
      getCachedList(key, "stock"), getCachedList(key, "product"), listByType(key, "distributor"),
    ]);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const distributorMap = Object.fromEntries(distributors.map((d) => [d._id, d]));
    let enriched = stocksAll.map((s) => ({
      ...s,
      product: productMap[s.product_id] || null,
      distributor: distributorMap[s.distributor_id] ? { _id: s.distributor_id, title: distributorMap[s.distributor_id].title } : null,
    }));
    enriched = enriched.filter((s) =>
      s.product?.name?.toLowerCase().includes(filter) ||
      s.batchNumber?.toLowerCase().includes(filter) ||
      s.distributor?.title?.toLowerCase().includes(filter));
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
    invalidateCatalog(key, "stock");
    await recordStockHistory(key, req.user, { stock: updated, previous: existing, action: "UPDATE", reason: `${req.body.reason || ""}`.trim() });
    res.status(200).json({ message: "Stock updated successfully", stock: redactCost(req.user, updated) });
  } catch (err) {
    logError("PHARMACY STOCK - EDIT STOCK: ", err.message);
    res.status(500).json({ message: "Error updating stock", error: err.message });
  }
};

/**
 * Add more of an existing batch (new stock physically arrived) without touching batch number, expiry,
 * supplier or price — the opposite of editStock, which overwrites absolute quantities. Deltas only:
 * whatever is sent is ADDED to what's already there.
 */
const restockStock = async (req, res) => {
  try {
    if (!canManageCatalog(req.user)) return res.status(403).json({ message: "You do not have permission to restock." });
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "stock", req.params.id);
    if (!existing) return res.status(404).json({ message: "Stock batch not found." });

    const addRegularStock = Number(req.body.addRegularStock) || 0;
    const addBonusStock = Number(req.body.addBonusStock) || 0;
    const addSubQuantity = Number(req.body.addSubQuantity) || 0;
    if (addRegularStock <= 0 && addBonusStock <= 0 && addSubQuantity <= 0) {
      return res.status(400).json({ message: "Enter a quantity to add." });
    }

    const product = await findOwnedDoc(key, "product", existing.product_id);
    const packing = Number(product?.packing) || 1;
    const regularStock = (Number(existing.regularStock) || 0) + addRegularStock;
    const bonusStock = (Number(existing.bonusStock) || 0) + addBonusStock;
    const subQuantity = (Number(existing.subQuantity) || 0) + addSubQuantity;
    const { totalStock, totalPacking } = computeStockTotals(packing, regularStock, bonusStock, subQuantity);

    const updated = {
      ...existing,
      regularStock, bonusStock, subQuantity, totalStock, totalPacking,
      status: totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
      updatedBy: req.user._id,
      updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    invalidateCatalog(key, "stock");
    await recordStockHistory(key, req.user, {
      stock: updated, previous: existing, action: "RESTOCK",
      reason: `${req.body.reason || ""}`.trim() || `+${addRegularStock} pack(s), +${addBonusStock} bonus, +${addSubQuantity} loose`,
    });
    res.status(200).json({ message: "Stock replenished successfully", stock: redactCost(req.user, updated) });
  } catch (err) {
    logError("PHARMACY STOCK - RESTOCK: ", err.message);
    res.status(500).json({ message: "Error restocking", error: err.message });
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
      // When the hospital actually bought this batch — a procurement record date, not the batch's
      // own createdAt (stock can be entered into the system days after it was bought).
      purchaseDate: req.body.purchaseDate ? new Date(req.body.purchaseDate).toISOString().slice(0, 10) : (existing.purchaseDate || null),
      updatedBy: req.user._id,
      updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    await recordStockHistory(key, req.user, { stock: updated, previous: existing, action: "PURCHASE_PRICING_SET" });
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
    bumpTotalCount(key, "stock", -1);
    invalidateCatalog(key, "stock");
    await recordStockHistory(key, req.user, { stock: existing, previous: existing, action: "DELETE" });
    res.status(200).json({ message: "Stock deleted successfully" });
  } catch (err) {
    logError("PHARMACY STOCK - DELETE STOCK: ", err.message);
    res.status(500).json({ message: "Error deleting stock", error: err.message });
  }
};

/** One stock batch's audit trail — bounded to that batch via `byAdminTypeAndStockId`, newest first. */
const getStockHistory = async (req, res) => {
  try {
    if (!canViewStock(req.user)) return res.status(403).json({ message: "You do not have permission to view pharmacy stock." });
    const key = scopeKey(req);
    const stockId = req.params.id;
    const res_ = await dbPharmacy.query("pharmacy/byAdminTypeAndStockId", {
      startkey: [key, "stockhistory", stockId, "\ufff0"],
      endkey: [key, "stockhistory", stockId, ""],
      descending: true,
      include_docs: true,
    });
    const history = res_.rows.map((r) => r.doc).filter((d) => d && !d._deleted);
    res.status(200).json({ history: redactCost(req.user, history) });
  } catch (err) {
    logError("PHARMACY STOCK - GET HISTORY: ", err.message);
    res.status(500).json({ message: "Error fetching stock history", error: err.message });
  }
};

/**
 * Exact-match barcode/QR lookup — what a handheld scanner (or a typed code) feeds into the Dispense
 * screen's medicine picker. Same scoped dataset as getStock, so an in-memory match is consistent with
 * the rest of this file rather than a dedicated CouchDB view (pharmacy catalogues run to hundreds of
 * items, not millions).
 */
const scanLookup = async (req, res) => {
  try {
    if (!canViewStock(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view pharmacy stock." });
    }
    const key = scopeKey(req);
    const code = `${req.params.code || ""}`.trim();
    if (!code) return res.status(400).json({ message: "A barcode is required." });

    const [stocks, products] = await Promise.all([listByType(key, "stock"), listByType(key, "product")]);

    // A batch's own barcode/QR label is the most specific match — it points at exactly one batch.
    const stockMatch = stocks.find((s) => (s.barcode && s.barcode === code) || (s.qrCode && s.qrCode === code));
    if (stockMatch) return res.status(200).json({ type: "stock", stock_id: stockMatch._id });

    // A barcode or QR code printed on the box (the medicine's own `barcode`/`qrCode`) can match several
    // batches of it — pick the one expiring soonest that still has stock (first-expiry-first-out).
    const productMatch = products.find((p) => (p.barcode && p.barcode === code) || (p.qrCode && p.qrCode === code));
    if (productMatch) {
      const candidates = stocks
        .filter((s) => s.product_id === productMatch._id && s.totalPacking > 0)
        .sort((a, b) => new Date(a.expiryDate) - new Date(b.expiryDate));
      if (candidates.length > 0) return res.status(200).json({ type: "stock", stock_id: candidates[0]._id, product_id: productMatch._id });
      return res.status(404).json({ message: `${productMatch.name} has no stock in hand right now.` });
    }

    res.status(404).json({ message: "No medicine or batch matches that barcode." });
  } catch (err) {
    logError("PHARMACY STOCK - SCAN: ", err.message);
    res.status(500).json({ message: "Error looking up barcode", error: err.message });
  }
};

module.exports = {
  createStock, getStock, editStock, restockStock, setStockPurchase, deleteStock, getStockHistory, scanLookup,
  computeStockTotals, recordStockHistory,
};
