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

const { getFeeReport } = require("../controllers/feereport.controller");

router.get("/reports/fees", getFeeReport);

module.exports = router;
