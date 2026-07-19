/**
 * @module Routes/DoctorRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Doctor entity, including operations
 * to create, retrieve, update, and delete doctor. Routes are organized
 * by REST methods for clarity and to avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for  routes.
 */

const {
  getDoctors,
  createDoctor,
  getDoctorById,
  editDoctor,
  deleteDoctor,
} = require("../controllers/doctor.controller");

//
// Route Definitions
//


/**
 * GET Routes
 */

/**
 * @route GET /doctors
 * @description Retrieve all doctors
 * @access Private
 */
router.get("/doctors", getDoctors);

/**
 * @route GET /doctor/:id
 * @description Retrieve a single doctor by its ID
 * @param {string} id - The unique identifier of the doctor
 * @access Private
 */
router.get("/doctor/:id", getDoctorById);

/**
 * POST Routes
 */


/**
 * @route POST /doctors
 * @description Create a new doctor
 * @access Private
 */
router.post("/doctors", createDoctor);

/**
 * PUT Routes
 */

/**
 * @route PUT /doctor/:id
 * @description Update an existing doctor by its ID
 * @param {string} id - The unique identifier of the doctor
 * @access Private
 */
router.put("/doctor/:id", editDoctor);

/**
 * DELETE Routes
 */

/**
 * @route DELETE /doctor/:id
 * @description Delete a doctor by its ID
 * @param {string} id - The unique identifier of the doctor
 * @access Private
 */
router.delete("/doctor/:id", deleteDoctor);

//
// Export Router
//

module.exports = router;
