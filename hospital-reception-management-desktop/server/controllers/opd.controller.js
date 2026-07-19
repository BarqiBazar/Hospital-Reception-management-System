const { dbOpds } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// An OPD/department in a government district hospital (General OPD, Emergency OPD, Laboratory, ...).
// It is admin/MS-managed configuration; receptionists are later scoped to a department (Phase 9).
const OPD_KINDS = ["general", "emergency", "laboratory", "other"];

const normalizeKind = (kind) => (OPD_KINDS.includes(kind) ? kind : "general");
const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const createOpd = async (req, res) => {
  try {
    const { name, kind, status } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ message: "OPD name is required" });
    }

    const newOpd = {
      _id: uuid(),
      name: name.trim(),
      kind: normalizeKind(kind),
      status: normalizeStatus(status),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newOpd.admin = req.user.adminId;
    }

    await dbOpds.put(newOpd);

    res.status(201).json({
      message: "OPD created successfully",
      opd: newOpd,
    });
  } catch (err) {
    logError("OPD CONTROLLER - CREATE OPD: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error creating OPD", error: err.message });
  }
};

const getOpds = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "name";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = req.query.filter?.toLowerCase() || "";

    const result = await dbOpds.query("opds/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let opds = result.rows.map((row) => row.doc);

    if (filter) {
      opds = opds.filter((opd) => opd.name.toLowerCase().includes(filter));
    }

    opds = opds.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    const paginatedOpds = opds.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      opds: paginatedOpds,
      totalOpds: opds.length,
    });
  } catch (err) {
    logError("OPD CONTROLLER - GET OPDS: ", err.message);
    console.error("Error fetching OPDs:", err);
    res.status(500).json({ message: "Error fetching OPDs", error: err.message });
  }
};

const getOpdById = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const opdId = req.params.id;

    const result = await dbOpds.query("opds/byUserIdAndId", {
      key: [key, opdId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "OPD not found" });
    }

    res.status(200).json({ opd: result.rows[0].doc });
  } catch (err) {
    logError("OPD CONTROLLER - GET OPD BY ID: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error fetching OPD", error: err.message });
  }
};

const editOpd = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const opdId = req.params.id;

    const result = await dbOpds.query("opds/byUserIdAndId", {
      key: [key, opdId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "OPD not found" });
    }

    const opd = result.rows[0].doc;
    const { name, kind, status } = req.body;

    const updatedOpd = {
      ...opd,
      name: name?.trim() || opd.name,
      kind: kind ? normalizeKind(kind) : opd.kind || "general",
      status: status ? normalizeStatus(status) : opd.status || "active",
      _rev: opd._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbOpds.put(updatedOpd);

    res.status(200).json({
      message: "OPD updated successfully",
      opd: updatedOpd,
    });
  } catch (err) {
    logError("OPD CONTROLLER - EDIT OPD: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error editing OPD", error: err.message });
  }
};

const deleteOpd = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const opdId = req.params.id;

    const result = await dbOpds.query("opds/byUserIdAndId", {
      key: [key, opdId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "OPD not found" });
    }

    await dbOpds.remove(result.rows[0].doc);

    res.status(200).json({ message: "OPD deleted successfully." });
  } catch (err) {
    logError("OPD CONTROLLER - DELETE OPD: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error deleting OPD", error: err.message });
  }
};

module.exports = {
  createOpd,
  getOpds,
  getOpdById,
  editOpd,
  deleteOpd,
};
