const { v4: uuidv4 } = require("uuid");
const { dbExpenses } = require("../db/config");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");
const {
  format,
  startOfDay,
  startOfWeek,
  startOfMonth,
  startOfYear,
} = require("date-fns");

const createExpense = async (req, res) => {

  try {

    const expense = {
      _id: uuidv4(),
      description: req.body.description,
      amount: req.body.amount,
      selectedCategory:req.body.selectedCategory,
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
        expense.admin = req.user.adminId;
    }

    await dbExpenses.put(expense);

    eventBus.broadcast("expenses");
    res.status(201).json({
      message: "Expense added successfully",
    });
  } catch (err) {
    console.error("Error creating patient:", err);
    logError("EXPENSE CONTROLLER - CREATE EXPENSE: ", err);
    res.status(400).json({
      message: "An error occurred while creating the expense.",
    });
  }
};

const getAllExpenses = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // normalize incoming filter
    const rawFilter = req.query.filter || "";
    const filter = String(rawFilter).trim();
    const hasFilter = filter.length > 0;
    const filterLower = filter.toLowerCase();
    // Optional date-range window (inclusive) for the accountant's period reports.
    const startDate = req.query.startDate ? new Date(req.query.startDate) : null;
    const endDate = req.query.endDate ? new Date(req.query.endDate) : null;
    // Fetch all expenses for this key
    const response = await dbExpenses.query("expenses/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let expenses = (response.rows || []).map((row) => row.doc || {});

    // Restrict to the date window when provided.
    if (startDate || endDate) {
      expenses = expenses.filter((exp) => {
        const when = new Date(exp.createdAt);
        if (Number.isNaN(when.getTime())) return false;
        if (startDate && when < startDate) return false;
        if (endDate && when > endDate) return false;
        return true;
      });
    }

    // If filter provided, restrict to category matches only
    if (hasFilter) {
      expenses = expenses.filter((exp) => {
        // Prefer selectedCategory (as you requested), then other category fields
        let categoryCandidate = "";

        // 1) selectedCategory (explicit field you added)
        if (typeof exp.selectedCategory === "string" && exp.selectedCategory.trim().length > 0) {
          categoryCandidate = exp.selectedCategory;
        }

        // 2) flat categoryName (legacy)
        else if (typeof exp.categoryName === "string" && exp.categoryName.trim().length > 0) {
          categoryCandidate = exp.categoryName;
        }

        // 3) nested category object: category.name or category.title
        else if (exp.category && typeof exp.category === "object") {
          if (typeof exp.category.name === "string" && exp.category.name.trim().length > 0) {
            categoryCandidate = exp.category.name;
          } else if (typeof exp.category.title === "string" && exp.category.title.trim().length > 0) {
            categoryCandidate = exp.category.title;
          }
        }
        // 4) fallback: if category stored as object stringified or other possible places
        // you can add extra checks here if needed.
        // Normalize and compare (case-insensitive contains)
        return String(categoryCandidate).toLowerCase().includes(filterLower);
      });
    }
    // compute total (defensive)
    const totalExpenses = expenses.reduce((total, expense) => {
      const amt = Number(expense.amount);
      return Number(total) + (Number.isFinite(amt) ? amt : 0);
    }, 0);

    res.status(200).json({ expenses, totalExpenses });
  } catch (err) {
    console.error("Error fetching expenses:", err);
    if ((err.reason && err.reason === "missing") || err.reason === "deleted") {
      return res.status(404).json({ message: "Not found" });
    }
    res.status(500).json({ message: "An error occurred while fetching the expenses." });
  }
};



const updateExpense = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const expenseId = req.params.id;
    const result = await dbExpenses.query("expenses/byUserIdAndId", {
      key: [key, expenseId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Expense not found" });
    }

    const expense = result.rows[0].doc;
    const updated = {
      ...expense,
      description:
        req.body.description !== undefined
          ? req.body.description
          : expense.description,
      amount: req.body.amount !== undefined ? req.body.amount : expense.amount,
      selectedCategory:
        req.body.selectedCategory !== undefined
          ? req.body.selectedCategory
          : expense.selectedCategory,
      _rev: expense._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbExpenses.put(updated);
    eventBus.broadcast("expenses");
    res.status(200).json({ message: "Expense updated successfully" });
  } catch (err) {
    console.error("Error updating expense:", err);
    logError("EXPENSE CONTROLLER - UPDATE EXPENSE: ", err);
    res
      .status(400)
      .json({ message: "An error occurred while updating the expense." });
  }
};

const deleteExpense = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const expenseId = req.params.id;
    const result = await dbExpenses.query("expenses/byUserIdAndId", {
      key: [key, expenseId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Expense not found" });
    }

    await dbExpenses.remove(result.rows[0].doc);
    eventBus.broadcast("expenses");
    res.status(200).json({ message: "Expense deleted successfully" });
  } catch (err) {
    console.error("Error deleting expense:", err);
    logError("EXPENSE CONTROLLER - DELETE EXPENSE: ", err);
    res
      .status(400)
      .json({ message: "An error occurred while deleting the expense." });
  }
};

const getAggregatedExpenses = async (req, res) => {
  const period = req.query.period || "daily";

  const getStartOfQuarter = (date) => {
    const month = date.getMonth();
    const quarterStartMonth = month - (month % 3);
    return new Date(date.getFullYear(), quarterStartMonth, 1);
  };

  const getStartOfPeriod = (date) => {
    switch (period) {
      case "daily":
        return startOfDay(date);
      case "weekly":
        return startOfWeek(date);
      case "monthly":
        return startOfMonth(date);
      case "quarterly": 
        return getStartOfQuarter(date);
      case "yearly":
        return startOfYear(date);
      default:
        return startOfDay(date);
    }
  };

  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const result = await dbExpenses.query("expenses/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    const expenses = result.rows.map((row) => row.doc);

    const aggregates = expenses.reduce((acc, transaction) => {
      const date = getStartOfPeriod(new Date(transaction.createdAt));
      const key = format(date, "yyyy-MM-dd");
      const expense = parseFloat(transaction.amount) || 0;

      if (!acc[key]) {
        acc[key] = 0;
      }
      acc[key] += expense;
      return acc;
    }, {});

    const aggregatedData = Object.entries(aggregates).map(([date, total]) => ({
      date,
      total: Number(total.toFixed(2)),
    }));

    aggregatedData.sort((a, b) => new Date(a.date) - new Date(b.date));

    res.json(aggregatedData);
  } catch (err) {
    console.error("Error fetching aggregated expenses:", err.message);
    res.status(500).json({
      message: "An error occurred while fetching aggregated expenses.",
    });
  }
};

module.exports = {
  createExpense,
  getAllExpenses,
  updateExpense,
  deleteExpense,
  getAggregatedExpenses
};
