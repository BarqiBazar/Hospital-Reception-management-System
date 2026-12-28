/**
 * @module Controllers/PharmacyCatalog
 * Categories, Products (medicines/injections) and Distributors (suppliers) — all pharmacist-managed
 * per project decision (the Super Admin does not enter catalogue data; see
 * development-utils/Pharmacy-Module-Plan.md). No price field exists anywhere in this file: pricing
 * lives entirely on the stock batch (pharmacyStock.controller.js).
 */
const { dbPharmacy } = require("../db/config");
const { v4: uuid } = require("uuid");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");

const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);

// In-memory total-count cache for the common "list everything, paginate" case (no date window) — the
// same O(1) answer `dbPatients.info().doc_count` gives the single-type Patients db, here reconstructed
// per (owner, type) since `dbPharmacy` holds several types in one db. Measured: even the view's own
// `_count` reduce still costs ~200-900ms at real catalogue size (PouchDB's local adapter folds the
// reduce over every matched row at query time rather than keeping a running B-tree total), so a request
// count query is NOT "free" the way CouchDB's reduce is — this cache is what actually makes it free.
// Every create/delete of a product/stock/dispense bumps it; a cold cache (first request after a
// restart, or a type never queried unbounded) falls back to one real count query to seed it.
const totalCountCache = new Map();
const cacheKeyFor = (key, type) => `${key}::${type}`;
const bumpTotalCount = (key, type, delta) => {
  const k = cacheKeyFor(key, type);
  if (totalCountCache.has(k)) totalCountCache.set(k, Math.max(0, totalCountCache.get(k) + delta));
};

// Same idea, for the filtered-search path: Products/Stock have no text index (unlike the Patients
// module's `patientSearchIndex` + `patients/search` view), so a search still has to look at every doc
// once — but at this module's scale (~1,500 products, ~1,500 stock batches, nowhere near Patients'
// ~40,000) that "once" doesn't need to be a PouchDB view query on every keystroke. Caching the catalogue
// in process memory turns it into a plain JS array filter; every create/edit/delete invalidates it.
const catalogCache = new Map();
const getCachedList = async (key, type) => {
  const k = cacheKeyFor(key, type);
  if (catalogCache.has(k)) return catalogCache.get(k);
  const docs = await listByType(key, type);
  catalogCache.set(k, docs);
  return docs;
};
const invalidateCatalog = (key, type) => catalogCache.delete(cacheKeyFor(key, type));

const listByType = async (key, type) => {
  const res = await dbPharmacy.query("pharmacy/byAdminAndType", { key: [key, type], include_docs: true });
  return res.rows.map((r) => r.doc).filter((d) => d && !d._deleted);
};

const findOwnedDoc = async (key, type, id) => {
  if (!id) return null;
  const res = await dbPharmacy.query("pharmacy/byAdminTypeAndId", { key: [key, type, id], include_docs: true });
  return res.rows[0]?.doc || null;
};

/**
 * Query docs of one type within a date window (inclusive, `YYYY-MM-DD`) straight from CouchDB via
 * `byAdminTypeAndDate` — startkey/endkey bounds the scan to the window instead of fetching every doc
 * of that type ever written, the fix for a report or list over an unbounded, ever-growing collection
 * (chiefly `dispense`: one per patient visit). Omit a bound to leave that side open-ended. Optional
 * `skip`/`limit` add true DB-side pagination on top, newest-first within the window.
 */
const listByTypeInRange = async (key, type, { startDate, endDate, skip, limit, descending = true } = {}) => {
  const lo = [key, type, startDate || ""];
  const hi = [key, type, endDate ? `${endDate}\ufff0` : "\ufff0"];
  const res = await dbPharmacy.query("pharmacy/byAdminTypeAndDate", {
    startkey: descending ? hi : lo,
    endkey: descending ? lo : hi,
    descending,
    include_docs: true,
    reduce: false, // the view also carries a _count reduce (for countByTypeInRange) — never use it here
    ...(skip != null ? { skip } : {}),
    ...(limit != null ? { limit } : {}),
  });
  return res.rows.map((r) => r.doc).filter((d) => d && !d._deleted);
};

/**
 * Total count of docs of one type within the same date window, for pagination totals. The common case
 * — no date window, i.e. "how many of this type in total" for a plain paginated list — is served from
 * `totalCountCache` (O(1), kept in sync by every create/delete). A real date-bounded window (reports,
 * a filtered dispense log) always goes straight to the view's `_count` reduce, which is still cheaper
 * than fetching every matching doc even though it isn't free.
 */
