/**
 * @module Routes/LedgerRoutes
 * @version 1.0.0
 *
 * @description
 * Per-employee cash ledger (accountant day-end carry-forward + settlements). Auth is global
 * (server/index.js); role checks (accountant / admin / MS, or self-read for a receptionist) live in
 * the controller.
 */

const express = require("express");
const router = express.Router();

const { getLedger, getLedgerSummary, getStatement, getDaybook, getHandovers, postEntry, deleteEntry } = require("../controllers/ledger.controller");

router.get("/reports/ledger/summary", getLedgerSummary);
router.get("/reports/ledger/statement", getStatement);
router.get("/reports/ledger/daybook", getDaybook);
router.get("/reports/ledger/handovers", getHandovers);
router.get("/reports/ledger", getLedger);
router.post("/reports/ledger/entry", postEntry);
router.delete("/reports/ledger/entry/:id", deleteEntry);

module.exports = router;
