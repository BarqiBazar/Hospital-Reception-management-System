/**
 * "Referred by" on a laboratory registration: who sent the patient for the tests.
 *
 *   internal  one of this hospital's own doctors (picked from the doctor list)
 *   external  another hospital and/or a doctor outside it (typed by the desk; neither needs an account in this system). The desk may
 *             also note a referral ID. All three are optional.
 *   self      walk-in / self referral
 *
 * The server stores `{ type, doctorId, doctorName, specialization, hospitalName }` (plus `referralId` on an external referral) on
 * the visit and on the laboratory order.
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
const text = (v) => String(v || "").trim();
export const doctorLabel = (name) => {
  const n = text(name);
  if (!n) return "";
  return /^dr\b\.?/i.test(n) ? n : `Dr. ${n}`;
};

/**
 * What the laboratory TOKEN prints about the referral, as label/value rows. One decision used by the on-screen slip, the printed
 * slip and the raw receipt-printer output, so they can never disagree:
 *   referring doctor's name  ("Referred by:")  and, for an outside referral, the referring hospital's name ("Referral Hospital:") and
 * the referral ID ("Referral ID:"). Only what was entered is printed.
 * An internal referral prints the doctor only (the hospital is this hospital, already in the slip header); the doctor's specialty is
 * kept in the record but not on the token. Walk-in / self prints "Walk-in / Self". Nothing recorded prints nothing.
 */
export const tokenReferralLines = (r) => {
  if (!isRecorded(r)) return [];
  if (r.type === "self") return [{ label: "Referred by:", value: "Walk-in / Self" }];
  const out = [];
  const doctor = doctorLabel(r.doctorName);
  if (doctor) out.push({ label: "Referred by:", value: doctor });
  if (r.type !== "external") return out;
  if (text(r.hospitalName)) out.push({ label: "Referral Hospital:", value: text(r.hospitalName) });
  if (text(r.referralId)) out.push({ label: "Referral ID:", value: text(r.referralId) });
  return out;
};

/** One line, e.g. "Internal – Dr. Ali Khan (Cardiology)", "External – City Hospital · Dr. Sara · Ref. ID R-12", "Walk-in / Self", "Not recorded". */
export const referredByText = (r) => {
  if (!isRecorded(r)) return "Not recorded";
  if (r.type === "self") return "Walk-in / Self";
  if (r.type === "internal") {
    const who = doctorLabel(r.doctorName) || "doctor not named";
    return `Internal – ${who}${r.specialization ? ` (${r.specialization})` : ""}`;
  }
  const parts = [text(r.hospitalName), doctorLabel(r.doctorName), text(r.referralId) ? `Ref. ID ${text(r.referralId)}` : ""].filter(Boolean);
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
    if (r.referralId) lines.push(`Referral ID: ${r.referralId}`);
  }
  return lines.join("\n");
};

// ---- the registration form ----

/** The form's starting values: walk-in / self, so the receptionist is never blocked by this section. */
export const EMPTY_REFERRAL = { refType: "self", refDoctorId: "", refReferralId: "", refHospital: "", refDoctorName: "" };

/** What is still needed before the referral is complete (empty list = fine). Only an internal referral needs anything. */
export const referralMissing = (f) => (f.refType === "internal" && !f.refDoctorId ? ["referring doctor"] : []);

/** The `referredBy` object to send with the fee (the server validates it again and takes an internal doctor's name from its own record). */
export const buildReferralPayload = (f) => {
  if (f.refType === "internal") return f.refDoctorId ? { type: "internal", doctorId: f.refDoctorId } : null;
  if (f.refType === "external") {
    return { type: "external", referralId: text(f.refReferralId), hospitalName: text(f.refHospital), doctorName: text(f.refDoctorName) };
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
  if (p.type === "external") {
    return { type: "external", doctorId: null, doctorName: p.doctorName || null, specialization: null, hospitalName: p.hospitalName || null, referralId: p.referralId || null };
  }
  return { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null };
};
