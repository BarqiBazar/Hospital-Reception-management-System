/**
 * @module Routes/OpdRoutes
 * @version 1.0.0
 *
 * @description
 * Routes for the OPD/department entity (government-hospital config, Phase 3).
 * Collection paths are plural (/opds); item paths are singular (/opd/:id).
 * Auth is applied globally in server/index.js.
 */

const express = require("express");
const router = express.Router();

const {
  getOpds,
  createOpd,
  getOpdById,
  editOpd,
  deleteOpd,
} = require("../controllers/opd.controller");

router.get("/opds", getOpds);
router.get("/opd/:id", getOpdById);
router.post("/opds", createOpd);
router.put("/opd/:id", editOpd);
router.delete("/opd/:id", deleteOpd);

module.exports = router;
