/**
 * @module LM/Results/Validator
 *
 * Validation of a result against the configuration it was entered for (the pinned template structure and the
 * pinned test settings). Pure functions: no database, no clock. The server is the single source of truth: the screens
 * ask it (`/check`) instead of re-implementing the rules.
 *
 *   structural problems  (unknown field, impossible JSON type)       -> refuse even a DRAFT
 *   errors               (required, format, precision)                -> block SUBMISSION; a missing required value carries kind "required"
 *                                                                        so the screen can ask for it kindly instead of flashing a red error
 *                                                                        (there are NO configurable lowest/highest allowed values any more)
 *   warnings             (outside a reference range)                  -> NEVER block; neutral wording, no diagnosis
 *   notices              (a range exists but cannot be applied)       -> information only
 *
 * Numeric values are kept exactly as typed (strings), so "5.20" stays "5.20". Precision is checked on the typed
 * text, never on a float. Reference ranges depend on the patient's gender and age (see config/referenceRanges).
 */
const { pickRange } = require("../config/referenceRanges");

const INT_RE = /^[+-]?\d+$/;
const DEC_RE = /^[+-]?\d+(\.\d+)?$/;
const NUMERIC_TYPES = ["numeric", "decimal", "percentage"];
const MAX_CUSTOM = 100;   // a typed value for a dropdown that allows one (same limit as a listed option)

const isEmpty = (v) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
const decimalsOf = (s) => (s.split(".")[1] || "").length;
const labelOf = (field, cfg) => (cfg && cfg.label) || field.label || field.code;

/** A neutral text for a reference range, e.g. "male, 0-18 y: 1 - 2". */
const rangeLabel = (r) => {
  const who = [r.gender && r.gender !== "any" ? r.gender : null, r.ageMinYears !== undefined || r.ageMaxYears !== undefined ? `${r.ageMinYears === undefined ? 0 : r.ageMinYears}-${r.ageMaxYears === undefined ? "up" : r.ageMaxYears} y` : null].filter(Boolean).join(", ");
  const val = r.low !== undefined && r.high !== undefined ? `${r.low} - ${r.high}` : r.low !== undefined ? `>= ${r.low}` : r.high !== undefined ? `<= ${r.high}` : "";
  return `${who ? `${who}: ` : ""}${[val, r.text].filter(Boolean).join(" ")}${r.provisional ? " (provisional)" : ""}`.trim();
};

/** Structural check: what is not even shaped like a value for that field. Returns [{fieldCode, message}]. */
const structuralProblems = (fields, values) => {
  if (values === null || typeof values !== "object" || Array.isArray(values)) return [{ fieldCode: null, message: "Values must be an object keyed by field code." }];
  const byCode = new Map(fields.map((f) => [f.code, f]));
  const out = [];
  for (const [code, v] of Object.entries(values)) {
    const f = byCode.get(code);
    if (!f) { out.push({ fieldCode: code, message: `The form has no field ${code}.` }); continue; }
    if (v === null || v === undefined) continue;
    const t = f.type;
    const okType = NUMERIC_TYPES.includes(t) ? (typeof v === "string" || (typeof v === "number" && Number.isFinite(v)))
      : t === "multiselect" ? (Array.isArray(v) && v.every((x) => typeof x === "string"))
        : typeof v === "string";
    if (!okType) out.push({ fieldCode: code, message: `${f.label || code}: the value has the wrong kind of data for a ${t} field.` });
    if (typeof v === "string" && v.length > 5000) out.push({ fieldCode: code, message: `${f.label || code}: the value is too long.` });
    if (Array.isArray(v) && v.length > 100) out.push({ fieldCode: code, message: `${f.label || code}: too many selections.` });
  }
  return out;
};

/** Trim strings, turn numbers into text, drop empty values. */
const normalize = (fields, values) => {
  const out = {};
  for (const f of fields) {
    let v = values[f.code];
    if (typeof v === "number") v = String(v);
    if (typeof v === "string") v = v.trim();
    if (Array.isArray(v)) v = v.map((x) => x.trim()).filter(Boolean);
    if (isEmpty(v)) continue;
    out[f.code] = v;
  }
  return out;
};

/**
 * @param {object} p
 * @param {Array}  p.fields        template fields (code, label, type, required)
 * @param {object} p.fieldConfig   test-specific settings by field code
 * @param {object} p.values        the entered values
 * @param {{age?:number|null, gender?:string}} [p.patient]  basis for reference ranges
 * @returns {{values, errors, warnings, notices, evaluations}}
 */
