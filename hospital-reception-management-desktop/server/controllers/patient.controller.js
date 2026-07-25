const { v4: uuidv4 } = require("uuid");
const { dbPatients, dbAppointments } = require("../db/config");
const { generatePatientId } = require("../utils/helpers");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");

const createPatient = async (req, res) => {
  const patientUUID = uuidv4();
  let key = req.user._id;

  if (req.user.role !== "admin") {
    key = req.user.adminId;
  }

  try {
    // Phone is optional and NOT unique — several patients (e.g. a family) may share one number. The
    // reception UI shows a "same phone?" prompt so the receptionist can pick an existing patient or
    // deliberately register a new one on the same number.
    const phone = (req.body.patientPhone || "").trim();

    const patientId = await generatePatientId();

    const rawAge = req.body.age;
    const patient = {
      _id: patientUUID,
      patient_id: patientId,
      name: req.body.patientName,
      // Government-hospital registration fields (Phase 4).
      cnic: req.body.cnic || "",
      fatherHusbandName: req.body.fatherHusbandName || "",
      gender: req.body.gender || "",
      age: rawAge !== undefined && rawAge !== null && rawAge !== "" ? Number(rawAge) || 0 : null,
      dob: req.body.dob || "", // optional date of birth (YYYY-MM-DD); age can be derived from it
      phone: phone,
      // Denormalized location snapshot: { district, tehsil, unionCouncil, village } names.
      location: req.body.location || null,
      // Paper-slip model: patient category (Civil / Health Card / …) + card number for card types.
      patientType: req.body.patientType || "",
      cardNumber: req.body.cardNumber || "",
      // Card types (Service / Health Card) also capture the card holder + the patient's relation to them.
      cardHolderName: req.body.cardHolderName || "",
      cardHolderRelation: req.body.cardHolderRelation || "",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      patient.admin = req.user.adminId;
    }

    await dbPatients.put(patient);
    eventBus.broadcast("patients");

    res.status(201).json({
      message: "Patient created successfully",
      patient,
    });
  } catch (err) {
    console.error("Error creating patient:", err.message);
    logError("PATIENT CONTROLLER - CREATE PATIENT: ", err.message);
    res.status(400).json({
      message: "An error occurred while creating the patient.",
    });
  }
};

const getAllPatients = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const page = parseInt(req.query.page) || 0; // Current page
    const rows = parseInt(req.query.rows) || 10; // Rows per page
    const sortField = req.query.sortField || "patient_id"; // Default sort field
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1; // 1 for ascending, -1 for descending
    const filter = req.query.filter?.toLowerCase() || ""; // Global filter value

    // FAST PATH: default list (sorted by patient_id, no search) → page DB-side via the [adminId,
    // patient_id] index. Only the requested page of docs is materialised; total comes from doc_count.
    // Never loads the whole patient table into memory (the old byAdminOrStaff + slice pattern).
    if (!filter && sortField === "patient_id") {
      const descending = sortOrder === -1; // default: newest (highest P-number) first
      const info = await dbPatients.info();
      const patientsCount = Math.max(0, (info.doc_count || 0) - 1); // minus the single design doc
      const pageResp = await dbPatients.query("patients/byPatientRef", {
        include_docs: true,
        reduce: false,
        startkey: descending ? [key, {}] : [key],
        endkey: descending ? [key] : [key, {}],
        descending,
        skip: page * rows,
        limit: rows,
      });
      const patients = pageResp.rows.map((r) => r.doc).filter(Boolean);
      return res.status(200).json({ patients, patientsCount });
    }

    // FILTERED / other-sort PATH: falls back to an in-memory pass (kept for search + non-default sorts).
    const response = await dbPatients.query("patients/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    let patients = response.rows
      .map((row) => row.doc)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Apply global filter
    if (filter) {
      patients = patients.filter(
        (patient) =>
          patient?.name.toLowerCase().includes(filter) ||
          patient?.patient_id.toLowerCase().includes(filter) ||
          patient?.phone.toString().includes(filter)
      );
    }

    patients = patients.sort((a, b) => {
      // For patient_id fields, use numeric sorting
      if (sortField === "patient_id") {
        // Extract the numeric part after the "p-" prefix
        const getNumericPart = (id) => {
          const match = id.match(/p-(\d+)/i);
          return match ? parseInt(match[1], 10) : 0;
        };

        const aNum = getNumericPart(a[sortField] || "");
        const bNum = getNumericPart(b[sortField] || "");

        return (aNum - bNum) * sortOrder;
      }
      // For other fields, keep the existing string comparison
      else {
        const aValue = a[sortField]?.toString().toLowerCase() || "";
        const bValue = b[sortField]?.toString().toLowerCase() || "";

        if (aValue < bValue) return -1 * sortOrder;
        if (aValue > bValue) return 1 * sortOrder;
        return 0;
      }
    });

    const paginatedPatients = patients.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      patients: paginatedPatients,
      patientsCount: patients.length,
    });

  } catch (err) {
    console.error("Error fetching patients:", err.message);
    if ((err.reason && err.reason === "missing") || err.reason === "deleted") {
      return res.status(404).json({ message: "Not found" });
    }
    res
      .status(500)
      .json({ message: "An error occurred while fetching the patients." });
  }
};

