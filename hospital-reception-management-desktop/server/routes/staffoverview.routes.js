/**
 * @module Routes/StaffOverviewRoutes
 * @version 1.0.0
 *
 * @description
 * Medical Superintendent hospital overview — staff presence/absence + workload + OPD activity for a day.
 * Auth is global (server/index.js); role access (Super Admin / MS) is checked in the controller.
 */

const express = require("express");
const router = express.Router();

const { getStaffOverview } = require("../controllers/staffoverview.controller");

router.get("/reports/staff-overview", getStaffOverview);

module.exports = router;
