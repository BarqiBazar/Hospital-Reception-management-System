/**
 * @module Routes/ExpenseRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Expense entity, including operations
 * to create, retrieve, and aggregate expenses. Routes are organized
 * by REST methods to ensure clarity and avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Expense routes.
 */
const {
    createExpense,
    getAllExpenses,
    updateExpense,
    deleteExpense,
    getAggregatedExpenses,
} = require("../controllers/expense.controller");

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /expenses
 * @description Retrieve all expenses
 * @access Private
 */
router.get("/expenses", getAllExpenses);

/**
 * @route GET /expenses/aggregated-expenses
 * @description Retrieve aggregated expenses
 * @access Private
 */
router.get("/expenses/aggregated-expenses", getAggregatedExpenses);

/**
 * POST Routes
 */

/**
 * @route POST /expenses
 * @description Create a new expense
 * @access Private
 */
router.post("/expenses", createExpense);

/**
 * PUT / DELETE Routes
 */

/**
 * @route PUT /expenses/:id
 * @description Update an existing expense
 * @access Private
 */
router.put("/expenses/:id", updateExpense);

/**
 * @route DELETE /expenses/:id
 * @description Delete an expense
 * @access Private
 */
router.delete("/expenses/:id", deleteExpense);

//
// Export Router
//
module.exports = router;