const countByTypeInRange = async (key, type, { startDate, endDate } = {}) => {
  const lo = [key, type, startDate || ""];
  const hi = [key, type, endDate ? `${endDate}\ufff0` : "\ufff0"];
  if (!startDate && !endDate) {
    const k = cacheKeyFor(key, type);
    if (totalCountCache.has(k)) return totalCountCache.get(k);
    const res = await dbPharmacy.query("pharmacy/byAdminTypeAndDate", { startkey: lo, endkey: hi, reduce: true, group: false });
    const count = res.rows[0]?.value || 0;
    totalCountCache.set(k, count);
    return count;
  }
  const res = await dbPharmacy.query("pharmacy/byAdminTypeAndDate", { startkey: lo, endkey: hi, reduce: true, group: false });
  return res.rows[0]?.value || 0;
};

/** Every dispense still carrying a balance (`byAdminAndOutstanding`), any age — see that view's comment. */
const listOutstandingDispenses = async (key) => {
  const res = await dbPharmacy.query("pharmacy/byAdminAndOutstanding", { key, include_docs: true });
  return res.rows.map((r) => r.doc).filter((d) => d && !d._deleted);
};

const canView = (user) => can(user, "pharmacy.catalog.view") || can(user, "pharmacy.catalog.manage")
  || can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create");
const requireView = (req, res) => (canView(req.user) ? true : (res.status(403).json({ message: "You do not have permission to view the pharmacy catalogue." }), false));
const requireManage = (req, res) => (can(req.user, "pharmacy.catalog.manage") ? true : (res.status(403).json({ message: "You do not have permission to manage the pharmacy catalogue." }), false));

// ---------------- Categories ----------------
const createCategory = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const name = `${req.body.name || ""}`.trim();
    if (!name) return res.status(400).json({ message: "A category name is required.", field: "name" });
    const existing = await listByType(key, "category");
    if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      return res.status(409).json({ message: `Category "${name}" already exists.`, field: "name" });
    }
    const category = { _id: uuid(), type: "category", name, createdBy: req.user._id, createdAt: new Date().toISOString() };
    if (req.user.role !== "admin") category.admin = req.user.adminId;
    await dbPharmacy.put(category);
    res.status(201).json({ message: "Category added successfully", category });
  } catch (err) {
    logError("PHARMACY CATALOG - CREATE CATEGORY: ", err.message);
    res.status(500).json({ message: "Error creating category", error: err.message });
  }
};

const getCategories = async (req, res) => {
  try {
    if (!requireView(req, res)) return;
    const categories = await listByType(scopeKey(req), "category");
    res.status(200).json({ categories: categories.sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (err) {
    logError("PHARMACY CATALOG - GET CATEGORIES: ", err.message);
    res.status(500).json({ message: "Error fetching categories", error: err.message });
  }
};

const editCategory = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "category", req.params.id);
    if (!existing) return res.status(404).json({ message: "Category not found." });
    const name = `${req.body.name ?? existing.name}`.trim();
    if (!name) return res.status(400).json({ message: "A category name is required.", field: "name" });
    const updated = { ...existing, name, updatedBy: req.user._id, updatedAt: new Date().toISOString() };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Category updated successfully", category: updated });
  } catch (err) {
    logError("PHARMACY CATALOG - EDIT CATEGORY: ", err.message);
    res.status(500).json({ message: "Error updating category", error: err.message });
  }
};

const deleteCategory = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "category", req.params.id);
    if (!existing) return res.status(404).json({ message: "Category not found." });
    const products = await listByType(key, "product");
    if (products.some((p) => p.category_id === existing._id)) {
      return res.status(400).json({ message: "Cannot delete a category that still has medicines in it." });
    }
    await dbPharmacy.remove(existing);
    res.status(200).json({ message: "Category deleted successfully" });
  } catch (err) {
    logError("PHARMACY CATALOG - DELETE CATEGORY: ", err.message);
    res.status(500).json({ message: "Error deleting category", error: err.message });
  }
};

