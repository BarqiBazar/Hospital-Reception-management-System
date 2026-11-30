/**
 * Pure transaction policy helpers (no DB / no side-effects) — safe to unit-test in isolation.
 */
const { idMatches } = require("./patientId");

// Valid OPD queue states.
const QUEUE_STATES = new Set(["waiting", "serving", "done", "skipped"]);

// Ledger search: does a light transaction row match the (already lower-cased) filter text?
const matchesFilter = (row, filter) => {
  if (!filter) return true;
  const norm = (v) => (v ?? "").toString().toLowerCase();
  return (
    norm(row.orderNumber).includes(filter) ||
    norm(row.patient_name).includes(filter) ||
    norm(row.patient_phone).includes(filter) ||
    idMatches(row.patient_ref, filter) ||
    norm(row._id).includes(filter)
  );
};

// Who may void a recorded fee: Super Admin, Medical Superintendent (staffRole "admin"), Accountant.
// Receptionists cannot void — they ask an accountant/MS to correct.
const canVoidTransaction = (user) =>
  !!user && (user.role === "admin" || user.staffRole === "admin" || user.staffRole === "accountant");

// Who may refund collected money: the same three roles that may void. Gated on role/staffRole because
// staff token validation strips the granular `permissions` object from req.user (see middlewares/auth).
const canRefund = canVoidTransaction;

// A transaction counts toward revenue only if it is neither soft-deleted nor voided.
const isRevenueStatus = (status) => {
  const s = (status || "").toLowerCase();
  return s !== "delete" && s !== "void";
};

module.exports = { QUEUE_STATES, matchesFilter, canVoidTransaction, canRefund, isRevenueStatus };
