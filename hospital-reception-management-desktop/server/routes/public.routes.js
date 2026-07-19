/**
 * @module Routes/PublicRoutes
 * @description No-auth endpoints (whitelisted in middlewares/auth.js). Currently exposes the
 * hospital identity so the login screen can show the real hospital name before sign-in.
 */
const express = require("express");
const router = express.Router();
const { getHospitalInfo } = require("../controllers/public.controller");

router.get("/public/hospital", getHospitalInfo);

module.exports = router;
