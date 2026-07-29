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

// Everything an expense can be matched on, as one lower-cased haystack.
const expenseHaystack = (e) =>
  [e?.description, e?.selectedCategory, e?.categoryName, e?.category?.name, e?.category?.title, e?.amount]
    .filter((v) => v !== undefined && v !== null && v !== "")
    .join(" ")
    .toLowerCase();

// The category an expense belongs to, tolerating the several shapes this field has had over time.
const expenseCategory = (e) => {
  if (typeof e?.selectedCategory === "string" && e.selectedCategory.trim()) return e.selectedCategory.trim();
  if (typeof e?.categoryName === "string" && e.categoryName.trim()) return e.categoryName.trim();
  if (e?.category && typeof e.category === "object") {
    if (typeof e.category.name === "string" && e.category.name.trim()) return e.category.name.trim();
    if (typeof e.category.title === "string" && e.category.title.trim()) return e.category.title.trim();
  }
  return "";
};

// GET /expenses?page=&rows=&sortField=&sortOrder=&filter=&category=&startDate=&endDate=
//
// A date window is read through the `expenses/byDateRange` index ([owner, YYYY-MM-DD]) rather than by
// pulling every expense the hospital has ever recorded and filtering in memory. Search covers the
// DESCRIPTION, the category and the amount — it used to match the category only, so searching for an
// expense by what it was actually for found nothing.
//
// `totalExpenses` is the sum over the WHOLE filtered window (not the returned page), because the
// financial report reads this endpoint purely for that figure.
const getAllExpenses = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const filter = String(req.query.filter || "").trim().toLowerCase();
    const category = String(req.query.category || "").trim();
    const startDate = req.query.startDate ? new Date(req.query.startDate) : null;
    const endDate = req.query.endDate ? new Date(req.query.endDate) : null;
    const hasWindow =
      (startDate && !Number.isNaN(startDate.getTime())) || (endDate && !Number.isNaN(endDate.getTime()));

    // Paging is optional: without `rows` the whole filtered set is returned, which keeps the existing
    // financial-report caller (which only wants the total) working unchanged.
    const paged = req.query.rows !== undefined;
    const page = parseInt(req.query.page, 10) || 0;
    const rows = parseInt(req.query.rows, 10) || 25;
    const sortField = req.query.sortField || "createdAt";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;

    let expenses;
    if (hasWindow) {
      // The index keys on the UTC date of createdAt; pad a day each side, then apply the exact
      // millisecond window in memory over that small slice.
      const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
      const lo = startDate ? dayKey(startDate.getTime() - 86400000) : "";
      const hi = endDate ? dayKey(endDate.getTime() + 86400000) : "9999-12-31";
      const resp = await dbExpenses.query("expenses/byDateRange", {
        startkey: [key, lo],
        endkey: [key, hi + "￿"],
        reduce: false,
        include_docs: true,
      });
      expenses = resp.rows.map((r) => r.doc).filter(Boolean);
    } else {
      const resp = await dbExpenses.query("expenses/byAdminOrStaff", { key, include_docs: true });
      expenses = resp.rows.map((r) => r.doc).filter(Boolean);
    }

    if (hasWindow) {
      expenses = expenses.filter((exp) => {
        const when = new Date(exp.createdAt);
        if (Number.isNaN(when.getTime())) return false;
        if (startDate && when < startDate) return false;
        if (endDate && when > endDate) return false;
        return true;
      });
    }

    if (category) {
      const wanted = category.toLowerCase();
      expenses = expenses.filter((exp) => expenseCategory(exp).toLowerCase() === wanted);
    }
    if (filter) {
      const terms = filter.split(/\s+/).filter(Boolean);
      expenses = expenses.filter((exp) => {
        const hay = expenseHaystack(exp);
        return terms.every((t) => hay.includes(t));
      });
    }

    // Totals + per-category breakdown over the FULL filtered set, so the screen's summary and the
    // report stay correct no matter which page is being shown.
    const totalExpenses = expenses.reduce((sum, e) => {
      const amt = Number(e.amount);
      return sum + (Number.isFinite(amt) ? amt : 0);
    }, 0);

    const catMap = {};
    for (const e of expenses) {
      const name = expenseCategory(e) || "Uncategorised";
      const amt = Number(e.amount);
      const row = catMap[name] || (catMap[name] = { name, total: 0, count: 0 });
      row.total += Number.isFinite(amt) ? amt : 0;
      row.count += 1;
    }
    const byCategory = Object.values(catMap).sort((a, b) => b.total - a.total);

    expenses.sort((a, b) => {
      if (sortField === "amount") return ((Number(a.amount) || 0) - (Number(b.amount) || 0)) * sortOrder;
      if (sortField === "createdAt") {
        return (new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()) * sortOrder;
      }
      const av = (a[sortField] ?? "").toString().toLowerCase();
      const bv = (b[sortField] ?? "").toString().toLowerCase();
      if (av < bv) return -1 * sortOrder;
      if (av > bv) return 1 * sortOrder;
      return 0;
    });

    const count = expenses.length;
    const pageRows = paged ? expenses.slice(page * rows, (page + 1) * rows) : expenses;

    res.status(200).json({
      expenses: pageRows,
      totalExpenses,   // money: sum over the whole filtered window
      count,           // records: how many matched in total (for the paginator)
      byCategory,
      pageInfo: { page, rows, sortField, sortOrder },
    });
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