const evaluate = ({ fields, fieldConfig = {}, values, patient = {} }) => {
  const clean = normalize(fields, values);
  const errors = []; const warnings = []; const notices = []; const evaluations = [];
  const ageYears = typeof patient.age === "number" && Number.isFinite(patient.age) ? patient.age : (patient.age !== null && patient.age !== undefined && patient.age !== "" && Number.isFinite(Number(patient.age)) ? Number(patient.age) : undefined);
  const gender = typeof patient.gender === "string" ? patient.gender.trim().toLowerCase() : "";

  for (const f of fields) {
    const cfg = fieldConfig[f.code] || {};
    const label = labelOf(f, cfg);
    const v = clean[f.code];
    const err = (message, kind) => errors.push({ fieldCode: f.code, label, message, ...(kind ? { kind } : {}) });
    if (v === undefined) { if (f.required) err("This field is required.", "required"); continue; }

    if (NUMERIC_TYPES.includes(f.type)) {
      if (f.type === "numeric") {
        if (!INT_RE.test(v)) { err("Enter a whole number."); continue; }
      } else {
        if (!DEC_RE.test(v)) { err("Enter a number (digits with an optional decimal point)."); continue; }
        if (typeof cfg.precision === "number" && decimalsOf(v) > cfg.precision) { err(`Use at most ${cfg.precision} decimal place${cfg.precision === 1 ? "" : "s"}.`); continue; }
      }
      const n = Number(v);
      // No hard limits: only what is impossible by definition is mentioned, and even that never blocks the entry.
      if (f.type === "percentage" && (n < 0 || n > 100)) warnings.push({ fieldCode: f.code, label, kind: "unusual_percentage", value: v, message: "A percentage is normally between 0 and 100. Please check the value." });

      const ranges = cfg.referenceRanges || [];
      if (!ranges.length) { evaluations.push({ fieldCode: f.code, outcome: "no_range" }); continue; }
      const r = pickRange(ranges, { gender, ageYears });
      if (!r) {
        const needsDetails = (ageYears === undefined || !gender) && ranges.some((x) => x.gender !== "any" || x.ageMinYears !== undefined || x.ageMaxYears !== undefined);
        evaluations.push({ fieldCode: f.code, outcome: needsDetails ? "needs_patient_details" : "no_applicable_range" });
        notices.push({ fieldCode: f.code, label, kind: needsDetails ? "needs_patient_details" : "no_applicable_range",
          message: needsDetails ? "Reference ranges depend on the patient's age and gender, which are not available, so this value was not compared." : "No reference range applies to this patient's age and gender." });
        continue;
      }
      const critBelow = r.criticalLow !== undefined && n < r.criticalLow; const critAbove = r.criticalHigh !== undefined && n > r.criticalHigh;
      if (critBelow || critAbove) {
        // Critical results are reported prominently but, like every range deviation, never block the entry.
        const kind = critBelow ? "critical_below" : "critical_above";
        evaluations.push({ fieldCode: f.code, outcome: kind, flag: critBelow ? "L" : "H", critical: true, range: rangeLabel(r) });
        warnings.push({ fieldCode: f.code, label, kind, value: v, range: rangeLabel(r), critical: true, message: `CRITICAL value (${critBelow ? "below" : "above"} the critical limit ${critBelow ? r.criticalLow : r.criticalHigh}). Confirm the value and follow the laboratory's critical-result procedure. Reference: ${rangeLabel(r)}.` });
        continue;
      }
      if (r.low === undefined && r.high === undefined) { evaluations.push({ fieldCode: f.code, outcome: "no_numeric_range", range: rangeLabel(r) }); continue; }
      const below = r.low !== undefined && n < r.low; const above = r.high !== undefined && n > r.high;
      if (below || above) {
        const kind = below ? "below" : "above";
        evaluations.push({ fieldCode: f.code, outcome: kind, flag: below ? "L" : "H", range: rangeLabel(r) });
        warnings.push({ fieldCode: f.code, label, kind, value: v, range: rangeLabel(r), message: `Outside the reference range (${kind}). Reference: ${rangeLabel(r)}.` });
      } else {
        evaluations.push({ fieldCode: f.code, outcome: "within", flag: "N", range: rangeLabel(r) });
      }
      continue;
    }

    if (f.type === "text") {
      if (cfg.maxLength !== undefined && v.length > cfg.maxLength) err(`Use at most ${cfg.maxLength} characters.`);
    } else if (f.type === "dropdown") {
      if ((cfg.options || []).includes(v)) { /* a listed option */ }
      else if (cfg.allowCustom) {
        // The test allows a typed result ("Other"): kept exactly as typed, but bounded and free of control characters.
        if (v.length > MAX_CUSTOM) err(`Use at most ${MAX_CUSTOM} characters.`);
        else if (/[\u0000-\u001f\u007f]/.test(v)) err("The value contains characters that are not allowed.");
      } else err("Choose one of the listed options.");
    } else if (f.type === "multiselect") {
      const opts = cfg.options || [];
      if (!v.every((x) => opts.includes(x))) err("Choose only listed options.");
      else if (new Set(v).size !== v.length) err("An option is chosen twice.");
    } else if (f.type === "posneg") {
      if (v !== "positive" && v !== "negative") err("Choose positive or negative.");
    }
  }
  return { values: clean, errors, warnings, notices, evaluations };
};

/**
 * The flag of one stored evaluation, derived ONLY from the comparison the validator already made against the configured range
 * and critical limits: H (above), L (below), N (normal / within range). `critical` marks a configured critical limit. Evaluations
 * stored before flags existed are read through their `outcome`. No range / no applicable range / non-numeric = no flag (null).
 */
const OUTCOME_FLAG = { below: ["L", false], above: ["H", false], critical_below: ["L", true], critical_above: ["H", true], within: ["N", false] };
const flagOf = (e) => {
  if (!e) return null;
  const [flag, critical] = e.flag ? [e.flag, !!e.critical] : (OUTCOME_FLAG[e.outcome] || [null, false]);
  return flag ? { flag, critical, text: critical ? `CRITICAL ${flag}` : flag === "N" ? "Normal" : flag } : null;
};

module.exports = { flagOf, evaluate, structuralProblems, normalize, rangeLabel, isEmpty, NUMERIC_TYPES };
