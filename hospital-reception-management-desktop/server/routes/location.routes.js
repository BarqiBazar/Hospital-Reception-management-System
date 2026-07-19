/**
 * @module Routes/LocationRoutes
 * @version 1.0.0
 *
 * @description
 * Routes for the location hierarchy (District -> Tehsil -> Union Council -> Village), Phase 4.
 * Collection paths are plural (/locations); item paths are singular (/location/:id).
 * `GET /locations?type=&parentId=` returns a level's children for cascading selectors.
 * `POST /locations/seed` seeds the starter Bagh hierarchy (idempotent).
 * Auth is applied globally in server/index.js.
 */

const express = require("express");
const router = express.Router();

const {
  getLocations,
  createLocation,
  getLocationById,
  editLocation,
  deleteLocation,
  seedLocations,
} = require("../controllers/location.controller");

router.get("/locations", getLocations);
router.post("/locations/seed", seedLocations);
router.get("/location/:id", getLocationById);
router.post("/locations", createLocation);
router.put("/location/:id", editLocation);
router.delete("/location/:id", deleteLocation);

module.exports = router;
