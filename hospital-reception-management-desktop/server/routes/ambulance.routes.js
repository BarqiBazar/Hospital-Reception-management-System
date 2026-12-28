/**
 * @module Routes/AmbulanceRoutes
 * @version 1.0.0
 *
 * @description
 * Routes for the Ambulance module: vehicles (the fleet), drivers, and trips (the dispatch
 * token issued at departure and closed on return with the mileage).
 */

const express = require("express");
const router = express.Router();

const {
  createVehicle,
  getVehicles,
  getVehicleById,
  editVehicle,
  deleteVehicle,
  createDriver,
  getDrivers,
  getDriverById,
  editDriver,
  deleteDriver,
} = require("../controllers/ambulance.controller");

const {
  issueTrip,
  closeTrip,
  cancelTrip,
  getTrips,
  getTripById,
  getStats,
} = require("../controllers/ambulanceTrip.controller");

// ---- Vehicles ----
router.get("/ambulance/vehicles", getVehicles);
router.get("/ambulance/vehicle/:id", getVehicleById);
router.post("/ambulance/vehicles", createVehicle);
router.put("/ambulance/vehicle/:id", editVehicle);
router.delete("/ambulance/vehicle/:id", deleteVehicle);

// ---- Drivers ----
router.get("/ambulance/drivers", getDrivers);
router.get("/ambulance/driver/:id", getDriverById);
router.post("/ambulance/drivers", createDriver);
router.put("/ambulance/driver/:id", editDriver);
router.delete("/ambulance/driver/:id", deleteDriver);

// ---- Trips (the dispatch token) ----
router.get("/ambulance/trips", getTrips);
router.get("/ambulance/stats", getStats);
router.get("/ambulance/trip/:id", getTripById);
router.post("/ambulance/trips", issueTrip);
router.put("/ambulance/trip/:id/close", closeTrip);
router.put("/ambulance/trip/:id/cancel", cancelTrip);

module.exports = router;
