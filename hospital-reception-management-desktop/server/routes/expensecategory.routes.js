/**
 * @module Routes/CategoryRoutes
 * @version 1.0.0
 * 
 * @description
 * This file defines the routes for the Category entity, including operations
 * to create, retrieve, update, and delete categories. Routes are organized
 * by REST methods for clarity and to avoid conflicts.
 */

const express = require("express");
const router = express.Router();

/**
 * Importing Controller Functions
 * These functions handle the business logic for Category routes.
 */
const {
  createCategory,
  getCategories,
  getCategoryById,
  editCategory,
  deleteCategory,
} = require("../controllers/expensecategory.controller");

//
// Route Definitions
//

/**
 * GET Routes
 */

/**
 * @route GET /categories
 * @description Retrieve all categories
 * @access Private
 */
router.get("/expensecategories", getCategories);

/**
 * @route GET /category/:id
 * @description Retrieve a single category by its ID
 * @param {string} id - The unique identifier of the category
 * @access Private
 */
router.get("/expensecategory/:id", getCategoryById);

/**
 * POST Routes
 */

/**
 * @route POST /categories
 * @description Create a new category
 * @access Private
 */
router.post("/expensecategories", createCategory);

/**
 * PUT Routes
 */

/**
 * @route PUT /category/:id
 * @description Update an existing category by its ID
 * @param {string} id - The unique identifier of the category
 * @access Private
 */
router.put("/expensecategory/:id", editCategory);

/**
 * DELETE Routes
 */

/**
 * @route DELETE /category/:id
 * @description Delete a category by its ID
 * @param {string} id - The unique identifier of the category
 * @access Private
 */
router.delete("/expensecategory/:id", deleteCategory);

//
// Export Router
//
module.exports = router;
