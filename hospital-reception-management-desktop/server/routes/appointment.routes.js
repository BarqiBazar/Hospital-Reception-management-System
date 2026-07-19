/**
 * @module Routes/AppointmentRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Appointment entity, including operations
 * to create, retrieve, update, and filter appointments. Routes are organized
 * by REST methods to ensure clarity and avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Appointment routes.
 */
const { 
  createAppointment,
  getAppointments,
  updateAppointment,
  getAppointmentById,
  getAppointmentsByDate, 
  getAppointmentsByPatientId,
  deleteAppointment
} = require("../controllers/appointment.controller");

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /appointments
 * @description Retrieve all appointments
 * @access Private
 */
router.get('/appointments', getAppointments);

/**
 * @route GET /appointment/:id
 * @description Retrieve a single appointment by its ID
 * @param {string} id - The unique identifier of the appointment
 * @access Private
 */
router.get('/appointment/:id', getAppointmentById);

/**
 * @route GET /appointments/patient/:patientId
 * @description Retrieve appointments filtered by a Patient's _id
 * @param {string} patientId - The Patient Id to filter appointments
 * @access Private
 */
router.get('/appointments/patient/:patientId', getAppointmentsByPatientId);

/**
 * @route GET /appointments/date/:appointmentDate
 * @description Retrieve appointments filtered by a specific date
 * @param {string} appointmentDate - The date to filter appointments
 * @access Private
 */
router.get('/appointments/date/:appointmentDate', getAppointmentsByDate);

/**
 * POST Routes
 */

/**
 * @route POST /appointments
 * @description Create a new appointment
 * @access Private
 */
router.post('/appointments', createAppointment);

/**
 * PUT Routes
 */

/**
 * @route PUT /appointment/:id
 * @description Update an existing appointment by its ID
 * @param {string} id - The unique identifier of the appointment
 * @access Private
 */
router.put('/appointment/:id', updateAppointment);

/**
 * DELETE Routes
 */

/**
 * @route DELETE /appointment/:id
 * @description delete existing appointment by its ID
 * @param {string} id - The unique identifier of the appointment
 * @access Private
 */
router.delete('/appointment/:id', deleteAppointment);
//
// Export Router
//
module.exports = router;
