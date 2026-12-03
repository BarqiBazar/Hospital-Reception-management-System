/**
 * @module Routes/SettingsRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Settings entity, including operations
 * to create and retrieve application settings. Routes are organized
 * by REST methods to ensure clarity and avoid conflicts.
 */

const express = require("express");
const { createSettings, getSettings, updateHospitalNiche, updatePrintSettings, updateFeeConfig, updateClosingConfig, getReportAddress, checkReportAddress } = require("../controllers/settings.controller");
const router = express.Router();

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /settings
 * @description Retrieve application settings
 * @access Private
 */
router.get("/settings", getSettings);

/** @route GET /settings/report-address — the web address the report QR codes use right now (Super Admin + MS) */
router.get("/settings/report-address", getReportAddress);
/** @route GET /settings/report-address/check — does that address really reach this server? (Super Admin + MS) */
router.get("/settings/report-address/check", (req, res) => checkReportAddress(req, res));

/**
 * POST Routes
 */

/**
 * @route POST /settings
 * @description Create or update application settings
 * @access Private
 */
router.post("/settings", createSettings);

/** @route POST /settings/niche — set hospital type (government/private) + private extras (Super Admin only) */
router.post("/settings/niche", updateHospitalNiche);

/** @route POST /settings/print — update receipt / slip print text (Super Admin + MS) */
router.post("/settings/print", updatePrintSettings);

/** @route POST /settings/feeconfig — fixed OPD fee + specialty types + patient types (Super Admin only) */
router.post("/settings/feeconfig", updateFeeConfig);

/** @route POST /settings/closing — official day-end closing time (Super Admin + MS) */
router.post("/settings/closing", updateClosingConfig);

//
// Export Router
//
module.exports = router;
