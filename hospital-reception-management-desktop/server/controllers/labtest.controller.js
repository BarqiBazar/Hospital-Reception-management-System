const { dbLabTests } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// A laboratory test in the admin-managed test catalog (CBC 400, LFT 800, ...).
// Reception selects one or more tests on a lab visit; the system totals their prices (Phase 7).
const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const createLabTest = async (req, res) => {
  try {
    const { name, price, status } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ message: "Test name is required" });
    }

    const newTest = {
      _id: uuid(),
      name: name.trim(),
      price: Number(price) || 0,
      status: normalizeStatus(status),
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newTest.admin = req.user.adminId;
    }

    await dbLabTests.put(newTest);

    res.status(201).json({
      message: "Lab test created successfully",
      labTest: newTest,
    });
  } catch (err) {
    logError("LAB TEST CONTROLLER - CREATE: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error creating lab test", error: err.message });
  }
};

const getLabTests = async (req, res) => {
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

    const result = await dbLabTests.query("labtests/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let tests = result.rows.map((row) => row.doc);

    if (filter) {
      tests = tests.filter((t) => t.name.toLowerCase().includes(filter));
    }

    tests = tests.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    const paginatedTests = tests.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      labTests: paginatedTests,
      totalLabTests: tests.length,
    });
  } catch (err) {
    logError("LAB TEST CONTROLLER - GET ALL: ", err.message);
    console.error("Error fetching lab tests:", err);
    res
      .status(500)
      .json({ message: "Error fetching lab tests", error: err.message });
  }
};

const getLabTestById = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const testId = req.params.id;

    const result = await dbLabTests.query("labtests/byUserIdAndId", {
      key: [key, testId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Lab test not found" });
    }

    res.status(200).json({ labTest: result.rows[0].doc });
  } catch (err) {
    logError("LAB TEST CONTROLLER - GET BY ID: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error fetching lab test", error: err.message });
  }
};

const editLabTest = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const testId = req.params.id;

    const result = await dbLabTests.query("labtests/byUserIdAndId", {
      key: [key, testId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Lab test not found" });
    }

    const test = result.rows[0].doc;
    const { name, price, status } = req.body;

    const updatedTest = {
      ...test,
      name: name?.trim() || test.name,
      price: price !== undefined ? Number(price) || 0 : test.price ?? 0,
      status: status ? normalizeStatus(status) : test.status || "active",
      _rev: test._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbLabTests.put(updatedTest);

    res.status(200).json({
      message: "Lab test updated successfully",
      labTest: updatedTest,
    });
  } catch (err) {
    logError("LAB TEST CONTROLLER - EDIT: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error editing lab test", error: err.message });
  }
};

const deleteLabTest = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const testId = req.params.id;

    const result = await dbLabTests.query("labtests/byUserIdAndId", {
      key: [key, testId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Lab test not found" });
    }

    await dbLabTests.remove(result.rows[0].doc);

    res.status(200).json({ message: "Lab test deleted successfully." });
  } catch (err) {
    logError("LAB TEST CONTROLLER - DELETE: ", err.message);
    console.error(err.message);
    res.status(500).json({ message: "Error deleting lab test", error: err.message });
  }
};

module.exports = {
  createLabTest,
  getLabTests,
  getLabTestById,
  editLabTest,
  deleteLabTest,
};
