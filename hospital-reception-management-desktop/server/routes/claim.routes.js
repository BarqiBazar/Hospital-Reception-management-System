/**
 * @module Routes/ClaimRoutes
 * @version 1.0.0
 *
 * @description
 * Card-scheme claims — the accountant's ledger of money owed by a Health Card programme, and of the
 * refunds due to patients who paid because their card was not active.
 *
 * There is deliberately NO create route: claims are raised by the server when a visit is recorded
 * (transaction.controller · raiseClaim). A claim is a demand for public money; a client may move one
 * through its lifecycle, never invent one.
 *
 * Auth is global (server/index.js); who may act lives in the controller + route guard.
 */

const express = require("express");
const router = express.Router();

const {
  listClaims, claimSummary, claimDay, submitClaims, receiveClaims, refundClaim, rejectClaims, writeOffClaims,
  claimsForPatient,
} = require("../controllers/claim.controller");

router.get("/claims/summary", claimSummary);
router.get("/claims/day", claimDay);
router.get("/claims/patient/:patientRef", claimsForPatient);
router.get("/claims", listClaims);

router.post("/claims/submit", submitClaims);
router.post("/claims/receive", receiveClaims);
router.post("/claims/reject", rejectClaims);
router.post("/claims/write-off", writeOffClaims);
router.post("/claims/:id/refund", refundClaim);

module.exports = router;
