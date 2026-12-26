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

const listByType = async (key, type) => {
  const res = await dbPharmacy.query("pharmacy/byAdminAndType", { key: [key, type], include_docs: true });
  return res.rows.map((r) => r.doc).filter((d) => d && !d._deleted);
};

const findOwnedDoc = async (key, type, id) => {
  if (!id) return null;
  const res = await dbPharmacy.query("pharmacy/byAdminTypeAndId", { key: [key, type, id], include_docs: true });
  return res.rows[0]?.doc || null;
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
    const [products, categories] = await Promise.all([listByType(key, "product"), listByType(key, "category")]);
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));
    const filter = `${req.query.filter || ""}`.toLowerCase();
    let enriched = products.map((p) => ({ ...p, category: categoryMap[p.category_id] || null }));
    if (filter) {
      enriched = enriched.filter((p) =>
        p.name.toLowerCase().includes(filter) ||
        p.formula.toLowerCase().includes(filter) ||
        p.company.toLowerCase().includes(filter));
    }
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
    res.status(200).json({ message: "Medicine deleted successfully" });
  } catch (err) {
    logError("PHARMACY CATALOG - DELETE PRODUCT: ", err.message);
    res.status(500).json({ message: "Error deleting medicine", error: err.message });
  }
};

// ---------------- Distributors (suppliers) ----------------
// Contact info only, pharmacist-managed. The financial ledger (invoices/payments) is a Super-Admin-
// only concern added in a later phase; `ledger` is reserved here but never written in Phase 1.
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
      : distributors.map(({ ledger, ...rest }) => rest);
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
      updatedBy: req.user._id, updatedAt: new Date().toISOString(),
    };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Supplier updated successfully", distributor: updated });
  } catch (err) {
    logError("PHARMACY CATALOG - EDIT DISTRIBUTOR: ", err.message);
    res.status(500).json({ message: "Error updating supplier", error: err.message });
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
  createDistributor, getDistributors, editDistributor, deleteDistributor,
  // exported for pharmacyStock.controller.js to reuse
  scopeKey, listByType, findOwnedDoc,
};
