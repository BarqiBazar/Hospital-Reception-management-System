const { dbAppointments, dbPatients } = require("../db/config");
const { logError } = require("../utils/logger");
const {
  convertTimeToMinutes,
  isTimeOverlapping,
  generateTransactionRef,
  generateTokenNumber,
} = require("../utils/helpers");
const { v4: uuid } = require("uuid");

// Normalize a visit fee snapshot (government-hospital model, Phase 5).
// base = flat OPD/category fee; tests = [{ name, price }] for lab; total = base + sum(tests) - discount.
const normalizeFee = (fee) => {
  const base = Number(fee?.base) || 0;
  const tests = Array.isArray(fee?.tests)
    ? fee.tests.map((t) => ({ name: t?.name || "", price: Number(t?.price) || 0 }))
    : [];
  const testsTotal = tests.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const discount = Number(fee?.discount) || 0;
  const total =
    fee?.total !== undefined && fee?.total !== null
      ? Number(fee.total) || 0
      : Math.max(0, base + testsTotal - discount);
  return { base, tests, discount, total };
};

const createAppointment = async (req, res) => {
  const {
    patientId,
    appointmentDate,
    appointmentTime,
    appointmentReason,
    appointmentGapSetting,
    referedDoctor,
    // Government-hospital visit fields (Phase 5) — all optional/additive.
    category, // { id, name, code, billingType } snapshot
    opd, // { id, name } snapshot
    doctor, // { id, name, specialization } snapshot (falls back to referedDoctor)
    fee, // { base, tests[], discount, total }
    paymentMethod, // cash | bank_transfer | digital_wallet | health_card
    paymentStatus, // paid | unpaid | partial | health_card
  } = req.body;

  const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;

  try {
    // Extract date part from appointmentDate and combine with appointmentTime
    const datePart = new Date(appointmentDate).toISOString().split("T")[0];
    const combinedDateTime = new Date(`${datePart}T${appointmentTime}:00`);

    if (isNaN(combinedDateTime.getTime())) {
      return res.status(400).json({ message: "Invalid date or time format" });
    }

    const startTime = combinedDateTime.getTime();
    const endTime = startTime + parseInt(appointmentGapSetting) * 60 * 1000;

    const formattedDate = combinedDateTime.toISOString().split("T")[0];
    const existingAppointments = await dbAppointments.query(
      "appointments/byDate",
      {
        key: [key, formattedDate],
        include_docs: true,
      }
    );

    for (let row of existingAppointments.rows) {
      const existingAppointment = row.doc;
      const existingStart = new Date(existingAppointment.appointmentDate).getTime();
      const existingDuration = existingAppointment.appointmentGapSetting || existingAppointment.appointmentDuration || 0;
      const existingEnd = existingStart + parseInt(existingDuration) * 60 * 1000;

      if (isTimeOverlapping(startTime, endTime, existingStart, existingEnd)) {
        return res.status(400).json({
          message: `Time conflict: Appointment already booked from ${existingAppointment.appointmentTime} for ${existingDuration} minutes.`,
        });
      }
    }

    // Fetch patient details (to denormalize)
    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, patientId],
      include_docs: true,
    });

    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patientDoc = patientDocResult.rows[0].doc;

    // Server-side collision-free numbering (Phase 5): a receipt number (monotonic, reuses the
    // transaction-ref generator) and a token number (restarts daily, per OPD).
    const nowIso = new Date().toISOString();
    const receiptNumber = await generateTransactionRef();
    const tokenNumber = await generateTokenNumber(key, opd?.id, formattedDate);

    // Snapshot of who registered/collected (mirrors the completedBy pattern used on completion).
    const collectedBy = {
      _id: req.user._id,
      role: req.user.role,
      name: req.user.name || req.user.fullName || req.user.username || "",
      adminId: req.user.role !== "admin" ? req.user.adminId : req.user._id,
      collectedAt: nowIso,
    };

    // Create appointment/visit with denormalized patient object + visit/fee snapshot.
    const newAppointment = {
      _id: uuid(),
      referedDoctor,
      patient_id: patientId,
      patient: { ...patientDoc }, // <--- Denormalized patient object
      appointmentDate: combinedDateTime.toISOString(),
      appointmentTime,
      appointmentGapSetting,
      appointmentStatus: "booked",
      appointmentReason,
      // --- Government-hospital OPD visit fields (Phase 5) ---
      category: category || null,
      opd: opd || null,
      doctor: doctor || referedDoctor || null,
      fee: normalizeFee(fee),
      paymentMethod: paymentMethod || "cash",
      paymentStatus: paymentStatus || "unpaid",
      receiptNumber,
      tokenNumber,
      collectedBy,
      createdBy: req.user._id,
      createdAt: nowIso,
    };

    if (req.user.role !== "admin") {
      newAppointment.admin = req.user.adminId;
    }

    // Update patient doc for appointment reference
    patientDoc.appointments = patientDoc.appointments || [];
    patientDoc.appointments.push({
      _id: newAppointment._id,
    });

    await dbAppointments.put(newAppointment);
    await dbPatients.put(patientDoc);

    res.status(201).json({
      message: "Appointment successfully created",
      appointment: newAppointment,
    });
  } catch (err) {
    console.error("Error creating appointment:", err.message);
    logError("APPOINTMENT CONTROLLER - CREATE APPOINTMENT: ", err.message);
    res.status(500).json({
      message: "Error creating appointment",
      error: err.message,
    });
  }
};

