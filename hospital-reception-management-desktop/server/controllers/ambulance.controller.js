const { dbAmbulance } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// Multi-tenant scoping, per Rules.md: every query keys off the hospital-owning admin's id, whether
// the signed-in account is that admin or one of their staff.
const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);

const VEHICLE_STATUS = ["available", "maintenance", "inactive"];
const DRIVER_STATUS = ["active", "inactive"];

const normalizeVehicleStatus = (status) => (VEHICLE_STATUS.includes(status) ? status : "available");
const normalizeDriverStatus = (status) => (DRIVER_STATUS.includes(status) ? status : "active");

/** Every vehicle/driver of one admin, as plain docs (unordered — callers sort/paginate). */
const listByType = async (key, type) => {
  const result = await dbAmbulance.query("ambulance/byAdminAndType", {
    key: [key, type],
    include_docs: true,
  });
  return result.rows.map((row) => row.doc);
};

/** A single vehicle/driver/trip, or null if it does not exist or belongs to another admin. */
const findOwnedDoc = async (key, type, id) => {
  if (!id) return null;
  const result = await dbAmbulance.query("ambulance/byAdminTypeAndId", {
    key: [key, type, id],
    include_docs: true,
  });
  return result.rows.length ? result.rows[0].doc : null;
};

const paginateSortFilter = (docs, { page, rows, sortField, sortOrder, filter, filterFields }) => {
  let list = docs;
  if (filter) {
    const needle = filter.toLowerCase();
    list = list.filter((d) => filterFields.some((f) => `${d[f] || ""}`.toLowerCase().includes(needle)));
  }
  list = [...list].sort((a, b) => {
    const aValue = `${a[sortField] ?? ""}`.toLowerCase();
    const bValue = `${b[sortField] ?? ""}`.toLowerCase();
    if (aValue < bValue) return -1 * sortOrder;
    if (aValue > bValue) return 1 * sortOrder;
    return 0;
  });
  const total = list.length;
  const paged = list.slice(page * rows, (page + 1) * rows);
  return { paged, total };
};

const readListParams = (req, defaults) => ({
  page: parseInt(req.query.page) || 0,
  rows: parseInt(req.query.rows) || 10,
  sortField: req.query.sortField || defaults.sortField,
  sortOrder: req.query.sortOrder === "1" ? 1 : -1,
  filter: req.query.filter?.toLowerCase() || "",
});

// ---------------------------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------------------------

const createVehicle = async (req, res) => {
  try {
    const key = scopeKey(req);
    const { vehicleNumber, model, capacity, status, currentOdometer, notes } = req.body;

    if (!vehicleNumber?.trim()) {
      return res.status(400).json({ message: "Vehicle (registration) number is required" });
    }

    const existing = await listByType(key, "vehicle");
    const clash = existing.some(
      (v) => v.vehicleNumber.trim().toLowerCase() === vehicleNumber.trim().toLowerCase()
    );
    if (clash) {
      return res.status(409).json({ message: `An ambulance with number ${vehicleNumber.trim()} already exists` });
    }

    const newVehicle = {
      _id: uuid(),
      type: "vehicle",
      vehicleNumber: vehicleNumber.trim(),
      model: model?.trim() || "",
      capacity: Number(capacity) || 0,
      status: normalizeVehicleStatus(status),
      currentOdometer: Number(currentOdometer) >= 0 ? Number(currentOdometer) : 0,
      currentTripId: null,
      notes: notes?.trim() || "",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") newVehicle.admin = req.user.adminId;

    await dbAmbulance.put(newVehicle);
    res.status(201).json({ message: "Ambulance added successfully", vehicle: newVehicle });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - CREATE VEHICLE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error adding ambulance", error: err.message });
  }
};

const getVehicles = async (req, res) => {
  try {
    const key = scopeKey(req);
    let vehicles = await listByType(key, "vehicle");

    if (req.query.availableOnly === "true") {
      vehicles = vehicles.filter((v) => v.status === "available" && !v.currentTripId);
    }

    const { page, rows, sortField, sortOrder, filter } = readListParams(req, { sortField: "vehicleNumber" });
    const { paged, total } = paginateSortFilter(vehicles, {
      page, rows, sortField, sortOrder, filter, filterFields: ["vehicleNumber", "model"],
    });

    res.status(200).json({ vehicles: paged, totalVehicles: total });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - GET VEHICLES: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching ambulances", error: err.message });
  }
};

const getVehicleById = async (req, res) => {
  try {
    const key = scopeKey(req);
    const vehicle = await findOwnedDoc(key, "vehicle", req.params.id);
    if (!vehicle) return res.status(404).json({ message: "Ambulance not found" });
    res.status(200).json({ vehicle });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - GET VEHICLE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching ambulance", error: err.message });
  }
};

const editVehicle = async (req, res) => {
  try {
    const key = scopeKey(req);
    const vehicle = await findOwnedDoc(key, "vehicle", req.params.id);
    if (!vehicle) return res.status(404).json({ message: "Ambulance not found" });

    const { vehicleNumber, model, capacity, status, currentOdometer, notes } = req.body;

    if (vehicleNumber !== undefined && !vehicleNumber.trim()) {
      return res.status(400).json({ message: "Vehicle (registration) number is required" });
    }
    if (vehicleNumber !== undefined) {
      const existing = await listByType(key, "vehicle");
      const clash = existing.some(
        (v) => v._id !== vehicle._id && v.vehicleNumber.trim().toLowerCase() === vehicleNumber.trim().toLowerCase()
      );
      if (clash) {
        return res.status(409).json({ message: `An ambulance with number ${vehicleNumber.trim()} already exists` });
      }
    }
    // A vehicle currently out on a trip cannot be put into maintenance/inactive out from under the
    // driver — it must be closed (returned) first.
    if (status !== undefined && status !== "available" && vehicle.currentTripId) {
      return res.status(400).json({ message: "This ambulance is out on a trip — close the trip before changing its status" });
    }

    const updatedVehicle = {
      ...vehicle,
      vehicleNumber: vehicleNumber !== undefined ? vehicleNumber.trim() : vehicle.vehicleNumber,
      model: model !== undefined ? model.trim() : vehicle.model,
      capacity: capacity !== undefined ? Number(capacity) || 0 : vehicle.capacity,
      status: status !== undefined ? normalizeVehicleStatus(status) : vehicle.status,
      currentOdometer: currentOdometer !== undefined ? Number(currentOdometer) || 0 : vehicle.currentOdometer,
      notes: notes !== undefined ? notes.trim() : vehicle.notes,
      updatedAt: new Date().toISOString(),
    };

    await dbAmbulance.put(updatedVehicle);
    res.status(200).json({ message: "Ambulance updated successfully", vehicle: updatedVehicle });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - EDIT VEHICLE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error updating ambulance", error: err.message });
  }
};

const deleteVehicle = async (req, res) => {
  try {
    const key = scopeKey(req);
    const vehicle = await findOwnedDoc(key, "vehicle", req.params.id);
    if (!vehicle) return res.status(404).json({ message: "Ambulance not found" });
    if (vehicle.currentTripId) {
      return res.status(400).json({ message: "This ambulance is out on a trip and cannot be deleted" });
    }
    await dbAmbulance.remove(vehicle);
    res.status(200).json({ message: "Ambulance deleted successfully." });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - DELETE VEHICLE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error deleting ambulance", error: err.message });
  }
};

// ---------------------------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------------------------

const createDriver = async (req, res) => {
  try {
    const { name, phone, cnic, licenseNumber, status, notes } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ message: "Driver name is required" });
    }

    const newDriver = {
      _id: uuid(),
      type: "driver",
      name: name.trim(),
      phone: phone?.trim() || "",
      cnic: cnic?.trim() || "",
      licenseNumber: licenseNumber?.trim() || "",
      status: normalizeDriverStatus(status),
      currentTripId: null,
      notes: notes?.trim() || "",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") newDriver.admin = req.user.adminId;

    await dbAmbulance.put(newDriver);
    res.status(201).json({ message: "Driver added successfully", driver: newDriver });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - CREATE DRIVER: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error adding driver", error: err.message });
  }
};

