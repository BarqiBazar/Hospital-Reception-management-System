/**
 * The patient ID. New patients get  <HOSPITAL>-<LOCATION>-<LETTERS>-<NUMBER>, for example THQ-KH-AAA-0001 ... THQ-KH-AAA-9999,
 * then THQ-KH-AAB-0001, and so on. The first part is the initials of the hospital name (District Head Quarter -> DHQ), the second
 * the initials of the hospital's location (Khuirrata -> KH); both come from Hospital Setup.
 * Patients registered earlier keep their P-000123 ID and are still found. Pure functions only (no database).
 */
const PER_BLOCK = 9999;
const MAX_SEQ = PER_BLOCK * 26 ** 3;          // ZZZ-9999
const DEFAULT_NAME_CODE = "HMS";
const DEFAULT_LOCATION_CODE = "XX";

// Words that carry no identity in a hospital name ("Hospital", "of", ...) and are left out of the initials.
const SKIP = new Set(["of", "the", "and", "for", "at", "in", "a", "hospital", "hosp"]);

/**
 * Initials of a name:
 *   - an acronym already in the text wins:           "THQ Hospital"            -> THQ
 *   - several words -> their first letters (max 5):  "District Head Quater"    -> DHQ
 *   - one word -> its first two letters:             "Khuirrata"               -> KH
 * Letters only, upper case. `fallback` is used when there is nothing usable.
 */
const abbreviate = (text, fallback) => {
  // Headquarter(s), head quarter, head-quater ... are always two words, so DHQ / THQ come out whichever way it is written.
  const spelled = `${text || ""}`.replace(/head\s*-?\s*qu[a-z]*/gi, "Head Quarter");
  const words = spelled.match(/[A-Za-z]+/g) || [];
  const acronym = words.find((w) => /^[A-Z]{2,5}$/.test(w));
  if (acronym) return acronym;
  const meaningful = words.filter((w) => !SKIP.has(w.toLowerCase()));
  const use = meaningful.length ? meaningful : words;
  if (use.length >= 2) return use.slice(0, 5).map((w) => w[0]).join("").toUpperCase();
  if (use.length === 1) return use[0].slice(0, 2).toUpperCase();
  return fallback;
};

/** "THQ-KH" from the hospital name and its location. */
const derivePrefix = (hospitalName, location) =>
  `${abbreviate(hospitalName, DEFAULT_NAME_CODE)}-${abbreviate(location, DEFAULT_LOCATION_CODE)}`;

const SERIES = /^([A-Z0-9]{2,6})-([A-Z0-9]{2,6})-([A-Z]{3})-(\d{4})$/;
const LEGACY = /^P-(\d+)$/;

/** The ID of the seq-th patient of the series (1 = <prefix>-AAA-0001). */
const formatPatientId = (seq, prefix) => {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) throw new RangeError("Patient ID sequence out of range");
  let block = Math.floor((seq - 1) / PER_BLOCK);
  let letters = "";
  for (let i = 0; i < 3; i += 1) {
    letters = String.fromCharCode(65 + (block % 26)) + letters;
    block = Math.floor(block / 26);
  }
  return `${prefix}-${letters}-${`${((seq - 1) % PER_BLOCK) + 1}`.padStart(4, "0")}`;
};

/** { prefix, letters, number } of a new-style ID, or null. */
const parseSeriesId = (id) => {
  const m = SERIES.exec(`${id || ""}`.trim().toUpperCase());
  return m && Number(m[4]) ? { prefix: `${m[1]}-${m[2]}`, letters: m[3], number: Number(m[4]) } : null;
};

/** The reverse of formatPatientId (the prefix is ignored); null for any other shape. */
const parsePatientSeq = (id) => {
  const p = parseSeriesId(id);
  if (!p) return null;
  let block = 0;
  for (const c of p.letters) block = block * 26 + (c.charCodeAt(0) - 65);
  return block * PER_BLOCK + p.number;
};

/**
 * What to try, in order, to find a patient from what a person typed or a ticket's QR/barcode gave:
 * the full new ID in any case or spacing, "aaa5" / "AAA-0005" (prefix left out), "thqkhaaa0005", a legacy "P-123" or "p000123",
 * or a bare number "123". Each candidate is one exact indexed lookup.
 */
const idCandidates = (raw, prefix) => {
  const ref = `${raw || ""}`.trim().toUpperCase().replace(/\s+/g, "");
  if (!ref) return [];
  const out = [];
  const add = (v) => { if (v && !out.includes(v)) out.push(v); };
  const seriesNo = (letters, n) => (Number(n) >= 1 && Number(n) <= PER_BLOCK ? `${prefix}-${letters}-${`${Number(n)}`.padStart(4, "0")}` : null);

  if (SERIES.test(ref)) add(ref);
  // Letters + number with or without the prefix and dashes:  AAA5, AAA-0005, THQKHAAA0005, THQ-KH-AAA5
  const flat = ref.replace(/-/g, "");
  const noPrefix = flat.startsWith(prefix.replace(/-/g, "")) ? flat.slice(prefix.replace(/-/g, "").length) : flat;
  const ln = /^([A-Z]{3})(\d{1,4})$/.exec(noPrefix);
  if (ln) add(seriesNo(ln[1], ln[2]));

  // Legacy IDs, and bare numbers (new style first: the series is what the desk now prints)
  const m = /^(?:P-?)?0*(\d+)$/.exec(ref);
  if (m) {
    const bare = !/^P/.test(ref);
    if (bare) add(seriesNo("AAA", m[1]));
    add(`P-${m[1].padStart(6, "0")}`);
    if (!bare) add(seriesNo("AAA", m[1]));          // an old ticket after conversion: P-123 -> <prefix>-AAA-0123
  }
  add(ref);
  return out;
};

module.exports = { MAX_SEQ, PER_BLOCK, abbreviate, derivePrefix, formatPatientId, parseSeriesId, parsePatientSeq, idCandidates, LEGACY };
