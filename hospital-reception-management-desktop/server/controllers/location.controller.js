const { dbLocations } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// Location hierarchy reference data (government-hospital model, Phase 4).
// A location is one node in a 4-level tree: district -> tehsil -> uc -> village.
// Each node stores its parent's _id (parentId), "" for a top-level district.
const LOCATION_TYPES = ["district", "tehsil", "uc", "village"];
// Parent level for each type (null = top level, no parent required).
const PARENT_OF = { district: null, tehsil: "district", uc: "tehsil", village: "uc" };

const normalizeType = (type) => (LOCATION_TYPES.includes(type) ? type : "district");
const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const ownerKey = (req) =>
  req.user.role !== "admin" ? req.user.adminId : req.user._id;

const createLocation = async (req, res) => {
  try {
    const { name, type, parentId, status } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ message: "Location name is required" });
    }

    const normalizedType = normalizeType(type);
    // Every non-district node must reference a parent.
    if (PARENT_OF[normalizedType] && !parentId) {
      return res.status(400).json({
        message: `A ${normalizedType} requires a parent ${PARENT_OF[normalizedType]}`,
      });
    }

    const newLocation = {
      _id: uuid(),
      name: name.trim(),
      type: normalizedType,
      parentId: PARENT_OF[normalizedType] ? parentId : "",
      status: normalizeStatus(status),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newLocation.admin = req.user.adminId;
    }

    await dbLocations.put(newLocation);

    res.status(201).json({
      message: "Location created successfully",
      location: newLocation,
    });
  } catch (err) {
    logError("LOCATION CONTROLLER - CREATE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error creating location", error: err.message });
  }
};

// Level lookup — small result set, no pagination.
//   parentId provided (incl. "")  -> children of that exact parent (patient cascade).
//   parentId absent               -> every active node of that type (admin parent-picker).
const getLocationChildren = async (req, res) => {
  const key = ownerKey(req);
  const type = normalizeType(req.query.type);
  const hasParent = req.query.parentId !== undefined;

  let locations;
  if (hasParent) {
    const result = await dbLocations.query("locations/byAdminTypeParent", {
      key: [key, type, req.query.parentId || ""],
      include_docs: true,
    });
    locations = result.rows.map((row) => row.doc);
  } else {
    const result = await dbLocations.query("locations/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });
    locations = result.rows.map((row) => row.doc).filter((d) => d.type === type);
  }

  locations = locations
    .filter((doc) => doc.status !== "inactive")
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));

  return res.status(200).json({ locations });
};

const getLocations = async (req, res) => {
  try {
    // Cascade mode: ?type=tehsil&parentId=<districtId> returns that level's children.
    if (req.query.type) {
      return await getLocationChildren(req, res);
    }

    const key = ownerKey(req);
    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "name";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = req.query.filter?.toLowerCase() || "";

    const result = await dbLocations.query("locations/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let locations = result.rows.map((row) => row.doc);

    if (filter) {
      locations = locations.filter((l) => l.name.toLowerCase().includes(filter));
    }

    locations = locations.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    const paginatedLocations = locations.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      locations: paginatedLocations,
      totalLocations: locations.length,
    });
  } catch (err) {
    logError("LOCATION CONTROLLER - GET ALL: ", err.message);
    console.error("Error fetching locations:", err);
    res.status(500).json({ message: "Error fetching locations", error: err.message });
  }
};

const getLocationById = async (req, res) => {
  try {
    const key = ownerKey(req);
    const result = await dbLocations.query("locations/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Location not found" });
    }

    res.status(200).json({ location: result.rows[0].doc });
  } catch (err) {
    logError("LOCATION CONTROLLER - GET BY ID: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching location", error: err.message });
  }
};

const editLocation = async (req, res) => {
  try {
    const key = ownerKey(req);
    const result = await dbLocations.query("locations/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Location not found" });
    }

    const location = result.rows[0].doc;
    const { name, type, parentId, status } = req.body;
    const nextType = type ? normalizeType(type) : location.type || "district";

    const updatedLocation = {
      ...location,
      name: name?.trim() || location.name,
      type: nextType,
      parentId:
        PARENT_OF[nextType]
          ? parentId !== undefined
            ? parentId
            : location.parentId || ""
          : "",
      status: status ? normalizeStatus(status) : location.status || "active",
      _rev: location._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbLocations.put(updatedLocation);

    res.status(200).json({
      message: "Location updated successfully",
      location: updatedLocation,
    });
  } catch (err) {
    logError("LOCATION CONTROLLER - EDIT: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error editing location", error: err.message });
  }
};

const deleteLocation = async (req, res) => {
  try {
    const key = ownerKey(req);
    const result = await dbLocations.query("locations/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Location not found" });
    }

    // Block deleting a node that still has children (keeps the tree consistent).
    const all = await dbLocations.query("locations/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });
    const childCount = all.rows.filter(
      (r) => r.doc.parentId === req.params.id
    ).length;
    if (childCount > 0) {
      return res.status(400).json({
        message: `Cannot delete: this location has ${childCount} child location(s). Remove them first.`,
      });
    }

    await dbLocations.remove(result.rows[0].doc);

    res.status(200).json({ message: "Location deleted successfully." });
  } catch (err) {
    logError("LOCATION CONTROLLER - DELETE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error deleting location", error: err.message });
  }
};

// Idempotent starter seed for the reference deployment (DHQ Bagh). Uses only the
// district/tehsil the owner's notes confirm; admin adds Union Councils and Villages.
const seedLocations = async (req, res) => {
  try {
    const key = ownerKey(req);

    const findChild = async (type, parentId, name) => {
      const r = await dbLocations.query("locations/byAdminTypeParent", {
        key: [key, type, parentId || ""],
        include_docs: true,
      });
      return r.rows
        .map((row) => row.doc)
        .find((d) => (d.name || "").toLowerCase() === name.toLowerCase());
    };

    const upsert = async (type, parentId, name) => {
      const existing = await findChild(type, parentId, name);
      if (existing) return { doc: existing, created: false };
      const doc = {
        _id: uuid(),
        name,
        type,
        parentId: parentId || "",
        status: "active",
        createdBy: req.user._id,
        createdAt: new Date().toISOString(),
      };
      if (req.user.role !== "admin") doc.admin = req.user.adminId;
      await dbLocations.put(doc);
      return { doc, created: true };
    };

    let created = 0;
    const district = await upsert("district", "", "Bagh");
    if (district.created) created++;
    const tehsil = await upsert("tehsil", district.doc._id, "Bagh");
    if (tehsil.created) created++;

    res.status(200).json({
      message:
        created > 0
          ? `Seeded ${created} starter location(s) (District Bagh -> Tehsil Bagh). Add Union Councils and Villages as needed.`
          : "Starter locations already exist — nothing to seed.",
      created,
    });
  } catch (err) {
    logError("LOCATION CONTROLLER - SEED: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error seeding locations", error: err.message });
  }
};

module.exports = {
  createLocation,
  getLocations,
  getLocationById,
  editLocation,
  deleteLocation,
  seedLocations,
};