// const getAppointments = async (req, res) => {
//   try {
//     let key = req.user._id;
//     if (req.user.role !== "admin") {
//       key = req.user.adminId;
//     }

//     const page = parseInt(req.query.page) || 0;
//     const rows = parseInt(req.query.rows) || 10;
//     const sortField = req.query.sortField || "name";
//     const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
//     const filter = req.query.filter?.toLowerCase() || "";

//     const result = await dbAppointments.query("appointments/byAdminOrStaff", {
//       key: key,
//       include_docs: true,
//     });

//     let appointments = result.rows.map((row) => row.doc);

//     // --- Now, use denormalized patient from each appointment ---
//     appointments = await Promise.all(
//       appointments.map(async (appointment) => {
//         let medicines = appointment.medicines || [];
//         if (appointment.appointmentStatus === "completed" && medicines.length > 0) {
//           const medicinePromises = medicines.map(async (medicine) => {
//             if (medicine.id) {
//               const productResult = await dbProducts.query("products/byUserIdAndId", {
//                 key: [key, medicine.product_id],
//                 include_docs: true,
//               });
//               if (productResult.rows.length > 0) {
//                 return {
//                   ...medicine,
//                   name: productResult.rows[0].doc.name,
//                 };
//               }
//             }
//             return medicine;
//           });

//           medicines = await Promise.all(medicinePromises);
//         }

//         // Get patient info from the denormalized object (fallbacks to empty if missing)
//         const patient = appointment.patient || {};
//         return {
//           ...appointment,
//           medicines,
//           patient, // full denormalized patient object
//           patient_name: patient.name,
//           patient_phone: patient.phone,
//           patient_ref: patient.patient_id,
//         };
//       })
//     );

//     // Apply global filter
//     if (filter) {
//       const lowerCaseFilter = filter.toLowerCase();
//       appointments = appointments.filter((appointment) =>
//         appointment?.patient_ref?.toString().toLowerCase().includes(lowerCaseFilter) ||
//         appointment?.patient_name?.toString().toLowerCase().includes(lowerCaseFilter) ||
//         appointment?.patient_phone?.toString().toLowerCase().includes(lowerCaseFilter)
//       );
//     }
//     // Sort by appointmentStatus first, then by sortField and sortOrder
//     // Helpers
//     const toMs = (d) => new Date(d).getTime();
//     const toMinutes = (t) => {
//       const [h, m] = String(t || "").split(":").map(Number);
//       return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
//     };

