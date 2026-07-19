/**
 * @module Routes/AdminRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Admin entity, including endpoints for 
 * registration, login, and token validation. It is designed to handle 
 * authentication and validation logic for admin users in the application.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for the Admin routes.
 */
const { validateAdminToken, loginAdmin, registerAdmin, changeAdminPassword, updateAdminAccount } = require("../controllers/admin.controller");

//
// Route Definitions
//

/**
 * @route POST /admin/register
 * @description Register a new admin user
 * @access Private
 */
router.post("/admin/register", registerAdmin);

/**
 * @route POST /admin/login
 * @description Login an admin user and generate a token
 * @access Public
 */
router.post("/admin/login", loginAdmin);

/**
 * @route GET /admin/validate
 * @description Validate the admin user's authentication token
 * @access Private
 */
router.get("/admin/validate", validateAdminToken);

/**
 * @route POST /admin/change-password
 * @description Change the logged-in admin's own password
 * @access Private
 */
router.post("/admin/change-password", changeAdminPassword);

/**
 * @route PUT /admin/account
 * @description Super Admin updates their own account (name / email / password)
 * @access Private
 */
router.put("/admin/account", updateAdminAccount);

//
// Export Router
//
module.exports = router;
