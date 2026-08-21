/**
 * @module Routes/FeeReportRoutes
 * @version 1.0.0
 *
 * @description
 * Government-hospital revenue reporting (Phase 10). Aggregates fee transactions by
 * category / OPD / receptionist / payment method over a date window — powers the admin
 * dashboard and the accountant reconciliation screen. Auth is global (server/index.js).
 */

const express = require("express");
const router = express.Router();

const { getFeeReport, getDepartmentReport, getLabReport } = require("../controllers/feereport.controller");

router.get("/reports/fees", getFeeReport);
/** Per-department operational report (visits, patients, revenue, refunds, free/card, handover). */
router.get("/reports/departments", getDepartmentReport);
/** Laboratory activity: per-test counts/amounts + lab totals over a window. */
router.get("/reports/lab", getLabReport);

module.exports = router;