// ---------------- Products (medicines / injections) ----------------
const productFromBody = (body, existing = {}) => ({
  name: `${body.name ?? existing.name ?? ""}`.trim(),
  category_id: body.category_id ?? existing.category_id ?? "",
  formula: `${body.formula ?? existing.formula ?? ""}`.trim(),
  company: `${body.company ?? existing.company ?? ""}`.trim(),
  packing: Number(body.packing ?? existing.packing ?? 1) || 1,
  doses: `${body.doses ?? existing.doses ?? ""}`.trim(),
  strength: `${body.strength ?? existing.strength ?? ""}`.trim(),
  dosageForm: `${body.dosageForm ?? existing.dosageForm ?? ""}`.trim(),
  scheduleFlag: !!(body.scheduleFlag ?? existing.scheduleFlag ?? false),
  barcode: `${body.barcode ?? existing.barcode ?? ""}`.trim(),
  qrCode: `${body.qrCode ?? existing.qrCode ?? ""}`.trim(),
  shelfNumber: `${body.shelfNumber ?? existing.shelfNumber ?? ""}`.trim(),
});

const createProduct = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const fields = productFromBody(req.body);
    if (!fields.name) return res.status(400).json({ message: "A medicine name is required.", field: "name" });
    if (!fields.category_id) return res.status(400).json({ message: "A category is required.", field: "category_id" });
    const category = await findOwnedDoc(key, "category", fields.category_id);
    if (!category) return res.status(404).json({ message: "Category not found.", field: "category_id" });

    const product = { _id: uuid(), type: "product", ...fields, createdBy: req.user._id, createdAt: new Date().toISOString() };
    if (req.user.role !== "admin") product.admin = req.user.adminId;
    await dbPharmacy.put(product);
    bumpTotalCount(key, "product", 1);
    invalidateCatalog(key, "product");
    res.status(201).json({ message: "Medicine added successfully", product });
  } catch (err) {
    logError("PHARMACY CATALOG - CREATE PRODUCT: ", err.message);
    res.status(500).json({ message: "Error creating medicine", error: err.message });
  }
};

const getProducts = async (req, res) => {
  try {
    if (!requireView(req, res)) return;
    const key = scopeKey(req);
    const categories = await listByType(key, "category");
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));
    const filter = `${req.query.filter || ""}`.toLowerCase();

    // FAST PATH (no search text): page straight off `byAdminTypeAndDate` — same DB-side
    // skip/limit indexing the patient list uses — instead of fetching every medicine on every load.
    if (!filter) {
      const page = Math.max(parseInt(req.query.page) || 0, 0);
      const rows = Math.max(parseInt(req.query.rows) || 10, 1);
      const [products, totalProducts] = await Promise.all([
        listByTypeInRange(key, "product", { skip: page * rows, limit: rows }),
        countByTypeInRange(key, "product"),
      ]);
      const enriched = products.map((p) => ({ ...p, category: categoryMap[p.category_id] || null }));
      return res.status(200).json({ products: enriched, totalProducts });
    }

    // Filtered search: no text index yet, so this path still scans the whole catalogue once — served
    // from the in-memory catalogue cache (see getCachedList) instead of a fresh view query every time.
    const all = await getCachedList(key, "product");
    let enriched = all.map((p) => ({ ...p, category: categoryMap[p.category_id] || null }));
    enriched = enriched.filter((p) =>
      p.name.toLowerCase().includes(filter) ||
      p.formula.toLowerCase().includes(filter) ||
      p.company.toLowerCase().includes(filter));
    enriched.sort((a, b) => a.name.localeCompare(b.name));
    res.status(200).json({ products: enriched, totalProducts: enriched.length });
  } catch (err) {
    logError("PHARMACY CATALOG - GET PRODUCTS: ", err.message);
    res.status(500).json({ message: "Error fetching medicines", error: err.message });
  }
};

