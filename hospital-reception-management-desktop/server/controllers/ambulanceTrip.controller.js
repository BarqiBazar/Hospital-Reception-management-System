const { dbAmbulance } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");
const { scopeKey, listByType, findOwnedDoc } = require("./ambulance.controller");

/**
 * Per-admin, ever-increasing token number for an ambulance trip (never resets — a hospital's
 * ambulance log is small enough, unlike the OPD daily token, that a running count reads better than
 * one that restarts). Collision-safe across desks via the same counter-doc + 409-retry pattern used
 * by generateTransactionRef/generateTokenNumber (utils/helpers.js).
 */
const generateTripTokenNumber = async (key) => {
  const docId = `amb_counter_${key}`;
  try {
    let doc;
    try {
      doc = await dbAmbulance.get(docId);
    } catch (err) {
      if (err.status === 404) {
        doc = { _id: docId, type: "counter", count: 0 };
      } else {
        throw err;
      }
    }
    const next = (doc.count || 0) + 1;
    doc.count = next;
    await dbAmbulance.put(doc);
    return next;
  } catch (err) {
    if (err.status === 409 || err.statusCode === 409) {
      return generateTripTokenNumber(key);
    }
    console.error("Error generating ambulance token number:", err.message);
    throw new Error("Unable to generate ambulance token number.");
  }
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Keeps only the known District/Tehsil/UC/Village fields from whatever the LocationCascade picker
 * sent (same shape patient registration already saves) — never store arbitrary client JSON verbatim.
 * Optional: a trip with no location picked (e.g. a hospital-to-hospital transfer) stores null.
 */
const sanitizeLocation = (location) => {
  if (!location || typeof location !== "object") return null;
  const { districtId, district, tehsilId, tehsil, ucId, unionCouncil, villageId, village } = location;
  if (!districtId && !tehsilId && !ucId && !villageId) return null;
  return {
    districtId: districtId || null, district: district || "",
    tehsilId: tehsilId || null, tehsil: tehsil || "",
    ucId: ucId || null, unionCouncil: unionCouncil || "",
    villageId: villageId || null, village: village || "",
  };
};

const issueTrip = async (req, res) => {
  try {
    const key = scopeKey(req);
    const {
      vehicleId, driverId, startOdometer, purpose, direction, pickupLocation, location, destination, destinationLocation,
      patientRef, patientName, callerName, callerPhone, callerRelation, notes,
    } = req.body;

    if (!vehicleId || !driverId) {
      return res.status(400).json({ message: "Select both an ambulance and a driver" });
    }
    if (!purpose?.trim()) {
      return res.status(400).json({ message: "Purpose of the trip is required" });
    }
    if (!patientName?.trim() && !callerName?.trim()) {
      return res.status(400).json({ message: "Patient name or caller name is required" });
    }
    const odometer = Number(startOdometer);
    if (!Number.isFinite(odometer) || odometer < 0) {
      return res.status(400).json({ message: "Starting odometer reading is required" });
    }

    const vehicle = await findOwnedDoc(key, "vehicle", vehicleId);
    if (!vehicle) return res.status(404).json({ message: "Ambulance not found" });
    if (vehicle.currentTripId) {
      return res.status(400).json({ message: "This ambulance is already out on a trip" });
    }
    if (vehicle.status !== "available") {
      return res.status(400).json({ message: `This ambulance is marked "${vehicle.status}" and cannot be dispatched` });
    }
    if (odometer < Number(vehicle.currentOdometer || 0)) {
      return res.status(400).json({
        message: `Starting odometer (${odometer} km) cannot be less than this ambulance's last recorded reading (${vehicle.currentOdometer || 0} km)`,
      });
    }

    const driver = await findOwnedDoc(key, "driver", driverId);
    if (!driver) return res.status(404).json({ message: "Driver not found" });
    if (driver.currentTripId) {
      return res.status(400).json({ message: "This driver is already out on a trip" });
    }
    if (driver.status !== "active") {
      return res.status(400).json({ message: "This driver is marked inactive" });
    }

    const tokenNumber = await generateTripTokenNumber(key);
    const nowIso = new Date().toISOString();

    const trip = {
      _id: uuid(),
      type: "trip",
      tokenNumber,
      vehicle: { id: vehicle._id, vehicleNumber: vehicle.vehicleNumber, model: vehicle.model || "" },
      driver: { id: driver._id, name: driver.name, phone: driver.phone || "" },
      patientRef: patientRef || null,
      patientName: patientName?.trim() || "",
      callerName: callerName?.trim() || "",
      callerPhone: callerPhone?.trim() || "",
      callerRelation: callerRelation?.trim() || "",
      purpose: purpose.trim(),
      // Which end of the trip the desk actually chose (pick: coming in / dropoff: going out) — the
      // other side's fields are still filled in, just with the hospital's own name/no location.
      direction: direction === "dropoff" ? "dropoff" : "pickup",
      pickupLocation: pickupLocation?.trim() || "",
      location: sanitizeLocation(location),
      destination: destination?.trim() || "",
      destinationLocation: sanitizeLocation(destinationLocation),
      startOdometer: odometer,
      startTime: nowIso,
      status: "out",
      endOdometer: null,
      endTime: null,
      distanceKm: null,
      charges: 0,
      issuedBy: { id: req.user._id, name: req.user.name || req.user.username || "" },
      closedBy: null,
      notes: notes?.trim() || "",
      createdBy: req.user._id,
      createdAt: nowIso,
    };
    if (req.user.role !== "admin") trip.admin = req.user.adminId;

    await dbAmbulance.put(trip);

    await dbAmbulance.put({ ...vehicle, currentTripId: trip._id });
    await dbAmbulance.put({ ...driver, currentTripId: trip._id });

    res.status(201).json({ message: "Ambulance token issued", trip });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - ISSUE TRIP: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error issuing ambulance token", error: err.message });
  }
};

const closeTrip = async (req, res) => {
  try {
    const key = scopeKey(req);
    const trip = await findOwnedDoc(key, "trip", req.params.id);
    if (!trip) return res.status(404).json({ message: "Trip not found" });
    if (trip.status !== "out") {
      return res.status(400).json({ message: `This trip is already ${trip.status}` });
    }

    const { endOdometer, charges, notes } = req.body;
    const odometer = Number(endOdometer);
    if (!Number.isFinite(odometer)) {
      return res.status(400).json({ message: "Return odometer reading is required" });
    }
    if (odometer < Number(trip.startOdometer)) {
      return res.status(400).json({
        message: `Return odometer (${odometer} km) cannot be less than the starting reading (${trip.startOdometer} km)`,
      });
    }

    const nowIso = new Date().toISOString();
    const updatedTrip = {
      ...trip,
      status: "closed",
      endOdometer: odometer,
      endTime: nowIso,
      distanceKm: round2(odometer - Number(trip.startOdometer)),
      charges: charges !== undefined ? Number(charges) || 0 : trip.charges || 0,
      notes: notes !== undefined ? notes.trim() : trip.notes,
      closedBy: { id: req.user._id, name: req.user.name || req.user.username || "" },
      updatedAt: nowIso,
    };
    await dbAmbulance.put(updatedTrip);

    const vehicle = await findOwnedDoc(key, "vehicle", trip.vehicle.id);
    if (vehicle) {
      await dbAmbulance.put({ ...vehicle, currentOdometer: odometer, currentTripId: null });
    }
    const driver = await findOwnedDoc(key, "driver", trip.driver.id);
    if (driver) {
      await dbAmbulance.put({ ...driver, currentTripId: null });
    }

    res.status(200).json({ message: "Trip closed — ambulance is available again", trip: updatedTrip });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - CLOSE TRIP: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error closing trip", error: err.message });
  }
};

const cancelTrip = async (req, res) => {
  try {
    const key = scopeKey(req);
    const trip = await findOwnedDoc(key, "trip", req.params.id);
    if (!trip) return res.status(404).json({ message: "Trip not found" });
    if (trip.status !== "out") {
      return res.status(400).json({ message: `This trip is already ${trip.status}` });
    }

    const nowIso = new Date().toISOString();
    const updatedTrip = {
      ...trip,
      status: "cancelled",
      endTime: nowIso,
      closedBy: { id: req.user._id, name: req.user.name || req.user.username || "" },
      updatedAt: nowIso,
    };
    await dbAmbulance.put(updatedTrip);

    const vehicle = await findOwnedDoc(key, "vehicle", trip.vehicle.id);
    if (vehicle) await dbAmbulance.put({ ...vehicle, currentTripId: null });
    const driver = await findOwnedDoc(key, "driver", trip.driver.id);
    if (driver) await dbAmbulance.put({ ...driver, currentTripId: null });

    res.status(200).json({ message: "Trip cancelled", trip: updatedTrip });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - CANCEL TRIP: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error cancelling trip", error: err.message });
  }
};

const getTrips = async (req, res) => {
  try {
    const key = scopeKey(req);
    let trips = await listByType(key, "trip");

    const { status, vehicleId, driverId, dateFrom, dateTo } = req.query;
    if (status) trips = trips.filter((t) => t.status === status);
    if (vehicleId) trips = trips.filter((t) => t.vehicle?.id === vehicleId);
    if (driverId) trips = trips.filter((t) => t.driver?.id === driverId);
    if (dateFrom) trips = trips.filter((t) => t.startTime >= dateFrom);
    if (dateTo) trips = trips.filter((t) => t.startTime <= `${dateTo}T23:59:59.999Z`);

    const filter = req.query.filter?.toLowerCase() || "";
    if (filter) {
      trips = trips.filter((t) =>
        [t.patientName, t.callerName, t.callerPhone, t.vehicle?.vehicleNumber, t.driver?.name, `${t.tokenNumber || ""}`]
          .some((f) => `${f || ""}`.toLowerCase().includes(filter))
      );
    }

    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "startTime";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;

    trips = [...trips].sort((a, b) => {
      const aValue = a[sortField] ?? "";
      const bValue = b[sortField] ?? "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    const totalTrips = trips.length;
    const paginatedTrips = trips.slice(page * rows, (page + 1) * rows);

    res.status(200).json({ trips: paginatedTrips, totalTrips });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - GET TRIPS: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching trips", error: err.message });
  }
};

const getTripById = async (req, res) => {
  try {
    const key = scopeKey(req);
    const trip = await findOwnedDoc(key, "trip", req.params.id);
    if (!trip) return res.status(404).json({ message: "Trip not found" });
    res.status(200).json({ trip });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - GET TRIP: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching trip", error: err.message });
  }
};

/** Per-vehicle and per-driver totals (trip count + kilometers + charges), for the Reports tab. */
const getStats = async (req, res) => {
  try {
    const key = scopeKey(req);
    const trips = (await listByType(key, "trip")).filter((t) => t.status === "closed");

    const byVehicle = new Map();
    const byDriver = new Map();
    const byUc = new Map();
    let totalTrips = 0;
    let totalKm = 0;
    let totalCharges = 0;

    for (const t of trips) {
      totalTrips += 1;
      totalKm += Number(t.distanceKm) || 0;
      totalCharges += Number(t.charges) || 0;

      if (t.vehicle?.id) {
        const row = byVehicle.get(t.vehicle.id) || { id: t.vehicle.id, vehicleNumber: t.vehicle.vehicleNumber, trips: 0, totalKm: 0, totalCharges: 0 };
        row.trips += 1;
        row.totalKm = round2(row.totalKm + (Number(t.distanceKm) || 0));
        row.totalCharges += Number(t.charges) || 0;
        byVehicle.set(t.vehicle.id, row);
      }
      if (t.driver?.id) {
        const row = byDriver.get(t.driver.id) || { id: t.driver.id, name: t.driver.name, trips: 0, totalKm: 0, totalCharges: 0 };
        row.trips += 1;
        row.totalKm = round2(row.totalKm + (Number(t.distanceKm) || 0));
        row.totalCharges += Number(t.charges) || 0;
        byDriver.set(t.driver.id, row);
      }

      // Grouped by Union Council (falls back to "Not specified" for trips with no location picked,
      // e.g. a hospital-to-hospital transfer) so management can see which areas use the ambulance most.
      // The "area served" Union Council is whichever side was actually chosen for this trip: the
      // pickup area for a trip bringing a patient in, the destination area for one dropping one off.
      const sideLocation = t.direction === "dropoff" ? t.destinationLocation : t.location;
      const ucKey = sideLocation?.ucId || "none";
      const ucLabel = sideLocation?.unionCouncil || "Not specified";
      const ucRow = byUc.get(ucKey) || { unionCouncil: ucLabel, trips: 0, totalKm: 0, totalCharges: 0 };
      ucRow.trips += 1;
      ucRow.totalKm = round2(ucRow.totalKm + (Number(t.distanceKm) || 0));
      ucRow.totalCharges += Number(t.charges) || 0;
      byUc.set(ucKey, ucRow);
    }

    res.status(200).json({
      totals: { trips: totalTrips, totalKm: round2(totalKm), totalCharges: round2(totalCharges) },
      vehicles: [...byVehicle.values()].sort((a, b) => b.trips - a.trips),
      drivers: [...byDriver.values()].sort((a, b) => b.trips - a.trips),
      unionCouncils: [...byUc.values()].sort((a, b) => b.trips - a.trips),
    });
  } catch (err) {
    logError("AMBULANCE TRIP CONTROLLER - GET STATS: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error building ambulance report", error: err.message });
  }
};

module.exports = {
  issueTrip,
  closeTrip,
  cancelTrip,
  getTrips,
  getTripById,
  getStats,
};
