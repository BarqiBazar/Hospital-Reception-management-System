/**
 * @module Routes/ClosingRoutes
 * @version 1.0.0
 *
 * @description
 * Daily cash closing (accountant day-end reconciliation). Persists/loads one closing record per day.
 * Auth is global (server/index.js); write access is checked in the controller (reconciliation.create).
 */

const express = require("express");
const router = express.Router();

const { getClosing, saveClosing } = require("../controllers/closing.controller");

router.get("/reports/closing", getClosing);
router.post("/reports/closing", saveClosing);

module.exports = router;
