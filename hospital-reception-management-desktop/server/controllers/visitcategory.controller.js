const { dbVisitCategories } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// A visit/billing category in a government district hospital. Each drives how a fee is computed:
//   - general / emergency  -> flat, admin-configured fee
//   - laboratory           -> sum of selected lab test prices (fee not stored on the category)
//   - health_card          -> program-paid (non-cash)
// Reception selects these but never edits them (Phase 3 config; used from Phase 6+).
const CATEGORY_CODES = ["general", "emergency", "laboratory", "health_card"];
const BILLING_TYPES = ["flat", "lab", "program"];

// Sensible default billing behaviour per code, used when billingType is not supplied.
const defaultBillingType = (code) => {
  if (code === "laboratory") return "lab";
  if (code === "health_card") return "program";
  return "flat";
};

const normalizeCode = (code) =>
  CATEGORY_CODES.includes(code) ? code : "general";
const normalizeBillingType = (billingType, code) =>
  BILLING_TYPES.includes(billingType) ? billingType : defaultBillingType(code);
const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const createVisitCategory = async (req, res) => {
  try {
    const { name, code, billingType, fee, status } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ message: "Category name is required" });
    }

    const normalizedCode = normalizeCode(code);
    const normalizedBillingType = normalizeBillingType(billingType, normalizedCode);

    const newCategory = {
      _id: uuid(),
      name: name.trim(),
      code: normalizedCode,
      billingType: normalizedBillingType,
      // Flat fee is only meaningful for flat categories; lab/program keep 0.
      fee: normalizedBillingType === "flat" ? Number(fee) || 0 : 0,
      status: normalizeStatus(status),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newCategory.admin = req.user.adminId;
    }

    await dbVisitCategories.put(newCategory);

    res.status(201).json({
      message: "Visit category created successfully",
      visitCategory: newCategory,
    });
  } catch (err) {
    logError("VISIT CATEGORY CONTROLLER - CREATE: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error creating visit category", error: err.message });
  }
};

const getVisitCategories = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "name";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = req.query.filter?.toLowerCase() || "";

    const result = await dbVisitCategories.query("visitcategories/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let categories = result.rows.map((row) => row.doc);

    if (filter) {
      categories = categories.filter((c) => c.name.toLowerCase().includes(filter));
    }

    categories = categories.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    const paginatedCategories = categories.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      visitCategories: paginatedCategories,
      totalVisitCategories: categories.length,
    });
  } catch (err) {
    logError("VISIT CATEGORY CONTROLLER - GET ALL: ", err.message);
    console.error("Error fetching visit categories:", err);
    res
      .status(500)
      .json({ message: "Error fetching visit categories", error: err.message });
  }
};

const getVisitCategoryById = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const categoryId = req.params.id;

    const result = await dbVisitCategories.query("visitcategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Visit category not found" });
    }

    res.status(200).json({ visitCategory: result.rows[0].doc });
  } catch (err) {
    logError("VISIT CATEGORY CONTROLLER - GET BY ID: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error fetching visit category", error: err.message });
  }
};

const editVisitCategory = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const categoryId = req.params.id;

    const result = await dbVisitCategories.query("visitcategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Visit category not found" });
    }

    const category = result.rows[0].doc;
    const { name, code, billingType, fee, status } = req.body;

    const nextCode = code ? normalizeCode(code) : category.code || "general";
    const nextBillingType = billingType
      ? normalizeBillingType(billingType, nextCode)
      : category.billingType || defaultBillingType(nextCode);

    const updatedCategory = {
      ...category,
      name: name?.trim() || category.name,
      code: nextCode,
      billingType: nextBillingType,
      fee:
        nextBillingType !== "flat"
          ? 0
          : fee !== undefined
          ? Number(fee) || 0
          : category.fee ?? 0,
      status: status ? normalizeStatus(status) : category.status || "active",
      _rev: category._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbVisitCategories.put(updatedCategory);

    res.status(200).json({
      message: "Visit category updated successfully",
      visitCategory: updatedCategory,
    });
  } catch (err) {
    logError("VISIT CATEGORY CONTROLLER - EDIT: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error editing visit category", error: err.message });
  }
};

const deleteVisitCategory = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const categoryId = req.params.id;

    const result = await dbVisitCategories.query("visitcategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Visit category not found" });
    }

    await dbVisitCategories.remove(result.rows[0].doc);

    res.status(200).json({ message: "Visit category deleted successfully." });
  } catch (err) {
    logError("VISIT CATEGORY CONTROLLER - DELETE: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error deleting visit category", error: err.message });
  }
};

module.exports = {
  createVisitCategory,
  getVisitCategories,
  getVisitCategoryById,
  editVisitCategory,
  deleteVisitCategory,
};
