/**
 * @module Routes/LabTestRoutes
 * @version 1.0.0
 *
 * @description
 * Routes for the laboratory test catalog entity (government-hospital config, Phase 3).
 * Collection paths are plural (/labtests); item paths are singular (/labtest/:id).
 * Auth is applied globally in server/index.js.
 */

const express = require("express");
const router = express.Router();

const {
  getLabTests,
  createLabTest,
  getLabTestById,
  editLabTest,
  deleteLabTest,
} = require("../controllers/labtest.controller");

router.get("/labtests", getLabTests);
router.get("/labtest/:id", getLabTestById);
router.post("/labtests", createLabTest);
router.put("/labtest/:id", editLabTest);
router.delete("/labtest/:id", deleteLabTest);

module.exports = router;
