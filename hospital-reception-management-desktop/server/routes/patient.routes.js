/**
 * @module Routes/PatientRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Patient entity, including operations
 * to create and retrieve patients. Routes are organized by REST methods
 * to ensure clarity and avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Patient routes.
 */
const {
    createPatient,
    getAllPatients,
    getPatientById,
    getPatientByRef,
    getPatientsByPhone,
    updatePatient,
    deletePatient,
} = require("../controllers/patient.controller");

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /patients
 * @description Retrieve all patients
 * @access Private
 */
router.get("/patients", getAllPatients);

/**
 * @route GET /patients/by-ref/:ref
 * @description Instant exact lookup by printed patient ID (P-000123) — used for QR/barcode scans.
 * @access Private
 */
router.get("/patients/by-ref/:ref", getPatientByRef);

/**
 * @route GET /patients/by-phone/:phone
 * @description Every patient registered on one phone number — backs the "same phone?" prompt.
 * @access Private
 */
router.get("/patients/by-phone/:phone", getPatientsByPhone);

/**
 * @route GET /patient/:id
 * @description Retrieve a single patient by its ID
 * @param {string} id - The unique identifier of the patient
 * @access Private
 */
router.get("/patient/:id", getPatientById);

/**
 * POST Routes
 */

/**
 * @route POST /patients
 * @description Create a new patient
 * @access Private
 */
router.post("/patients", createPatient);


/**
 * @route PUT /patient
 * @description Update patient
 * @access Private
 */
router.put("/patients", updatePatient);


/**
 * @route DELETE /patient
 * @description Delete patient
 * @access Private
 */
router.delete("/patient/:id", deletePatient);

//
// Export Router
//
module.exports = router;