const getPatientById = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role != "admin") {
      key = req.user.adminId;
    }

    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });
    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;
    res.status(200).json(patient);
  } catch (err) {
    logError("PATIENT CONTROLLER - GET BY ID: ", err);
  }
};

// GET /patients/by-ref/:ref — instant exact lookup by the printed patient ID (e.g. P-000123) through the
// [owner, patient_id] index. Used when a ticket's QR/barcode is scanned, so a busy desk resolves the
// patient in ONE indexed hit instead of a full text search over every patient.
const getPatientByRef = async (req, res) => {
  try {
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const ref = `${req.params.ref || ""}`.trim();
    if (!ref) return res.status(400).json({ message: "A patient ID is required" });
    const result = await dbPatients.query("patients/byPatientRef", {
      key: [key, ref], include_docs: true, limit: 1,
    });
    if (!result.rows.length) return res.status(404).json({ message: "Patient not found" });
    res.status(200).json(result.rows[0].doc);
  } catch (err) {
    logError("PATIENT CONTROLLER - GET BY REF: ", err);
    res.status(500).json({ message: "Error looking up patient", error: err.message });
  }
};
const updatePatient = async (req, res) => {
  try {
    const { id, patientName, patientPhone, fatherHusbandName, gender, age, dob, location, patientType, cardNumber, cardHolderName, cardHolderRelation, cnic } =
      req.body;

    if (!id) {
      return res.status(400).json({ message: "Patient ID is required" });
    }

    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // Check if the patient exists
    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true,
    });

    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;

    // Check if the phone number already exists for another patient
    if (patientPhone && patientPhone !== patient.phone) {
      const existingPatient = await dbPatients.query(
        "patients/byUserIdAndPhoneNumber",
        {
          key: [key, patientPhone],
        }
      );
      if (existingPatient.rows.length > 0) {
        return res
          .status(400)
          .json({ message: "Phone Number already assigned to another patient." });
      }
    }

    // Update patient details
    const updatedPatient = {
      ...patient,
      name: patientName || patient.name,
      cnic: cnic !== undefined ? cnic : patient.cnic || "",
      phone: patientPhone || patient.phone,
      fatherHusbandName:
        fatherHusbandName !== undefined ? fatherHusbandName : patient.fatherHusbandName || "",
      gender: gender !== undefined ? gender : patient.gender || "",
      age:
        age !== undefined
          ? age !== null && age !== ""
            ? Number(age) || 0
            : null
          : patient.age ?? null,
      location: location !== undefined ? location : patient.location || null,
      dob: dob !== undefined ? dob : patient.dob || "",
      patientType: patientType !== undefined ? patientType : patient.patientType || "",
      cardNumber: cardNumber !== undefined ? cardNumber : patient.cardNumber || "",
      cardHolderName: cardHolderName !== undefined ? cardHolderName : patient.cardHolderName || "",
      cardHolderRelation: cardHolderRelation !== undefined ? cardHolderRelation : patient.cardHolderRelation || "",
      updatedAt: new Date().toISOString(),
    };

    // Save the updated patient document
    await dbPatients.put(updatedPatient);

    // --------- NEW: Update all appointments referencing this patient ---------
    const appointmentsResult = await dbAppointments.query(
      "appointments/byUserIdAndPatientId",
      {
        key: [key, id],
        include_docs: true,
      }
    );

    if (appointmentsResult.rows.length > 0) {
      const updatedAppointments = appointmentsResult.rows.map(row => ({
        ...row.doc,
        patient: { ...updatedPatient }, // Update embedded patient object
        updatedAt: new Date().toISOString(),
      }));

      await dbAppointments.bulkDocs(updatedAppointments);
    }
    // ------------------------------------------------------------------------

    eventBus.broadcast("patients");
    res.status(200).json({
      message: "Patient updated successfully",
      patient: updatedPatient,
      appointmentsUpdated: appointmentsResult.rows.length,
    });
  } catch (err) {
    console.error("Error updating patient:", err.message);
    logError("PATIENT CONTROLLER - UPDATE PATIENT: ", err.message);
    res.status(500).json({
      message: "An error occurred while updating the patient.",
    });
  }
};

const deletePatient = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ message: "Patient ID is required" });
    }

    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // Check if the patient exists
    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true,
    });

    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;

    // Mark the patient as deleted (soft delete) or delete the document
    await dbPatients.remove(patient._id, patient._rev);
    eventBus.broadcast("patients");

    res.status(200).json({ message: "Patient deleted successfully" });
  } catch (err) {
    console.error("Error deleting patient:", err.message);
    logError("PATIENT CONTROLLER - DELETE PATIENT: ", err.message);
    res.status(500).json({
      message: "An error occurred while deleting the patient.",
    });
  }
};

module.exports = {
  createPatient,
  getAllPatients,
  getPatientById,
  getPatientByRef,
  updatePatient,
  deletePatient,
};
