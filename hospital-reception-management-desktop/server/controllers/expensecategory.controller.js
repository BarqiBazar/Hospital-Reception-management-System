const { dbExpenseCategories } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

const createCategory = async (req, res) => {
  try {
    const newCategory = {
      _id: uuid(),
      name: req.body.categoryName,
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newCategory.admin = req.user.adminId;
    }
    await dbExpenseCategories.put(newCategory);
    res.status(201).json({
      message: "Category created successfully",
      category: newCategory,
    });
  } catch (err) {
    logError("CATEGORY CONTROLLER - CREATE CATEGORY: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error creating category", error: err.message });
  }
};
const getCategories = async (req, res) => {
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
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;

    // Fetch categories
    const result = await dbExpenseCategories.query("expensecategories/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let categories = result.rows.map((row) => row.doc);

    // Apply global filter
    if (filter) {
      categories = categories.filter(
        (category) => category.name.toLowerCase().includes(filter)
      );
    }

    // Fetch all expenses for this admin to calculate counts and totals
    const { dbExpenses } = require("../db/config");
    const expenseResult = await dbExpenses.query("expenses/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let expenses = expenseResult.rows.map((row) => row.doc);

    // Filter expenses by date range if provided
    if (startDate || endDate) {
      expenses = expenses.filter(expense => {
        const expenseDate = new Date(expense.createdAt);
        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;

        if (start && expenseDate < start) return false;
        if (end && expenseDate > end) return false;
        return true;
      });
    }

    // Calculate expense counts and totals for each category
    categories = categories.map(category => {
      const categoryExpenses = expenses.filter(expense => {
        // Check selectedCategory first (preferred), then fallback to other fields
        const expenseCategory = expense.selectedCategory ||
          expense.categoryName ||
          expense.category?.name ||
          expense.category?.title || '';
        return expenseCategory.toLowerCase() === category.name.toLowerCase();
      });

      const expenseCount = categoryExpenses.length;
      const totalAmount = categoryExpenses.reduce((sum, expense) => {
        const amount = Number(expense.amount) || 0;
        return sum + amount;
      }, 0);

      return {
        ...category,
        expenseCount,
        totalAmount: Number(totalAmount.toFixed(2))
      };
    });

    // Sort categories
    categories = categories.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    // Paginate
    const paginatedCategories = categories.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      categories: paginatedCategories,
      totalCategories: categories.length,
    });
  } catch (err) {
    logError("Error fetching categories:", err);
    console.error("Error fetching categories:", err);
    res.status(500).json({ message: "Error fetching categories", error: err.message });
  }
};
const getCategoryById = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }
    const categoryId = req.params.id;
    const result = await dbExpenseCategories.query("expensecategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Category not found" });
    }
    const category = result.rows[0].doc;
    res.status(200).json({ category });
  } catch (err) {
    logError("CATEGORY CONTROLLER - GET CATEGORY BY ID: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error fetching category", error: err.message });
  }
};
const editCategory = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }
    const categoryId = req.params.id;
    // 1. Get and update the category itself
    const result = await dbExpenseCategories.query("expensecategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });
    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Category not found" });
    }
    const category = result.rows[0].doc;
    const updatedCategory = {
      ...category,
      name: req.body.categoryName || category.name,
      _rev: category._rev,
      updatedAt: new Date().toISOString(),
    };
    await dbExpenseCategories.put(updatedCategory);
    res.status(200).json({
      message: "Category updated successfully",
      category: updatedCategory,
    });
  } catch (err) {
    logError("CATEGORY CONTROLLER - EDIT CATEGORY: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error editing category", error: err.message });
  }
};
const deleteCategory = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const categoryId = req.params.id;

    // Fetch the category to ensure it exists and belongs to the user/admin
    const result = await dbExpenseCategories.query("expensecategories/byUserIdAndId", {
      key: [key, categoryId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Category not found" });
    }

    const category = result.rows[0].doc;
    await dbExpenseCategories.remove(category);

    res.status(200).json({ message: "Category deleted successfully." });
  } catch (err) {
    logError("CATEGORY CONTROLLER - DELETE CATEGORY: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error deleting category", error: err.message });
  }
};
module.exports = {
  createCategory,
  getCategories,
  getCategoryById,
  editCategory,
  deleteCategory,
};
