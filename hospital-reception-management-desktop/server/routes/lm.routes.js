/**
 * @module Routes/LmRoutes
 *
 * @description
 * Laboratory Module (LM) (everything under `/lms`). Authentication is global
 * (server/index.js -> authenticateToken); every LM route is also permission-guarded in server/lm.
 */
const express = require("express");
const router = express.Router();

const { getServices } = require("../lm");
const { createLmRouter } = require("../lm/routes");

let lmRouter;
router.use("/lms", (req, res, next) => {
  if (!lmRouter) {
    const s = getServices();
    if (!s) return res.status(503).json({ message: "Laboratory module is not available.", code: "LMS_UNAVAILABLE" });
    lmRouter = createLmRouter(s);
  }
  return lmRouter(req, res, next);
});

module.exports = router;