//     const requestedField =
//       req.query.sortField === undefined || req.query.sortField === "null"
//         ? null
//         : req.query.sortField;

//     const requestedOrder =
//       req.query.sortOrder === "1" ? 1 :
//         req.query.sortOrder === "-1" ? -1 :
//           null;

//     const statusPref =
//       req.query.sortStatus === "completedFirst" ? "completedFirst" : "bookedFirst";

//     // --- Sorting logic ---
//     appointments = appointments.sort((a, b) => {
//       const aDate = toMs(a.appointmentDate);
//       const bDate = toMs(b.appointmentDate);
//       const aBooked = a.appointmentStatus === "booked";
//       const bBooked = b.appointmentStatus === "booked";

//       // --- 1) Default or explicit status sort ---
//       if (!requestedField || requestedField === "appointmentStatus") {
//         // Group priority
//         if (aBooked !== bBooked) {
//           return statusPref === "bookedFirst"
//             ? (aBooked ? -1 : 1)
//             : (aBooked ? 1 : -1);
//         }

//         // Within group: booked asc, completed desc
//         if (aBooked && bBooked) return aDate - bDate;
//         return bDate - aDate; // both completed
//       }

//       // --- 2) Other field sorting ---
//       let aVal = a[requestedField];
//       let bVal = b[requestedField];

//       if (requestedField === "appointmentDate") { aVal = aDate; bVal = bDate; }
//       if (requestedField === "appointmentTime") {
//         aVal = toMinutes(a.appointmentTime);
//         bVal = toMinutes(b.appointmentTime);
//       }

//       let cmp;
//       if (typeof aVal === "number" && typeof bVal === "number") {
//         cmp = aVal - bVal;
//       } else {
//         cmp = String(aVal ?? "").localeCompare(String(bVal ?? ""), undefined, { sensitivity: "base" });
//       }

//       if (cmp !== 0) return requestedOrder === -1 ? -cmp : cmp;

//       // Tie-breaker → fall back to grouped rule
//       if (aBooked !== bBooked) {
//         return statusPref === "bookedFirst"
//           ? (aBooked ? -1 : 1)
//           : (aBooked ? 1 : -1);
//       }
//       return aBooked ? (aDate - bDate) : (bDate - aDate);
//     });

//     // Paginate
//     const paginatedAppointments = appointments.slice(page * rows, (page + 1) * rows);

//     res.status(200).json({
//       appointments: paginatedAppointments,
//       appointmentsCount: appointments?.length,
//     });
//   } catch (err) {
//     console.error("Error fetching appointments by admin or staff:", err);
//     logError("APPOINTMENT CONTROLLER - GET APPOINTMENTS: ", err.message);
//     if ((err.reason && err.reason === "missing") || err.reason === "deleted") {
//       logError("Appointment missing or deleted");
//       return res.status(404).json({ message: "Appointment Not found" });
//     }
//     res.status(500).json({ error: "Error fetching appointments." });
//   }
// };

