/**
 * @module Routes/StaffRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Staff entity, including operations to 
 * create, retrieve, update, delete staff members, and handle staff authentication.
 * Routes are organized by REST methods to ensure clarity and avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Staff routes.
 */
const {
  createStaffMember,
  getStaffMembers,
  staffLogin,
  validateStaffToken,
  deleteStaffMember,
  editStaff,
  getAllRegisteredUsers,
  changeStaffPassword,
} = require("../controllers/staff.controller");

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /staff
 * @description Retrieve all staff members
 * @access Private
 */
router.get("/staff", getStaffMembers);

/**
 * @route GET /staff/validate
 * @description Validate staff authentication token
 * @access Private
 */
router.get("/staff/validate", validateStaffToken);

/**
 * POST Routes
 */

/**
 * @route POST /staff
 * @description Create a new staff member
 * @access Private
 */
router.post("/staff", createStaffMember);

/**
 * @route POST /staff/login
 * @description Staff login and generate a token
 * @access Public
 */
router.post("/staff/login", staffLogin);

/**
 * @route POST /staff/change-password
 * @description Change the logged-in staff member's own password
 * @access Private
 */
router.post("/staff/change-password", changeStaffPassword);


/**
 * @route GET /staff/registered
 * @desc  All registered users for this clinic (admin + staff)
 * @access Private
 */
router.get("/staff/registered", getAllRegisteredUsers);

/**
 * PUT Routes
 */

/**
 * @route PUT /staff/:id
 * @description Update an existing staff member by their ID
 * @param {string} id - The unique identifier of the staff member
 * @access Private
 */
router.put("/staff/:id", editStaff);

/**
 * DELETE Routes
 */

/**
 * @route DELETE /staff/:id
 * @description Delete a staff member by their ID
 * @param {string} id - The unique identifier of the staff member
 * @access Private
 */
router.delete("/staff/:id", deleteStaffMember);

//
// Export Router
//
module.exports = router;
