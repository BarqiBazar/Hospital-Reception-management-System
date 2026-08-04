/**
 * @module Routes/PatientFlowRoutes
 *
 * Patient flow analytics — how the hospital runs, read by the Medical Superintendent and the Super
 * Admin. Separate from the fee report on purpose: this one counts VISITS, that one counts rupees.
 * Auth is global (server/index.js); the route guard gates who may open the screen.
 */
const express = require("express");
const router = express.Router();
const { getPatientFlow } = require("../controllers/patientflow.controller");

router.get("/reports/patient-flow", getPatientFlow);

module.exports = router;