const editProduct = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "product", req.params.id);
    if (!existing) return res.status(404).json({ message: "Medicine not found." });
    const fields = productFromBody(req.body, existing);
    if (!fields.name) return res.status(400).json({ message: "A medicine name is required.", field: "name" });
    if (fields.category_id) {
      const category = await findOwnedDoc(key, "category", fields.category_id);
      if (!category) return res.status(404).json({ message: "Category not found.", field: "category_id" });
    }
    const updated = { ...existing, ...fields, updatedBy: req.user._id, updatedAt: new Date().toISOString() };
    await dbPharmacy.put(updated);
    invalidateCatalog(key, "product");

    // Packing ("units per pack") drives totalStock/totalPacking on every existing batch of this
    // medicine — correcting it must recompute those batches too, or their "left in stock" figures (and
    // the dispense/refund validation that reads those same stored totals) go stale against the new
    // packing. Lazy require avoids a load-time cycle: pharmacyStock.controller.js itself requires this
    // file for scopeKey/listByType/findOwnedDoc.
    const oldPacking = Number(existing.packing) || 1;
    const newPacking = Number(updated.packing) || 1;
    if (oldPacking !== newPacking) {
      const { computeStockTotals, recordStockHistory } = require("./pharmacyStock.controller");
      const batches = (await listByType(key, "stock")).filter((s) => s.product_id === existing._id);
      for (const batch of batches) {
        const { totalStock, totalPacking } = computeStockTotals(newPacking, batch.regularStock, batch.bonusStock, batch.subQuantity);
        const updatedBatch = { ...batch, totalStock, totalPacking, updatedAt: new Date().toISOString() };
        await dbPharmacy.put(updatedBatch);
        await recordStockHistory(key, req.user, {
          stock: updatedBatch, previous: batch, action: "UPDATE",
          reason: `Packing corrected from ${oldPacking} to ${newPacking} unit(s) per pack`,
        });
      }
      invalidateCatalog(key, "stock");
    }

    res.status(200).json({ message: "Medicine updated successfully", product: updated });
  } catch (err) {
    logError("PHARMACY CATALOG - EDIT PRODUCT: ", err.message);
    res.status(500).json({ message: "Error updating medicine", error: err.message });
  }
};

const deleteProduct = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "product", req.params.id);
    if (!existing) return res.status(404).json({ message: "Medicine not found." });
    const stock = await listByType(key, "stock");
    if (stock.some((s) => s.product_id === existing._id)) {
      return res.status(400).json({ message: "Cannot delete a medicine that still has stock batches." });
    }
    await dbPharmacy.remove(existing);
    bumpTotalCount(key, "product", -1);
    invalidateCatalog(key, "product");
    res.status(200).json({ message: "Medicine deleted successfully" });
  } catch (err) {
    logError("PHARMACY CATALOG - DELETE PRODUCT: ", err.message);
    res.status(500).json({ message: "Error deleting medicine", error: err.message });
  }
};

// ---------------- Distributors (suppliers) ----------------
// Contact info only, pharmacist-managed. The financial ledger (invoices/payments) is a Super-Admin-
// only concern added in a later phase; `ledger` is reserved here but never written in Phase 1.
// address/booker/accountNumber/ntn mirror the reference Pharmacy_Management_System's DistributorForm.
const distributorContactFromBody = (body, existing = {}) => ({
  address: `${body.address ?? existing.address ?? ""}`.trim(),
  booker: `${body.booker ?? existing.booker ?? ""}`.trim(),
  accountNumber: `${body.accountNumber ?? existing.accountNumber ?? ""}`.trim(),
  ntn: `${body.ntn ?? existing.ntn ?? ""}`.trim(),
});

const createDistributor = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const title = `${req.body.title || ""}`.trim();
    if (!title) return res.status(400).json({ message: "A supplier name is required.", field: "title" });
    const existing = await listByType(key, "distributor");
    if (existing.some((d) => d.title.toLowerCase() === title.toLowerCase())) {
      return res.status(409).json({ message: `Supplier "${title}" already exists.`, field: "title" });
    }
    const distributor = {
      _id: uuid(), type: "distributor", title, phone: `${req.body.phone || ""}`.trim(),
      ...distributorContactFromBody(req.body),
      ledger: [], createdBy: req.user._id, createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") distributor.admin = req.user.adminId;
    await dbPharmacy.put(distributor);
    res.status(201).json({ message: "Supplier added successfully", distributor });
  } catch (err) {
    logError("PHARMACY CATALOG - CREATE DISTRIBUTOR: ", err.message);
    res.status(500).json({ message: "Error creating supplier", error: err.message });
  }
};

const getDistributors = async (req, res) => {
  try {
    if (!requireView(req, res)) return;
    const distributors = await listByType(scopeKey(req), "distributor");
    // Contact-only view for the pharmacist: the ledger is a Super Admin concern (redacted here too,
    // defense in depth, even though Phase 1 never populates it).
    const safe = can(req.user, "pharmacy.purchase.view") || can(req.user, "pharmacy.purchase.manage")
      ? distributors
      : distributors.map(({ ledger, outstandingBalance, ...rest }) => rest);
    res.status(200).json({ distributors: safe.sort((a, b) => a.title.localeCompare(b.title)) });
  } catch (err) {
    logError("PHARMACY CATALOG - GET DISTRIBUTORS: ", err.message);
    res.status(500).json({ message: "Error fetching suppliers", error: err.message });
  }
};

