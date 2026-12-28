const { dbDoctors } = require("../db/config");
const { logError } = require("../utils/logger");
const { v4: uuid } = require("uuid");

// Weekly-schedule helpers (HRMS Phase 3). Schedule is an array of per-day windows:
//   { day, startTime: "HH:MM", endTime: "HH:MM", slotLength: <minutes> }
const SCHEDULE_DAYS = [
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
];
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

// Keep only well-formed day entries with start < end and a positive slot length. A day may hold
// SEVERAL shifts (e.g. a Monday morning shift and a separate Monday evening shift) — `label` is a
// purely descriptive, optional tag for telling them apart in the UI ("Morning" / "Evening" / ...).
const sanitizeSchedule = (schedule) => {
  if (!Array.isArray(schedule)) return [];
  return schedule
    .filter(
      (s) =>
        s &&
        SCHEDULE_DAYS.includes(s.day) &&
        TIME_REGEX.test(s.startTime) &&
        TIME_REGEX.test(s.endTime) &&
        toMinutes(s.startTime) < toMinutes(s.endTime)
    )
    .map((s) => ({
      day: s.day,
      startTime: s.startTime,
      endTime: s.endTime,
      slotLength: Number(s.slotLength) > 0 ? Number(s.slotLength) : 15,
      label: typeof s.label === "string" ? s.label.trim().slice(0, 40) : "",
    }));
};

// A doctor cannot be in two places at once: reject the whole schedule if two shifts on the SAME day
// overlap in time. Back-to-back shifts (one ending exactly when the next starts) are fine. Expects
// an already-sanitized schedule (see sanitizeSchedule above). Returns a message string, or null.
const findScheduleOverlap = (schedule) => {
  for (const day of SCHEDULE_DAYS) {
    const shifts = schedule.filter((s) => s.day === day).sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
    for (let i = 1; i < shifts.length; i += 1) {
      if (toMinutes(shifts[i].startTime) < toMinutes(shifts[i - 1].endTime)) {
        return `Shifts on ${day} overlap: ${shifts[i - 1].startTime}-${shifts[i - 1].endTime} and ${shifts[i].startTime}-${shifts[i].endTime}`;
      }
    }
  }
  return null;
};

// Monthly schedule (dated, one-off shifts): { date: "YYYY-MM-DD", startTime, endTime, slotLength, label }.
// Independent of the weekly recurring schedule above — a doctor who doesn't work a fixed weekday
// pattern (or needs an exception on top of it) can be given exact calendar dates instead. Same
// validation shape as sanitizeSchedule/findScheduleOverlap, keyed by date instead of weekday.
const sanitizeMonthlySchedule = (monthlySchedule) => {
  if (!Array.isArray(monthlySchedule)) return [];
  return monthlySchedule
    .filter(
      (s) =>
        s &&
        DATE_REGEX.test(s.date) &&
        !Number.isNaN(new Date(s.date).getTime()) &&
        TIME_REGEX.test(s.startTime) &&
        TIME_REGEX.test(s.endTime) &&
        toMinutes(s.startTime) < toMinutes(s.endTime)
    )
    .map((s) => ({
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      slotLength: Number(s.slotLength) > 0 ? Number(s.slotLength) : 15,
      label: typeof s.label === "string" ? s.label.trim().slice(0, 40) : "",
    }));
};

const findMonthlyScheduleOverlap = (monthlySchedule) => {
  const dates = [...new Set(monthlySchedule.map((s) => s.date))];
  for (const date of dates) {
    const shifts = monthlySchedule.filter((s) => s.date === date).sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
    for (let i = 1; i < shifts.length; i += 1) {
      if (toMinutes(shifts[i].startTime) < toMinutes(shifts[i - 1].endTime)) {
        return `Shifts on ${date} overlap: ${shifts[i - 1].startTime}-${shifts[i - 1].endTime} and ${shifts[i].startTime}-${shifts[i].endTime}`;
      }
    }
  }
  return null;
};

const normalizeStatus = (status) => (status === "inactive" ? "inactive" : "active");