const getAppointments = async (req, res) => {
  try {
    // ----- visibility key (admin sees their org; staff -> adminId) -----
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // ----- query params -----
    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const filter = (req.query.filter || "").toLowerCase();

    // normalize sort field / order
    const rawSortField = req.query.sortField;
    const sortField =
      rawSortField === undefined || rawSortField === null || rawSortField === "null"
        ? null
        : String(rawSortField);

    // sortOrder may come as "1" | "-1" | 1 | -1
    let sortOrder = null;
    if (req.query.sortOrder === "1" || req.query.sortOrder === 1) sortOrder = 1;
    else if (req.query.sortOrder === "-1" || req.query.sortOrder === -1) sortOrder = -1;

    // status pref toggle used when sorting by status (your UI already sends this)
    const statusPref = req.query.sortStatus === "completedFirst" ? "completedFirst" : "bookedFirst";

    // doctor scoping (admin=all by default, staff=self by default)
    const doctorIdRaw = (req.query.doctorId || "").trim(); // "*", "self", "<id>" or ""
    let effectiveDoctorId = null;
    if (doctorIdRaw === "*") {
      effectiveDoctorId = null;
    } else if (doctorIdRaw === "self") {
      effectiveDoctorId = req.user._id;
    } else if (doctorIdRaw) {
      effectiveDoctorId = doctorIdRaw;
    } else if (req.user.role !== "admin") {
      effectiveDoctorId = req.user._id;
    }

    // ----- fetch -----
    const result = await dbAppointments.query("appointments/byAdminOrStaff", {
      key,
      include_docs: true,
    });

    let appointments = result.rows.map((row) => row.doc);

    // ----- enrich patient fields (pharmacy medicine-enrichment removed, Phase 5) -----
    appointments = appointments.map((appointment) => {
      const patient = appointment.patient || {};
      return {
        ...appointment,
        patient,
        patient_name: patient.name,
        patient_phone: patient.phone,
        patient_ref: patient.patient_id,
      };
    });

    // ----- doctor filter (referedDoctor._id) -----
    if (effectiveDoctorId) {
      appointments = appointments.filter((apt) => apt?.referedDoctor?._id === effectiveDoctorId);
    }

    // ----- global filter -----
    if (filter) {
      appointments = appointments.filter((a) => {
        const ref = (a?.patient_ref ?? "").toString().toLowerCase();
        const name = (a?.patient_name ?? "").toString().toLowerCase();
        const phone = (a?.patient_phone ?? "").toString().toLowerCase();
        return ref.includes(filter) || name.includes(filter) || phone.includes(filter);
      });
    }

    // ===== robust sort helpers =====
    const toMs = (d) => new Date(d).getTime();
    const toMinutes = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };

    // group weight based on status preference
    const groupWeight = (apt) => {
      const isBooked = apt?.appointmentStatus === "booked";
      // bookedFirst => booked group is 0, completed is 1
      // completedFirst => completed is 0, booked is 1
      if (statusPref === "completedFirst") return isBooked ? 1 : 0;
      return isBooked ? 0 : 1;
    };

    // ===== sorting logic =====
    appointments.sort((a, b) => {
      const aDate = toMs(a.appointmentDate);
      const bDate = toMs(b.appointmentDate);
      const aTime = toMinutes(a.appointmentTime);
      const bTime = toMinutes(b.appointmentTime);

      // 1) Explicit field sort (date/time/other) — no grouping
      if (sortField && sortOrder) {
        let aVal = a[sortField];
        let bVal = b[sortField];

        if (sortField === "appointmentDate") {
          aVal = aDate;
          bVal = bDate;
        } else if (sortField === "appointmentTime") {
          aVal = aTime;
          bVal = bTime;
        }

        let cmp;
        if (typeof aVal === "number" && typeof bVal === "number") {
          cmp = aVal - bVal;
        } else {
          cmp = String(aVal ?? "").localeCompare(String(bVal ?? ""), undefined, { sensitivity: "base" });
        }
        if (cmp !== 0) return cmp * sortOrder;

        // tie-breaks: newest date desc, then newest time desc
        if (bDate !== aDate) return bDate - aDate;
        return bTime - aTime;
      }

      // 2) Default or status sort → group, then newest within each group
      const gwA = groupWeight(a);
      const gwB = groupWeight(b);
      if (gwA !== gwB) return gwA - gwB;

      // inside same group → newest first by date, then by time

      // tie-breaks: newest date desc, then newest time desc
      const isGroupBooked = a?.appointmentStatus === 'booked';

      if (isGroupBooked) {
        // booked group: earliest date/time first -> ascending
        if (aDate !== bDate) return aDate - bDate;
        return aTime - bTime;
      } else {
        // completed group: newest first -> descending
        if (bDate !== aDate) return bDate - aDate;
        return bTime - aTime;
      }
    });

    // ----- pagination -----
    const total = appointments.length;
    const start = page * rows;
    const end = start + rows;
    const paged = appointments.slice(start, end);

    return res.status(200).json({
      appointments: paged,
      appointmentsCount: total,
    });
  } catch (err) {
    console.error("Error fetching appointments by admin or staff:", err);
    logError("APPOINTMENT CONTROLLER - GET APPOINTMENTS: ", err.message);
    if ((err.reason && err.reason === "missing") || err.reason === "deleted") {
      return res.status(404).json({ message: "Appointment Not found" });
    }
    res.status(500).json({ error: "Error fetching appointments." });
  }
};

