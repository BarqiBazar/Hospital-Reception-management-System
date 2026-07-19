const { dbProcedures } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// A procedure / surgery in the admin-managed catalog (Dressing 500, Appendectomy 20000, ...).
// Reception picks one (or types a custom one) on a procedure visit; the fee is the procedure price.
const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const createProcedure = async (req, res) => {
  try {
    const { name, price, category, status } = req.body;
    if (!name?.trim()) return res.status(400).json({ message: "Procedure name is required" });

    const newProc = {
      _id: uuid(),
      name: name.trim(),
      price: Number(price) || 0,
      category: (category || "").toString().trim(), // e.g. "Surgery" | "Minor procedure" | "Dressing"
      status: normalizeStatus(status),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };
    if (req.user.role !== "admin") newProc.admin = req.user.adminId;

    await dbProcedures.put(newProc);
    res.status(201).json({ message: "Procedure created successfully", procedure: newProc });
  } catch (err) {
    logError("PROCEDURE CONTROLLER - CREATE: ", err.message);
    res.status(500).json({ message: "Error creating procedure", error: err.message });
  }
};

const getProcedures = async (req, res) => {
  try {
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;
    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "name";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = req.query.filter?.toLowerCase() || "";

    const result = await dbProcedures.query("procedures/byAdminOrStaff", { key, include_docs: true });
    let procs = result.rows.map((r) => r.doc);
    if (filter) procs = procs.filter((p) => (p.name || "").toLowerCase().includes(filter) || (p.category || "").toLowerCase().includes(filter));
    procs = procs.sort((a, b) => {
      const av = (a[sortField] ?? "").toString().toLowerCase();
      const bv = (b[sortField] ?? "").toString().toLowerCase();
      if (av < bv) return -1 * sortOrder;
      if (av > bv) return 1 * sortOrder;
      return 0;
    });

    res.status(200).json({ procedures: procs.slice(page * rows, (page + 1) * rows), totalProcedures: procs.length });
  } catch (err) {
    logError("PROCEDURE CONTROLLER - GET ALL: ", err.message);
    res.status(500).json({ message: "Error fetching procedures", error: err.message });
  }
};

const getProcedureById = async (req, res) => {
  try {
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;
    const result = await dbProcedures.query("procedures/byUserIdAndId", { key: [key, req.params.id], include_docs: true });
    if (result.rows.length === 0) return res.status(404).json({ message: "Procedure not found" });
    res.status(200).json({ procedure: result.rows[0].doc });
  } catch (err) {
    logError("PROCEDURE CONTROLLER - GET BY ID: ", err.message);
    res.status(500).json({ message: "Error fetching procedure", error: err.message });
  }
};

const editProcedure = async (req, res) => {
  try {
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;
    const result = await dbProcedures.query("procedures/byUserIdAndId", { key: [key, req.params.id], include_docs: true });
    if (result.rows.length === 0) return res.status(404).json({ message: "Procedure not found" });

    const proc = result.rows[0].doc;
    const { name, price, category, status } = req.body;
    const updated = {
      ...proc,
      name: name?.trim() || proc.name,
      price: price !== undefined ? Number(price) || 0 : proc.price ?? 0,
      category: category !== undefined ? (category || "").toString().trim() : (proc.category || ""),
      status: status ? normalizeStatus(status) : proc.status || "active",
      _rev: proc._rev,
      updatedAt: new Date().toISOString(),
    };
    await dbProcedures.put(updated);
    res.status(200).json({ message: "Procedure updated successfully", procedure: updated });
  } catch (err) {
    logError("PROCEDURE CONTROLLER - EDIT: ", err.message);
    res.status(500).json({ message: "Error editing procedure", error: err.message });
  }
};

const deleteProcedure = async (req, res) => {
  try {
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;
    const result = await dbProcedures.query("procedures/byUserIdAndId", { key: [key, req.params.id], include_docs: true });
    if (result.rows.length === 0) return res.status(404).json({ message: "Procedure not found" });
    await dbProcedures.remove(result.rows[0].doc);
    res.status(200).json({ message: "Procedure deleted successfully." });
  } catch (err) {
    logError("PROCEDURE CONTROLLER - DELETE: ", err.message);
    res.status(500).json({ message: "Error deleting procedure", error: err.message });
  }
};

module.exports = { createProcedure, getProcedures, getProcedureById, editProcedure, deleteProcedure };