const editDistributor = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "distributor", req.params.id);
    if (!existing) return res.status(404).json({ message: "Supplier not found." });
    const title = `${req.body.title ?? existing.title}`.trim();
    if (!title) return res.status(400).json({ message: "A supplier name is required.", field: "title" });
    const updated = {
      ...existing, title, phone: `${req.body.phone ?? existing.phone}`.trim(),
      ...distributorContactFromBody(req.body, existing),
      updatedBy: req.user._id, updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Supplier updated successfully", distributor: updated });
  } catch (err) {
    logError("PHARMACY CATALOG - EDIT DISTRIBUTOR: ", err.message);
    res.status(500).json({ message: "Error updating supplier", error: err.message });
  }
};

/**
 * The distributor's financial ledger — Super-Admin-only, never delegable (see authorization/access.js's
 * comment on `pharmacy.purchase.*`). An "invoice" raises what the hospital owes the distributor, a
 * "payment" lowers it, an "adjustment" applies a signed correction directly — mirrors
 * ledger.controller.js's delta/kind shape, simplified to one counterparty instead of per-staff daily
 * cash handover. `ledger` already lives on the distributor doc (reserved since Phase 1) and is already
 * stripped by redactCost for anyone without `pharmacy.purchase.*`, so no further gating is needed on read.
 */
const addDistributorLedgerEntry = async (req, res) => {
  try {
    if (!can(req.user, "pharmacy.purchase.manage")) {
      return res.status(403).json({ message: "You do not have permission to manage supplier finances." });
    }
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "distributor", req.params.id);
    if (!existing) return res.status(404).json({ message: "Supplier not found." });

    const kind = ["invoice", "payment", "adjustment"].includes(req.body.kind) ? req.body.kind : null;
    if (!kind) return res.status(400).json({ message: "A valid entry type is required.", field: "kind" });
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount === 0) return res.status(400).json({ message: "A non-zero amount is required.", field: "amount" });
    if (kind !== "adjustment" && amount < 0) return res.status(400).json({ message: "Amount must be positive.", field: "amount" });

    const delta = kind === "invoice" ? Math.abs(amount) : kind === "payment" ? -Math.abs(amount) : amount;
    const entry = {
      _id: uuid(),
      kind,
      amount: Math.abs(amount),
      delta,
      note: `${req.body.note || ""}`.trim(),
      date: req.body.date || new Date().toISOString().slice(0, 10),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    const ledger = [...(existing.ledger || []), entry];
    const updated = {
      ...existing,
      ledger,
      outstandingBalance: ledger.reduce((sum, e) => sum + e.delta, 0),
      updatedBy: req.user._id,
      updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    res.status(201).json({ message: "Ledger entry recorded", distributor: updated });
  } catch (err) {
    logError("PHARMACY CATALOG - ADD LEDGER ENTRY: ", err.message);
    res.status(500).json({ message: "Error recording ledger entry", error: err.message });
  }
};

const deleteDistributor = async (req, res) => {
  try {
    if (!requireManage(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "distributor", req.params.id);
    if (!existing) return res.status(404).json({ message: "Supplier not found." });
    const stock = await listByType(key, "stock");
    if (stock.some((s) => s.distributor_id === existing._id)) {
      return res.status(400).json({ message: "Cannot delete a supplier that still has stock batches." });
    }
    await dbPharmacy.remove(existing);
    res.status(200).json({ message: "Supplier deleted successfully" });
  } catch (err) {
    logError("PHARMACY CATALOG - DELETE DISTRIBUTOR: ", err.message);
    res.status(500).json({ message: "Error deleting supplier", error: err.message });
  }
};

module.exports = {
  createCategory, getCategories, editCategory, deleteCategory,
  createProduct, getProducts, editProduct, deleteProduct,
  createDistributor, getDistributors, editDistributor, deleteDistributor, addDistributorLedgerEntry,
  // exported for pharmacyStock.controller.js / pharmacyDispense.controller.js / pharmacyReports.controller.js to reuse
  scopeKey, listByType, findOwnedDoc, listByTypeInRange, countByTypeInRange, listOutstandingDispenses,
  bumpTotalCount, getCachedList, invalidateCatalog,
};
