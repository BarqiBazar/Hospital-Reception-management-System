/**
 * @module LM/Config/ReferenceRanges
 * Validation of reference ranges that depend on gender and age. Every value is entered by the Super Admin; this
 * module only checks that what was entered is well-formed and unambiguous, and picks the applicable range for a
 * patient. It contains no medical values.
 *
 * A range: { gender: "any"|"male"|"female", ageMinYears?, ageMaxYears?, low?, high?, text? }
 *   - ages are in years; the minimum is inclusive and the maximum EXCLUSIVE, so 0-12 and 12-60 do not overlap
 *   - at least one of low / high / text; low <= high
 *   - optional critical limits (numeric only): criticalLow <= low, criticalHigh >= high; a value below criticalLow or
 *     above criticalHigh is reported as CRITICAL
 *   - optional `provisional` (boolean) and `basis` (where the figures come from): a range the laboratory has not
 *     verified is shown as provisional and is never presented as clinically approved
 *   - two ranges may not both apply to the same patient (overlapping gender and age), so the choice is never ambiguous
 */
const { bad, num, str, isObj } = require("./common");

const GENDERS = ["any", "male", "female"];
const MAX_AGE = 150;

const bounds = (r) => [r.ageMinYears === undefined ? 0 : r.ageMinYears, r.ageMaxYears === undefined ? Infinity : r.ageMaxYears];
const genderOverlap = (a, b) => a.gender === "any" || b.gender === "any" || a.gender === b.gender;
const ageOverlap = (a, b) => { const [a0, a1] = bounds(a); const [b0, b1] = bounds(b); return a0 < b1 && b0 < a1; };

/** @returns the cleaned list (new objects). Throws a field-named validation error. */
const validateReferenceRanges = (value, field, { numeric }) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(field, "Reference ranges must be a list.");
  if (value.length > 40) throw bad(field, "At most 40 reference ranges per field.");
  const out = value.map((r, i) => {
    const f = `${field}[${i + 1}]`;
    if (!isObj(r)) throw bad(f, "Each reference range must be an object.");
    const gender = r.gender === undefined ? "any" : r.gender;
    if (!GENDERS.includes(gender)) throw bad(`${f}.gender`, `Gender must be one of: ${GENDERS.join(", ")}.`);
    const clean = { gender };
    for (const k of ["ageMinYears", "ageMaxYears"]) {
      if (r[k] !== undefined && r[k] !== null && r[k] !== "") {
        const n = num(r[k], `${f}.${k}`);
        if (n < 0 || n > MAX_AGE) throw bad(`${f}.${k}`, `Age must be between 0 and ${MAX_AGE} years.`);
        clean[k] = n;
      }
    }
    if (clean.ageMinYears !== undefined && clean.ageMaxYears !== undefined && clean.ageMinYears >= clean.ageMaxYears) throw bad(`${f}.ageMaxYears`, "The maximum age must be greater than the minimum age.");
    for (const k of ["low", "high"]) {
      if (r[k] !== undefined && r[k] !== null && r[k] !== "") {
        if (!numeric) throw bad(`${f}.${k}`, "Low/high values apply to numeric fields only; use the text note for other field types.");
        clean[k] = num(r[k], `${f}.${k}`);
      }
    }
    if (clean.low !== undefined && clean.high !== undefined && clean.low > clean.high) throw bad(`${f}.high`, "The high value must not be below the low value.");
    for (const k of ["criticalLow", "criticalHigh"]) {
      if (r[k] !== undefined && r[k] !== null && r[k] !== "") {
        if (!numeric) throw bad(`${f}.${k}`, "Critical limits apply to numeric fields only.");
        clean[k] = num(r[k], `${f}.${k}`);
      }
    }
    if (clean.criticalLow !== undefined && clean.low !== undefined && clean.criticalLow > clean.low) throw bad(`${f}.criticalLow`, "The critical low limit must not be above the low value.");
    if (clean.criticalHigh !== undefined && clean.high !== undefined && clean.criticalHigh < clean.high) throw bad(`${f}.criticalHigh`, "The critical high limit must not be below the high value.");
    if (clean.criticalLow !== undefined && clean.criticalHigh !== undefined && clean.criticalLow > clean.criticalHigh) throw bad(`${f}.criticalHigh`, "The critical high limit must not be below the critical low limit.");
    const text = str(r.text, `${f}.text`, { required: false, max: 200 });
    if (text) clean.text = text;
    if (r.provisional !== undefined && r.provisional !== null) {
      if (typeof r.provisional !== "boolean") throw bad(`${f}.provisional`, "provisional must be true or false.");
      if (r.provisional) clean.provisional = true;
    }
    const basis = str(r.basis, `${f}.basis`, { required: false, max: 200 });
    if (basis) clean.basis = basis;
    if (clean.low === undefined && clean.high === undefined && !clean.text) throw bad(f, "Enter a low value, a high value or a text note.");
    return clean;
  });
  for (let i = 0; i < out.length; i += 1) {
    for (let j = i + 1; j < out.length; j += 1) {
      if (genderOverlap(out[i], out[j]) && ageOverlap(out[i], out[j])) throw bad(field, `Reference ranges ${i + 1} and ${j + 1} overlap (same gender and age), so the range to apply would be ambiguous.`);
    }
  }
  return out;
};

/** The range that applies to a patient, or null. `gender` is matched case-insensitively; unknown age matches only open age ranges. */
const pickRange = (ranges, { gender, ageYears }) => {
  const g = typeof gender === "string" ? gender.trim().toLowerCase() : "";
  const hasAge = typeof ageYears === "number" && Number.isFinite(ageYears);
  return (Array.isArray(ranges) ? ranges : []).find((r) => {
    if (r.gender !== "any" && r.gender !== g) return false;
    if (!hasAge) return r.ageMinYears === undefined && r.ageMaxYears === undefined;
    const [lo, hi] = bounds(r);
    return ageYears >= lo && ageYears < hi;
  }) || null;
};

module.exports = { validateReferenceRanges, pickRange, GENDERS, MAX_AGE };
