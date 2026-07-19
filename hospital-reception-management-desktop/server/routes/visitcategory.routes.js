/**
 * @module Routes/VisitCategoryRoutes
 * @version 1.0.0
 *
 * @description
 * Routes for the visit/billing category entity (government-hospital config, Phase 3).
 * Collection paths are plural (/visitcategories); item paths are singular (/visitcategory/:id).
 * Auth is applied globally in server/index.js.
 */

const express = require("express");
const router = express.Router();

const {
  getVisitCategories,
  createVisitCategory,
  getVisitCategoryById,
  editVisitCategory,
  deleteVisitCategory,
} = require("../controllers/visitcategory.controller");

router.get("/visitcategories", getVisitCategories);
router.get("/visitcategory/:id", getVisitCategoryById);
router.post("/visitcategories", createVisitCategory);
router.put("/visitcategory/:id", editVisitCategory);
router.delete("/visitcategory/:id", deleteVisitCategory);

module.exports = router;
