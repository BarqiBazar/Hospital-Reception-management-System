/**
 * "Referred by" on a laboratory registration: who sent the patient for the tests.
 *
 *   internal  one of this hospital's own doctors (picked from the doctor list)
 *   external  another hospital and/or a doctor outside it (typed by the desk; neither needs an account in this system)
 *   self      walk-in / self referral
 *
 * The server stores `{ type, doctorId, doctorName, specialization, hospitalName }` on the visit and on the laboratory order.
 * A record with no `referredBy` at all was made before this existed (or by an older desk): it reads "Not recorded", never "self".
 * Display and form helpers only; the server decides what is valid.
 */

export const REFERRAL_TYPES = [
  { label: "Internal Hospital", value: "internal" },
  { label: "External Hospital", value: "external" },
  { label: "Walk-in / Self", value: "self" },
];
export const REFERRAL_FILTER_TYPES = [
  { label: "All referrals", value: "" },
  ...REFERRAL_TYPES,
  { label: "Not recorded", value: "none" },
];

export const referredByTypeLabel = (type) => (REFERRAL_TYPES.find((t) => t.value === type) || {}).label || "";

const isRecorded = (r) => !!r && typeof r === "object" && ["internal", "external", "self"].includes(r.type);
export const doctorLabel = (name) => {
  const n = String(name || "").trim();
  if (!n) return "";
  return /^dr\b\.?/i.test(n) ? n : `Dr. ${n}`;
};

/**
 * What the laboratory TOKEN prints about the referral, as label/value rows. One decision used by the on-screen slip, the printed
 * slip and the raw receipt-printer output, so they can never disagree:
 *   referring doctor's name  ("Referred by:")  and, for an outside referral, the referring hospital's name ("Hospital:").
 * An internal referral prints the doctor only (the hospital is this hospital, already in the slip header); the doctor's specialty is
 * kept in the record but not on the token. Walk-in / self prints "Walk-in / Self". Nothing recorded prints nothing.
 */
export const tokenReferralLines = (r) => {
  if (!isRecorded(r)) return [];
  if (r.type === "self") return [{ label: "Referred by:", value: "Walk-in / Self" }];
  const out = [];
  const doctor = doctorLabel(r.doctorName);
  if (doctor) out.push({ label: "Referred by:", value: doctor });
  if (r.type === "external" && String(r.hospitalName || "").trim()) out.push({ label: "Hospital:", value: String(r.hospitalName).trim() });
  return out;
};

/** One line, e.g. "Internal – Dr. Ali Khan (Cardiology)", "External – City Hospital · Dr. Sara", "Walk-in / Self", "Not recorded". */
export const referredByText = (r) => {
  if (!isRecorded(r)) return "Not recorded";
  if (r.type === "self") return "Walk-in / Self";
  if (r.type === "internal") {
    const who = doctorLabel(r.doctorName) || "doctor not named";
    return `Internal – ${who}${r.specialization ? ` (${r.specialization})` : ""}`;
  }
  const parts = [String(r.hospitalName || "").trim(), doctorLabel(r.doctorName)].filter(Boolean);
  return `External – ${parts.join(" · ") || "not named"}`;
};

/** For compact lists that only want a line when a referral exists: "Referred by Internal – Dr. Ali Khan" or "". */
export const referredByLine = (r) => (isRecorded(r) ? `Referred by ${referredByText(r)}` : "");

/** Tooltip with each part on its own line. */
export const referredByTitle = (r) => {
  if (!isRecorded(r)) return "No referral was recorded for this order.";
  const lines = [`Source: ${referredByTypeLabel(r.type)}`];
  if (r.type === "internal") {
    if (r.doctorName) lines.push(`Doctor: ${doctorLabel(r.doctorName)}`);
    if (r.specialization) lines.push(`Specialty: ${r.specialization}`);
  } else if (r.type === "external") {
    if (r.hospitalName) lines.push(`Hospital: ${r.hospitalName}`);
    if (r.doctorName) lines.push(`Doctor: ${doctorLabel(r.doctorName)}`);
  }
  return lines.join("\n");
};

// ---- the registration form ----

/** The form's starting values: walk-in / self, so the receptionist is never blocked by this section. */
export const EMPTY_REFERRAL = { refType: "self", refDoctorId: "", refHospitalOn: false, refHospital: "", refDoctorOn: false, refDoctorName: "" };

/** What is still needed before the referral is complete (empty list = fine). */
export const referralMissing = (f) => {
  const m = [];
  if (f.refType === "internal") {
    if (!f.refDoctorId) m.push("referring doctor");
  } else if (f.refType === "external") {
    if (!f.refHospitalOn && !f.refDoctorOn) m.push("a referring hospital or doctor");
    if (f.refHospitalOn && !String(f.refHospital || "").trim()) m.push("referring hospital name");
    if (f.refDoctorOn && !String(f.refDoctorName || "").trim()) m.push("referring doctor name");
  }
  return m;
};

/** The `referredBy` object to send with the fee (the server validates it again and takes an internal doctor's name from its own record). */
export const buildReferralPayload = (f) => {
  if (f.refType === "internal") return f.refDoctorId ? { type: "internal", doctorId: f.refDoctorId } : null;
  if (f.refType === "external") {
    const hospitalName = f.refHospitalOn ? String(f.refHospital || "").trim() : "";
    const doctorName = f.refDoctorOn ? String(f.refDoctorName || "").trim() : "";
    return hospitalName || doctorName ? { type: "external", hospitalName, doctorName } : null;
  }
  return { type: "self" };
};

/**
 * The same referral as the saved record will show it, for the on-screen slip preview. An internal doctor's name comes from the
 * doctor list the desk picked from.
 */
export const previewReferral = (f, doctors = []) => {
  const p = buildReferralPayload(f);
  if (!p) return null;
  if (p.type === "internal") {
    const d = doctors.find((x) => x._id === p.doctorId);
    return { type: "internal", doctorId: p.doctorId, doctorName: d ? d.name : "", specialization: d ? d.specialization || null : null, hospitalName: null };
  }
  if (p.type === "external") return { type: "external", doctorId: null, doctorName: p.doctorName || null, specialization: null, hospitalName: p.hospitalName || null };
  return { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null };
};