const getAppointmentById = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // Fetch appointment by user ID and appointment ID
    const appointmentDocResult = await dbAppointments.query("appointments/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });

    if (appointmentDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    const appointment = appointmentDocResult.rows[0].doc;

    // Fetch patient information for the appointment
    const patientResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, appointment.patient_id],
      include_docs: true,
    });

    if (patientResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found for this appointment" });
    }

    const patient = patientResult.rows[0].doc;

    // Add patient details to the appointment response
    const detailedAppointment = {
      ...appointment,
      patient_name: patient.name,
      patient_phone: patient.phone,
      patient_ref: patient.patient_id,
    };

    res.status(200).json(detailedAppointment);
  } catch (err) {
    logError("APPOINTMENT CONTROLLER - GET BY ID: ", err);
    res.status(500).json({ message: "Internal server error" });
  }
};

const getAppointmentsByPatientId = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const appointmentDocResult = await dbAppointments.query("appointments/byUserIdAndPatientId", {
      key: [key, req.params.patientId],
      include_docs: true,
    });

    let appointments = appointmentDocResult.rows.map((row) => row.doc);

    const patient_ids = [...new Set(appointments.map(appointment => appointment.patient_id))]
    const patientPromises = patient_ids.map((id) => dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true
    }))
    const patientResults = await Promise.all(patientPromises)
    const patients = patientResults.reduce((acc, result) => {
      if (result.rows.length > 0) {
        acc[result.rows[0].id] = result.rows[0].doc;
      }
      return acc;
    }, {});

    appointments = appointments.map(appointment => ({
      ...appointment,
      patient_name: patients[appointment.patient_id]?.name,
      patient_phone: patients[appointment.patient_id]?.phone,
      patient_ref: patients[appointment.patient_id]?.patient_id,
    }))

    res.status(200).json(appointments);
  } catch (err) {
    logError("APPOINTMENT CONTROLLER - GET BY ID: ", err);
    res.status(500).json({ message: "Internal server error" });
  }
};

const getAppointmentsByDate = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }
    const { appointmentDate } = req.params;

    const result = await dbAppointments.query("appointments/byDate", {
      key: [key, appointmentDate],
      include_docs: true,
    });

    let appointments = result.rows.map((row) => row.doc);

    const patient_ids = [...new Set(appointments.map(appointment => appointment.patient_id))]
    const patientPromises = patient_ids.map((id) => dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true
    }))
    const patientResults = await Promise.all(patientPromises)
    const patients = patientResults.reduce((acc, result) => {
      if (result.rows.length > 0) {
        acc[result.rows[0].id] = result.rows[0].doc;
      }
      return acc;
    }, {});

    appointments = appointments.map(appointment => ({
      ...appointment,
      patient_name: patients[appointment.patient_id]?.name,
      patient_phone: patients[appointment.patient_id]?.phone,
      patient_ref: patients[appointment.patient_id]?.patient_id,
    }))

    res.status(200).json(appointments);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Failed to fetch appointments" });
  }
};

