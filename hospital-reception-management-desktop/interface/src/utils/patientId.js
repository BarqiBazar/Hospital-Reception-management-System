/**
 * Patient IDs on screen: new patients are THQ-KH-AAA-0001, earlier ones keep P-000001.
 * MIRROR of server/utils/patientId.js (the server owns the rules; screens that filter what is already loaded
 * need the same text matching). A parity test (test/patientIdParity.test.js) runs both on the same input.
 */
const SERIES = /^THQ-KH-([A-Z]{3})-(\d{4})$/i;
const LEGACY = /^P-(\d+)$/i;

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
  const m = SERIES.exec(`${id || ""}`.trim());
  if (!m || !Number(m[2])) return `${id || ""}`.toLowerCase();
  const letters = m[1].toLowerCase();
  return `${letters}-${m[2]} ${letters}${m[2]} ${Number(m[2])}`;
};

/** The number a person reads at the end of an ID: 5 for both P-000005 and THQ-KH-AAA-0005; null otherwise. */
const idNumber = (id) => {
  const ref = `${id || ""}`.trim();
  const series = SERIES.exec(ref);
  if (series) return Number(series[2]) || null;
  const old = LEGACY.exec(ref);
  return old ? Number(old[1]) : null;
};

/** Does this search text name a patient ID (and not, say, an order number like T-12-2026)? */
const isPatientIdQuery = (q) => {
  const s = `${q || ""}`.trim();
  return /^(p-|thq)/i.test(s) || /^[a-z]{3}[\s-]?\d{1,4}$/i.test(s);
};

/** Every way a person may type this ID, for a dropdown that filters its own options by "contains". */
const idAliases = (id) => {
  const ref = `${id || ""}`.trim().toLowerCase();
  const series = SERIES.exec(ref);
  if (series) {
    const [, letters, padded] = series;
    const n = Number(padded);
    return [ref, ref.replace(/-/g, ""), `${letters}-${padded}`, `${letters}${padded}`, `${letters}-${n}`, `${letters}${n}`].join(" ");
  }
  const old = LEGACY.exec(ref);
  return old ? [ref, `p${old[1]}`, `p-${Number(old[1])}`, `p${Number(old[1])}`].join(" ") : ref;
};

export { foldIdQuery, idSearchText, idNumber, isPatientIdQuery, idAliases };
