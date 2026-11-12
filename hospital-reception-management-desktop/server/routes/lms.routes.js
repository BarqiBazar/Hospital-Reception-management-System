/**
 * @module Routes/LmsRoutes
 *
 * @description
 * Laboratory Management System module (everything under `/lms`). Authentication is global
 * (server/index.js -> authenticateToken); every LMS route is also permission-guarded in server/lms.
 */
const express = require("express");
const router = express.Router();

const { getServices } = require("../lms");
const { createLmsRouter } = require("../lms/routes");

let lmsRouter;
router.use("/lms", (req, res, next) => {
  if (!lmsRouter) {
    const s = getServices();
    if (!s) return res.status(503).json({ message: "Laboratory module is not available.", code: "LMS_UNAVAILABLE" });
    lmsRouter = createLmsRouter(s);
  }
  return lmsRouter(req, res, next);
});

module.exports = router;