const getDrivers = async (req, res) => {
  try {
    const key = scopeKey(req);
    let drivers = await listByType(key, "driver");

    if (req.query.availableOnly === "true") {
      drivers = drivers.filter((d) => d.status === "active" && !d.currentTripId);
    }

    const { page, rows, sortField, sortOrder, filter } = readListParams(req, { sortField: "name" });
    const { paged, total } = paginateSortFilter(drivers, {
      page, rows, sortField, sortOrder, filter, filterFields: ["name", "phone", "licenseNumber"],
    });

    res.status(200).json({ drivers: paged, totalDrivers: total });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - GET DRIVERS: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching drivers", error: err.message });
  }
};

const getDriverById = async (req, res) => {
  try {
    const key = scopeKey(req);
    const driver = await findOwnedDoc(key, "driver", req.params.id);
    if (!driver) return res.status(404).json({ message: "Driver not found" });
    res.status(200).json({ driver });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - GET DRIVER: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching driver", error: err.message });
  }
};

const editDriver = async (req, res) => {
  try {
    const key = scopeKey(req);
    const driver = await findOwnedDoc(key, "driver", req.params.id);
    if (!driver) return res.status(404).json({ message: "Driver not found" });

    const { name, phone, cnic, licenseNumber, status, notes } = req.body;
    if (name !== undefined && !name.trim()) {
      return res.status(400).json({ message: "Driver name is required" });
    }
    if (status !== undefined && status !== "active" && driver.currentTripId) {
      return res.status(400).json({ message: "This driver is out on a trip — close the trip before changing their status" });
    }

    const updatedDriver = {
      ...driver,
      name: name !== undefined ? name.trim() : driver.name,
      phone: phone !== undefined ? phone.trim() : driver.phone,
      cnic: cnic !== undefined ? cnic.trim() : driver.cnic,
      licenseNumber: licenseNumber !== undefined ? licenseNumber.trim() : driver.licenseNumber,
      status: status !== undefined ? normalizeDriverStatus(status) : driver.status,
      notes: notes !== undefined ? notes.trim() : driver.notes,
      updatedAt: new Date().toISOString(),
    };

    await dbAmbulance.put(updatedDriver);
    res.status(200).json({ message: "Driver updated successfully", driver: updatedDriver });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - EDIT DRIVER: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error updating driver", error: err.message });
  }
};

const deleteDriver = async (req, res) => {
  try {
    const key = scopeKey(req);
    const driver = await findOwnedDoc(key, "driver", req.params.id);
    if (!driver) return res.status(404).json({ message: "Driver not found" });
    if (driver.currentTripId) {
      return res.status(400).json({ message: "This driver is out on a trip and cannot be deleted" });
    }
    await dbAmbulance.remove(driver);
    res.status(200).json({ message: "Driver deleted successfully." });
  } catch (err) {
    logError("AMBULANCE CONTROLLER - DELETE DRIVER: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error deleting driver", error: err.message });
  }
};

module.exports = {
  scopeKey,
  listByType,
  findOwnedDoc,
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
};
