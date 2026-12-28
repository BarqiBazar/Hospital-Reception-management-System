/**
 * @module Controllers/PharmacyExpenses
 * The pharmacy's own running costs (rent, utilities, salaries, repairs...) — separate from HMS's own
 * "expenses" module, which is the OPD/accountant side's general running costs. Modeled after the
 * reference Pharmacy_Management_System's expense/expensecategory controllers, adapted to this module's
 * established single-db/multi-type pattern (dbPharmacy, doc `type`s, generic views) instead of its own
 * database. No cost-redaction applies here: this is an operational log, not purchase/distributor data.
 */
const { dbPharmacy } = require("../db/config");
const { v4: uuid } = require("uuid");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");
const { scopeKey, listByType, findOwnedDoc, listByTypeInRange } = require("./pharmacyCatalog.controller");

const canView = (user) =>
  can(user, "pharmacy.expenses.view") || can(user, "pharmacy.expenses.create") ||
  can(user, "pharmacy.expenses.edit") || can(user, "pharmacy.expenses.delete");
const requireView = (req, res) => (canView(req.user) ? true : (res.status(403).json({ message: "You do not have permission to view pharmacy expenses." }), false));
const requireCreate = (req, res) => (can(req.user, "pharmacy.expenses.create") ? true : (res.status(403).json({ message: "You do not have permission to add pharmacy expenses." }), false));
const requireEdit = (req, res) => (can(req.user, "pharmacy.expenses.edit") ? true : (res.status(403).json({ message: "You do not have permission to edit pharmacy expenses." }), false));
const requireDelete = (req, res) => (can(req.user, "pharmacy.expenses.delete") ? true : (res.status(403).json({ message: "You do not have permission to delete pharmacy expenses." }), false));

// ---------------- Expense Categories ----------------
const createExpenseCategory = async (req, res) => {
  try {
    if (!requireCreate(req, res)) return;
    const key = scopeKey(req);
    const name = `${req.body.name || ""}`.trim();
    if (!name) return res.status(400).json({ message: "A category name is required.", field: "name" });
    const existing = await listByType(key, "expensecategory");
    if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      return res.status(409).json({ message: `Expense category "${name}" already exists.`, field: "name" });
    }
    const category = { _id: uuid(), type: "expensecategory", name, createdBy: req.user._id, createdAt: new Date().toISOString() };
    if (req.user.role !== "admin") category.admin = req.user.adminId;
    await dbPharmacy.put(category);
    res.status(201).json({ message: "Expense category added successfully", category });
  } catch (err) {
    logError("PHARMACY EXPENSES - CREATE CATEGORY: ", err.message);
    res.status(500).json({ message: "Error creating expense category", error: err.message });
  }
};

const getExpenseCategories = async (req, res) => {
  try {
    if (!requireView(req, res)) return;
    const categories = await listByType(scopeKey(req), "expensecategory");
    res.status(200).json({ categories: categories.sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (err) {
    logError("PHARMACY EXPENSES - GET CATEGORIES: ", err.message);
    res.status(500).json({ message: "Error fetching expense categories", error: err.message });
  }
};

const editExpenseCategory = async (req, res) => {
  try {
    if (!requireEdit(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "expensecategory", req.params.id);
    if (!existing) return res.status(404).json({ message: "Expense category not found." });
    const name = `${req.body.name ?? existing.name}`.trim();
    if (!name) return res.status(400).json({ message: "A category name is required.", field: "name" });
    const updated = { ...existing, name, updatedBy: req.user._id, updatedAt: new Date().toISOString() };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Expense category updated successfully", category: updated });
  } catch (err) {
    logError("PHARMACY EXPENSES - EDIT CATEGORY: ", err.message);
    res.status(500).json({ message: "Error updating expense category", error: err.message });
  }
};

const deleteExpenseCategory = async (req, res) => {
  try {
    if (!requireDelete(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "expensecategory", req.params.id);
    if (!existing) return res.status(404).json({ message: "Expense category not found." });
    const expenses = await listByType(key, "expense");
    if (expenses.some((e) => e.category_id === existing._id)) {
      return res.status(400).json({ message: "Cannot delete a category that still has expenses logged against it." });
    }
    await dbPharmacy.remove(existing);
    res.status(200).json({ message: "Expense category deleted successfully" });
  } catch (err) {
    logError("PHARMACY EXPENSES - DELETE CATEGORY: ", err.message);
    res.status(500).json({ message: "Error deleting expense category", error: err.message });
  }
};

// ---------------- Expenses ----------------
const createExpense = async (req, res) => {
  try {
    if (!requireCreate(req, res)) return;
    const key = scopeKey(req);
    const description = `${req.body.description || ""}`.trim();
    const amount = Number(req.body.amount);
    if (!description) return res.status(400).json({ message: "A description is required.", field: "description" });
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ message: "A positive amount is required.", field: "amount" });

    let category = null;
    if (req.body.category_id) {
      category = await findOwnedDoc(key, "expensecategory", req.body.category_id);
      if (!category) return res.status(404).json({ message: "Expense category not found.", field: "category_id" });
    }

    const expense = {
      _id: uuid(), type: "expense", description, amount,
      category_id: category?._id || "", categoryName: category?.name || "",
      createdBy: req.user._id, createdByName: req.user.name || req.user.username || "",
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") expense.admin = req.user.adminId;
    await dbPharmacy.put(expense);
    res.status(201).json({ message: "Expense added successfully", expense });
  } catch (err) {
    logError("PHARMACY EXPENSES - CREATE EXPENSE: ", err.message);
    res.status(500).json({ message: "Error creating expense", error: err.message });
  }
};

/** `startDate`/`endDate` (`YYYY-MM-DD`) are optional — omit both for every expense ever logged. */
const getExpenses = async (req, res) => {
  try {
    if (!requireView(req, res)) return;
    const key = scopeKey(req);
    const { startDate, endDate, category_id } = req.query;
    const expenses = startDate || endDate
      ? await listByTypeInRange(key, "expense", { startDate, endDate })
      : await listByType(key, "expense");
    const filtered = category_id ? expenses.filter((e) => e.category_id === category_id) : expenses;
    filtered.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    const totalAmount = filtered.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    res.status(200).json({ expenses: filtered, totalAmount });
  } catch (err) {
    logError("PHARMACY EXPENSES - GET EXPENSES: ", err.message);
    res.status(500).json({ message: "Error fetching expenses", error: err.message });
  }
};

const deleteExpense = async (req, res) => {
  try {
    if (!requireDelete(req, res)) return;
    const key = scopeKey(req);
    const existing = await findOwnedDoc(key, "expense", req.params.id);
    if (!existing) return res.status(404).json({ message: "Expense not found." });
    await dbPharmacy.remove(existing);
    res.status(200).json({ message: "Expense deleted successfully" });
  } catch (err) {
    logError("PHARMACY EXPENSES - DELETE EXPENSE: ", err.message);
    res.status(500).json({ message: "Error deleting expense", error: err.message });
  }
};

module.exports = {
  createExpenseCategory, getExpenseCategories, editExpenseCategory, deleteExpenseCategory,
  createExpense, getExpenses, deleteExpense,
};