const createDoctor = async (req, res) => {
  try {
    const { doctorName, specialization, doctorFee, status, schedule, monthlySchedule, opd } =
      req.body;

    if (!doctorName?.trim() || !specialization?.trim()) {
      return res
        .status(400)
        .json({ message: "Doctor name and specialty are required" });
    }

    const cleanSchedule = sanitizeSchedule(schedule);
    const overlap = findScheduleOverlap(cleanSchedule);
    if (overlap) {
      return res.status(400).json({ message: overlap });
    }

    const cleanMonthlySchedule = sanitizeMonthlySchedule(monthlySchedule);
    const monthlyOverlap = findMonthlyScheduleOverlap(cleanMonthlySchedule);
    if (monthlyOverlap) {
      return res.status(400).json({ message: monthlyOverlap });
    }

    const newDoctor = {
      _id: uuid(),
      name: doctorName.trim(),
      specialization: specialization.trim(),
      doctorFee: Number(doctorFee) || 0,
      status: normalizeStatus(status),
      schedule: cleanSchedule,
      monthlySchedule: cleanMonthlySchedule,
      // OPD/department assignment (government-hospital model). Stored as a snapshot
      // { id, name } so historical records survive later OPD edits; "" if unassigned.
      opd: opd && opd.id ? { id: opd.id, name: opd.name || "" } : null,
      role: "Doctor",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newDoctor.admin = req.user.adminId;
    }

    await dbDoctors.put(newDoctor);

    res.status(201).json({
      message: "Doctor created successfully",
      doctor: newDoctor,
    });
  } catch (err) {
    logError("DOCTOR CONTROLLER - CREATE DOCTOR: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error creating doctor", error: err.message });
  }
};
const getDoctors = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const page = parseInt(req.query.page) || 0; // Current page
    const rows = parseInt(req.query.rows) || 10; // Rows per page
    const sortField = req.query.sortField || "name"; // Default sort field
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1; // 1 for ascending, -1 for descending
    const filter = req.query.filter?.toLowerCase() || ""; // Global filter value

    // Fetch doctors with pagination
    const result = await dbDoctors.query("doctors/byAdminOrStaff", {
      key: key,
      include_docs: true,
    });

    // Map doctors 
    let doctors = result.rows.map((row) => {
      const doctor = row.doc;
      return doctor;
    });

    // Apply global filter
    if (filter) {
      doctors = doctors.filter(
        (doctor) =>
          doctor.name.toLowerCase().includes(filter)
      );
    }

    // Sort doctors based on sortField and sortOrder
    doctors = doctors.sort((a, b) => {
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";

      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    // Paginate sorted and filtered doctors
    const paginatedDoctors = doctors.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      doctors: paginatedDoctors,
      totalDoctors: doctors.length,
    });
  } catch (err) {
    logError("Error fetching doctors:", err);
    console.error("Error fetching doctors:", err);
    res.status(500).json({ message: "Error fetching doctors", error: err.message });
  }
};

const getDoctorById = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const doctorId = req.params.id;

    const result = await dbDoctors.query("doctors/byUserIdAndId", {
      key: [key, doctorId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Doctor not found" });
    }

    const doctor = result.rows[0].doc;
    res.status(200).json({ doctor });
  } catch (err) {
    logError("DOCTOR CONTROLLER - GET DOCTOR BY ID: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error fetching doctor", error: err.message });
  }
};

const editDoctor = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const doctorId = req.params.id;

    // 1. Get and update the doctor itself
    const result = await dbDoctors.query("doctors/byUserIdAndId", {
      key: [key, doctorId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Doctor not found" });
    }

    const doctor = result.rows[0].doc;

    const { doctorName, specialization, doctorFee, status, schedule, monthlySchedule, opd } =
      req.body;

    const nextSchedule = schedule !== undefined ? sanitizeSchedule(schedule) : doctor.schedule || [];
    const overlap = findScheduleOverlap(nextSchedule);
    if (overlap) {
      return res.status(400).json({ message: overlap });
    }

    const nextMonthlySchedule =
      monthlySchedule !== undefined ? sanitizeMonthlySchedule(monthlySchedule) : doctor.monthlySchedule || [];
    const monthlyOverlap = findMonthlyScheduleOverlap(nextMonthlySchedule);
    if (monthlyOverlap) {
      return res.status(400).json({ message: monthlyOverlap });
    }

    const updatedDoctor = {
      ...doctor,
      name: doctorName?.trim() || doctor.name,
      specialization: specialization?.trim() || doctor.specialization,
      doctorFee:
        doctorFee !== undefined ? Number(doctorFee) || 0 : doctor.doctorFee ?? 0,
      status: status ? normalizeStatus(status) : doctor.status || "active",
      schedule: nextSchedule,
      monthlySchedule: nextMonthlySchedule,
      opd:
        opd !== undefined
          ? opd && opd.id
            ? { id: opd.id, name: opd.name || "" }
            : null
          : doctor.opd ?? null,
      _rev: doctor._rev,
      updatedAt: new Date().toISOString(),
    };

    await dbDoctors.put(updatedDoctor);



    res.status(200).json({
      message: "Doctor updated successfully",
      doctor: updatedDoctor,
    });
  } catch (err) {
    logError("DOCTOR CONTROLLER - EDIT DOCTOR: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error editing doctor", error: err.message });
  }
};

const deleteDoctor = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const doctorId = req.params.id;

    // Fetch the doctor to ensure it exists and belongs to the user/admin
    const result = await dbDoctors.query("doctors/byUserIdAndId", {
      key: [key, doctorId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Doctor not found" });
    }

    const doctor = result.rows[0].doc;
    // Proceed to delete the doctor 
    await dbDoctors.remove(doctor);

    res.status(200).json({ message: "Doctor deleted successfully." });
  } catch (err) {
    logError("DOCTOR CONTROLLER - DELETE DOCTOR: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error deleting doctor", error: err.message });
  }
};
module.exports = {
  createDoctor,
  getDoctors,
  getDoctorById,
  editDoctor,
  deleteDoctor,
  sanitizeSchedule,
  findScheduleOverlap,
  sanitizeMonthlySchedule,
  findMonthlyScheduleOverlap,
};
