/**
 * The patient ID. New patients get THQ-KH-AAA-0001 ... THQ-KH-AAA-9999, then THQ-KH-AAB-0001, and so on.
 * Patients registered earlier keep P-000001. Both shapes must be found, scanned, sorted and printed.
 * Pure functions only (no database). The interface mirrors what the screens need in
 * interface/src/utils/patientId.js, and a parity test keeps the two the same.
 */
const PATIENT_ID_PREFIX = "THQ-KH"; // fixed for this hospital
const PER_BLOCK = 9999;
const MAX_SEQ = PER_BLOCK * 26 ** 3; // ZZZ-9999

const SERIES = /^THQ-KH-([A-Z]{3})-(\d{4})$/i;
const LEGACY = /^P-(\d+)$/i;

/** The ID of the seq-th patient of the series (1 = THQ-KH-AAA-0001). */
const formatPatientId = (seq) => {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) throw new RangeError("Patient ID sequence out of range");
  let block = Math.floor((seq - 1) / PER_BLOCK);
  let letters = "";
  for (let i = 0; i < 3; i += 1) {
    letters = String.fromCharCode(65 + (block % 26)) + letters;
    block = Math.floor(block / 26);
  }
  return `${PATIENT_ID_PREFIX}-${letters}-${`${((seq - 1) % PER_BLOCK) + 1}`.padStart(4, "0")}`;
};

const parseSeriesId = (id) => {
  const m = SERIES.exec(`${id || ""}`.trim());
  return m && Number(m[2]) ? { letters: m[1].toUpperCase(), number: Number(m[2]) } : null;
};

/** The reverse of formatPatientId; null for any other shape. */
const parsePatientSeq = (id) => {
  const parts = parseSeriesId(id);
  if (!parts) return null;
  let block = 0;
  for (const c of parts.letters) block = block * 26 + (c.charCodeAt(0) - 65);
  return block * PER_BLOCK + parts.number;
};

/** The number a person reads at the end of an ID: 5 for both P-000005 and THQ-KH-AAA-0005. */
const idNumber = (id) => {
  const parts = parseSeriesId(id);
  if (parts) return parts.number;
  const m = LEGACY.exec(`${id || ""}`.trim());
  return m ? Number(m[1]) : null;
};

/** "aaa5", "AAA-0005", "thqkhaaa0005" -> "THQ-KH-AAA-0005"; null when it is not a new-series ID. */
const canonicalSeriesId = (raw) => {
  const m = `${raw || ""}`.toUpperCase().replace(/\s+/g, "").match(/^(?:THQ-?KH-?)?([A-Z]{3})-?(\d{1,4})$/);
  return m && Number(m[2]) ? `${PATIENT_ID_PREFIX}-${m[1]}-${m[2].padStart(4, "0")}` : null;
};

/**
 * Prepare free search text. The fixed prefix is the same on every new ID, so it is dropped from a typed
 * ID; short numbers are padded to the stored form ("aaa5" -> "aaa-0005", "p5" -> "p-000005").
 */
const foldIdQuery = (q) => `${q || ""}`.toLowerCase().trim()
  .replace(/(^|\s)thq-?kh-?(?=[a-z]{1,3}(?:-|\d|\s|$))/g, "$1")
  .replace(/(^|\s)([a-z]{3})-?([1-9]\d{0,2})(?=\s|$)/g, (m, space, letters, n) => `${space}${letters}-${n.padStart(4, "0")}`)
  .replace(/(^|\s)p-?([1-9]\d{0,5})(?=\s|$)/g, (m, space, n) => `${space}p-${n.padStart(6, "0")}`);

/** The searchable text of an ID, for substring matching. Never contains "thq" or "kh". */
const idSearchText = (id) => {
  const parts = parseSeriesId(id);
  if (!parts) return `${id || ""}`.toLowerCase();
  const letters = parts.letters.toLowerCase();
  const padded = `${parts.number}`.padStart(4, "0");
  return `${letters}-${padded} ${letters}${padded} ${parts.number}`;
};

/** Does typed text name (part of) this patient ID? The fixed "THQ-KH" prefix alone names nobody. */
const idMatches = (id, text) => {
  const typed = `${text || ""}`.toLowerCase().trim();
  if (!id || !typed) return false;
  const search = idSearchText(id);
  return search.includes(typed) || search.includes(foldIdQuery(typed));
};

// Unknown shapes first, then P-numbers in number order, then the new series in registration order.
const rank = (id) => {
  const seq = parsePatientSeq(id);
  if (seq !== null) return [2, seq];
  const m = LEGACY.exec(`${id || ""}`.trim());
  return m ? [1, Number(m[1])] : [0, 0];
};
const comparePatientIds = (a, b) => {
  const x = rank(a);
  const y = rank(b);
  return x[0] - y[0] || x[1] - y[1];
};

module.exports = {
  PATIENT_ID_PREFIX, MAX_SEQ, formatPatientId, parseSeriesId, parsePatientSeq, idNumber,
  canonicalSeriesId, foldIdQuery, idSearchText, idMatches, comparePatientIds,
};