const updateAppointment = async (req, res) => {
  try {
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;

    const result = await dbAppointments.query("appointments/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    const appointment = result.rows[0].doc;

    // Pharmacy medicine/stock resolution removed (Phase 5) — visits carry no medicines.

    // ---- Completed-by snapshot (only when moving from booked -> completed) ----
    const nowIso = new Date().toISOString();
    const wasBooked = appointment.appointmentStatus === "booked";

    const completedBy = wasBooked
      ? {
        _id: req.user._id,
        role: req.user.role,
        name: req.user.name || req.user.fullName || req.user.username || "",
        email: req.user.email || "",
        phone: req.user.phone || "",
        adminId: req.user.role !== "admin" ? req.user.adminId : req.user._id,
        completedAt: nowIso,
      }
      : appointment.completedBy; // keep the original completer if already completed

    const updatedAppointment = {
      ...appointment,
      appointmentStatus: "completed",
      doctorComments: req.body?.doctorComment ?? appointment.doctorComments,
      procedures: req.body?.procedures ?? appointment.procedures,
      completedBy,
      completedAt: wasBooked ? nowIso : (appointment.completedAt || nowIso),

      // pouch/couch fields
      _id: appointment._id,
      _rev: appointment._rev,
    };

    const putResp = await dbAppointments.put(updatedAppointment);

    res.status(200).json({
      message: "Appointment updated successfully",
      updatedAppointment: { ...updatedAppointment, _rev: putResp.rev },
    });
  } catch (err) {
    console.error("Error updating appointment:", err);
    logError("APPOINTMENT CONTROLLER - UPDATE APPOINTMENT: ", err.message);
    res.status(500).json({ message: "Internal server error" });
  }
};


const deleteAppointment = async (req, res) => {
  const appointmentId = req.params.id;
  const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;

  try {
    // Get the appointment document using the query view
    const appointmentResult = await dbAppointments.query("appointments/byUserIdAndId", {
      key: [key, appointmentId],
      include_docs: true,
    });

    // Check if the appointment exists
    if (appointmentResult.rows.length === 0) {
      return res.status(404).json({ message: "Appointment not found" });
    }

    // Get the appointment document from the query results
    const appointmentDoc = appointmentResult.rows[0].doc;

    // Check if the appointment status is "booked"
    if (appointmentDoc.appointmentStatus !== "booked") {
      return res.status(400).json({
        message: "Only appointments with 'booked' status can be deleted"
      });
    }

    // Get the patient document to update its appointments array
    const patientId = appointmentDoc.patient_id;

    try {
      // Get the patient document
      const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
        key: [key, patientId],
        include_docs: true,
      });

      if (patientDocResult.rows.length > 0) {
        const patientDoc = patientDocResult.rows[0].doc;

        // Check if patient has appointments array
        if (patientDoc.appointments && Array.isArray(patientDoc.appointments)) {
          // Filter out the appointment to be deleted
          patientDoc.appointments = patientDoc.appointments.filter(
            appointment => appointment._id !== appointmentId
          );

          // Update the patient document
          await dbPatients.put(patientDoc);
        }
      }
    } catch (patientError) {
      console.error("Error updating patient document:", patientError.message);
      // Continue with deleting the appointment even if patient update fails
    }

    // Delete the appointment document
    await dbAppointments.remove(appointmentDoc);

    res.status(200).json({
      message: "Appointment successfully deleted",
    });

  } catch (err) {
    console.error("Error deleting appointment:", err.message);
    logError("APPOINTMENT CONTROLLER - DELETE APPOINTMENT: ", err.message);
    res.status(500).json({
      message: "Error deleting appointment",
      error: err.message
    });
  }
};

module.exports = {
  createAppointment,
  getAppointments,
  updateAppointment,
  getAppointmentById,
  getAppointmentsByDate,
  getAppointmentsByPatientId,
  deleteAppointment
};
