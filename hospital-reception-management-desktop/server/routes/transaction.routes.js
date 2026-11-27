/**
 * @module Routes/TransactionRoutes
 * @version 1.0.1
 * 
 * @description
 * This file defines the routes for the Transaction entity, including operations to 
 * create, retrieve, and analyze transactions, as well as handle pending transactions.
 * Routes are organized by REST methods for clarity and maintainability.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Transaction routes.
 */
const {
  createTransaction,
  getAllTransactions,
  createPendingTransaction,
  getPendingOrders,
  calculateTransactionStatistics,
  removePendingTransaction,
  deleteTransaction,
  getTransactionsByStatus,
  getTransactionsReport,
  markReceived,
  voidTransaction,
  collectBalance,
  findByReceipt,
  getReportLink,
  setOutcome,
  setEmergencyLevel,
  getQueue,
  updateQueueStatus,
} = require("../controllers/transaction.controller");

const {
  createRefund,
  getRefundsForTransaction,
  listRefunds,
  voidRefund
} = require('../controllers/refund.controller')
//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /transactions
 * @description Retrieve all transactions
 * @access Private
 */
router.get('/transactions', getAllTransactions);

/**
 * @route GET /transactions/pending
 * @description Retrieve all pending transactions
 * @access Private
 */
router.get('/transactions/pending', getPendingOrders);

/**
 * @route GET /transactions/statistics
 * @description Retrieve statistics
 * @access Private (Requires "view" permission)
 */
router.get('/transactions/statistics', calculateTransactionStatistics);

/**
 * @route GET /transactions/status/:status
 * @description Retrieve transactions filtered by status (paid | pending | delete)
 * @access Private
 */
router.get("/transactions/status/:status", getTransactionsByStatus);

/**
 * @route GET /transactions/report
 * @description Report by sub-user and precise date/time range with pagination & totals
 * @query createdBy, startDate, endDate, page, rows, sortField, sortOrder, filter
 * @access Private
 */
router.get("/transactions/report", getTransactionsReport);

/** @route GET /transactions/outstanding?receipt= — find a laboratory visit by receipt number, to collect its balance */
router.get("/transactions/outstanding", findByReceipt);

/** @route GET /transactions/:id/report-link — the link for the report QR code on a laboratory receipt */
router.get("/transactions/:id/report-link", getReportLink);

/**
 * POST Routes
 */

/**
 * @route POST /transactions
 * @description Create a new transaction
 * @access Private
 */
router.post('/transactions', createTransaction);

/**
 * @route POST /transactions/pending
 * @description Create a pending transaction
 * @access Private
 */
router.post('/transactions/pending', createPendingTransaction);

/**
 * DELETE Routes
 */

/**
 * @route DELETE /transactions/pending/:id
 * @description Remove a single pending transaction by ID (if status is "pending")
 * @access Private
 */
router.delete('/transactions/pending/:id', removePendingTransaction);

/**
 * @route DELETE /transactions/:id
 * @description Soft delete a non-pending transaction by marking status="delete"
 * @access Private
 */
router.delete("/transactions/:id", deleteTransaction);

/** @route POST /transactions/:id/received — mark a collection as received/handed over (after print + Done) */
router.post("/transactions/:id/received", markReceived);

/** @route POST /transactions/:id/outcome — set an Emergency patient's outcome (daily report) */
router.post("/transactions/:id/outcome", setOutcome);

/** @route POST /transactions/:id/level — set/correct an Emergency patient's triage level P1..P5 */
router.post("/transactions/:id/level", setEmergencyLevel);

/** @route POST /transactions/:id/collect — record money received against a laboratory visit's outstanding balance */
router.post("/transactions/:id/collect", collectBalance);

/** @route POST /transactions/:id/void — void a recorded fee (correction), with a reason; excluded from revenue */
router.post("/transactions/:id/void", voidTransaction);

/** @route GET /queue — today's OPD patient queue (by token), optionally ?opd=<id>&date=YYYY-MM-DD */
router.get("/queue", getQueue);

/** @route POST /transactions/:id/queue-status — set waiting|serving|done|skipped */
router.post("/transactions/:id/queue-status", updateQueueStatus);


router.post("/transactions/:id/refunds", createRefund);
router.get("/transactions/:id/refunds", getRefundsForTransaction);
router.get("/refunds", listRefunds);
router.post("/refunds/:refundId/void", voidRefund);

//
// Export Router
//
module.exports = router;
