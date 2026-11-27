/**
 * "Referred by" on a laboratory registration.
 *
 * Three kinds of referral:
 *   internal  one of THIS hospital's doctors. The desk sends only the doctor's id; the name and specialty come from the
 *             hospital's own doctor record, never from the request, so an internal referral can only name a real doctor.
 *   external  another hospital and/or a doctor outside it. Free text exactly as the desk typed it: the other hospital needs
 *             no account and no record in this system, and nothing is ever created for it. A referral ID (the number on the
 *             referring side's slip), the hospital name and the doctor name are each optional; all three may be blank.
 *   self      walk-in / self referral. Nothing else is stored.
 *
 * What is stored on the transaction (and copied to the laboratory order):
 *   { type, doctorId, doctorName, specialization, hospitalName }, plus `referralId` on an external referral only.
 *   A value that was not given is null.
 * An order with no `referredBy` at all means "not recorded" (older orders, older clients): it is never defaulted to "self".
 */

const TYPES = ["internal", "external", "self"];
const MAX_HOSPITAL = 150;
const MAX_DOCTOR = 120;
const MAX_REFERRAL_ID = 60;

class ReferralError extends Error {
  constructor(message, code = "REFERRAL_INVALID") {
    super(message);
    this.name = "ReferralError";
    this.code = code;
  }
}

/** Trim the ends only: spelling, case and inner spacing stay exactly as entered. */
const clean = (v, max) => {
  if (v === undefined || v === null) return "";
  const s = String(v).trim();
  return s.length > max ? s.slice(0, max).trimEnd() : s;
};

const isEmpty = (v) => v === undefined || v === null || v === "" || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

/**
 * @param input        what the desk sent as `referredBy` (anything).
 * @param findDoctor   async (doctorId) => the hospital's doctor record or null. Only called for an internal referral.
 * @returns the object to store, or null when nothing was sent. Throws ReferralError for a bad request.
 */
const normalizeReferral = async (input, { findDoctor } = {}) => {
  if (isEmpty(input)) return null;
  if (typeof input !== "object" || Array.isArray(input)) throw new ReferralError("Referred by is not valid.");

  const type = String(input.type || "").trim().toLowerCase();
  if (!TYPES.includes(type)) throw new ReferralError("Choose how the patient was referred: Internal Hospital, External Hospital or Walk-in / Self.");

  if (type === "self") {
    return { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null };
  }

  if (type === "external") {
    return {
      type: "external",
      doctorId: null,
      doctorName: clean(input.doctorName, MAX_DOCTOR) || null,
      specialization: null,
      hospitalName: clean(input.hospitalName, MAX_HOSPITAL) || null,
      referralId: clean(input.referralId, MAX_REFERRAL_ID) || null,
    };
  }

  // internal
  const doctorId = clean(input.doctorId, 100);
  if (!doctorId) throw new ReferralError("Choose the referring doctor.");
  const doc = typeof findDoctor === "function" ? await findDoctor(doctorId) : null;
  if (!doc) throw new ReferralError("That doctor is not on this hospital's doctor list.", "REFERRAL_DOCTOR_UNKNOWN");
  return {
    type: "internal",
    doctorId: String(doc._id),
    doctorName: clean(doc.name, MAX_DOCTOR),
    specialization: clean(doc.specialization, MAX_DOCTOR) || null,
    hospitalName: null,
  };
};

/**
 * Read a stored referral back out of a transaction or order, defensively (it is data written by older/newer builds).
 * Returns null when there is none, otherwise the same fields as above. Used by the laboratory order and reports.
 */
const referralOf = (src) => {
  const r = src && typeof src === "object" ? src.referredBy : null;
  if (!r || typeof r !== "object") return null;
  const type = TYPES.includes(r.type) ? r.type : null;
  if (!type) return null;
  const s = (v, max) => (typeof v === "string" && v.trim() ? v.slice(0, max) : null);
  return {
    type,
    doctorId: s(r.doctorId, 100),
    doctorName: s(r.doctorName, MAX_DOCTOR),
    specialization: s(r.specialization, MAX_DOCTOR),
    hospitalName: s(r.hospitalName, MAX_HOSPITAL),
    ...(type === "external" ? { referralId: s(r.referralId, MAX_REFERRAL_ID) } : {}),
  };
};

module.exports = { normalizeReferral, referralOf, ReferralError, TYPES, MAX_HOSPITAL, MAX_DOCTOR, MAX_REFERRAL_ID };
