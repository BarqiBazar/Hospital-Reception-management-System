/**
 * Pure helpers for the result-entry screens (no React, no network). No medical values: only wording, formatting
 * and small decisions about what to show.
 */
import { fmtDateTime } from "./labFormat.js";

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The current month in UTC as YYYY-MM: the basis HMS uses to number tokens. */
export const currentMonthUtc = (now = new Date()) => `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

/** A token search needs all three parts. Returns { ok, errors: { token, desk, month } } with a message per missing/invalid part. */
export const validateTokenInputs = ({ token, desk, month } = {}) => {
  const errors = {};
  if (!`${token || ""}`.trim()) errors.token = "Enter the token number.";
  else if (!/^[A-Za-z0-9-]{1,20}$/.test(`${token}`.trim())) errors.token = "Use letters, digits and dashes only.";
  if (!`${desk || ""}`.trim()) errors.desk = "Choose the desk the token was issued at.";
  if (!`${month || ""}`.trim()) errors.month = "Enter the month as year-month, e.g. 2026-11.";
  else if (!MONTH_RE.test(`${month}`.trim())) errors.month = "The month must look like 2026-11 (year-month).";
  return { ok: Object.keys(errors).length === 0, errors };
};

/** Server messages (errors, warnings, notices) grouped per field code, for showing them under each input. */
const OUTCOME_FLAG = { below: ["L", false], above: ["H", false], critical_below: ["L", true], critical_above: ["H", true], within: ["N", false] };
/** Flag of one evaluation from the server: H (above range), L (below), Normal, or CRITICAL H / CRITICAL L. null = no flag (no applicable configured range). */
export const flagOf = (e) => {
  if (!e) return null;
  const [flag, critical] = e.flag ? [e.flag, !!e.critical] : (OUTCOME_FLAG[e.outcome] || [null, false]);
  return flag ? { flag, critical, text: critical ? `CRITICAL ${flag}` : flag === "N" ? "Normal" : flag } : null;
};

export const groupMessages = ({ errors = [], warnings = [], notices = [], evaluations = [] } = {}) => {
  const out = {};
  const slot = (code) => (out[code] = out[code] || { errors: [], warnings: [], notices: [] });
  const add = (kind, list) => { for (const m of list) { if (!m.fieldCode) continue; slot(m.fieldCode)[kind].push(m.message); } };
  // A missing REQUIRED value is not an error to flash in red while the technician is still typing: it is remembered as `missing` and the
  // screen asks for it kindly (see missingRequired). Real problems (a wrong format, too many decimals) stay in `errors`.
  for (const m of errors) if (m.fieldCode && m.kind === "required") slot(m.fieldCode).missing = true;
  errors = errors.filter((m) => m.kind !== "required");
  add("errors", errors); add("warnings", warnings); add("notices", notices);
  // The flag follows the latest server evaluation, so it updates with every change of the value.
  for (const e of evaluations) { const f = flagOf(e); if (f && e.fieldCode) (out[e.fieldCode] = out[e.fieldCode] || { errors: [], warnings: [], notices: [] }).flag = f; }
  return out;
};

/** The codes of the required fields that are still empty (in form order) and how many real, red-worthy problems there are. */
export const missingRequired = (messages, fields = []) => fields.map((f) => f.code).filter((c) => messages && messages[c] && messages[c].missing);
export const realProblemCount = (messages) => Object.values(messages || {}).reduce((n, m) => n + (m.errors || []).length, 0);

export const RESULT_STATUS = {
  none: { label: "Not started", severity: "secondary" },
  draft: { label: "Draft", severity: "warning" },
  correcting: { label: "Correction in progress", severity: "warning" },
  submitted: { label: "Submitted", severity: "success" },
};

/** Compare two value maps ignoring empty entries (so an untouched empty box is not a change). */
export const normalizeValues = (values) => {
  const out = {};
  for (const [k, v] of Object.entries(values || {})) {
    if (v === null || v === undefined) continue;
    if (typeof v === "string") { const t = v.trim(); if (t) out[k] = t; continue; }
    if (Array.isArray(v)) { if (v.length) out[k] = v; continue; }
    out[k] = v;
  }
  return out;
};
export const valuesEqual = (a, b) => JSON.stringify(normalizeValues(a)) === JSON.stringify(normalizeValues(b));
export const isDirty = (saved, current) => !valuesEqual(saved, current);

/** Fields whose value differs between two value maps (for the correction review). */
export const changedFields = (before, after, labels = {}) => {
  const a = normalizeValues(before); const b = normalizeValues(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort()
    .map((code) => ({ code, label: labels[code] || code, from: a[code] === undefined ? "(empty)" : [].concat(a[code]).join(", "), to: b[code] === undefined ? "(empty)" : [].concat(b[code]).join(", ") }));
};

// ---- quick entry: defaults, typed "Other" values and moving between fields --------------------------------------------------

const hasValue = (v) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0);

/**
 * The pre-selected values for a NEW result: only fields of THIS form (the ordered attributes) whose test settings carry a
 * `defaultValue`. Nothing is invented here: a default exists only because the Super Admin configured it for that test.
 */
export const defaultsFor = (fields = [], fieldConfig = {}) => {
  const out = {};
  for (const f of fields) { const d = fieldConfig?.[f.code]?.defaultValue; if (typeof d === "string" && d) out[f.code] = d; }
  return out;
};

/** True while a field still shows its configured default (so the screen can say "pre-selected"). */
export const isDefaultValue = (cfg, value) => !!cfg && typeof cfg.defaultValue === "string" && cfg.defaultValue !== "" && value === cfg.defaultValue;

/** Fields that still hold their pre-selected default, for the review before submitting ("confirm you observed these"). */
export const unchangedDefaults = (fields = [], fieldConfig = {}, values = {}, labels = {}) => fields
  .filter((f) => isDefaultValue(fieldConfig?.[f.code], values?.[f.code]))
  .map((f) => ({ code: f.code, label: labels[f.code] || fieldConfig?.[f.code]?.label || f.label || f.code, value: values[f.code] }));

/** True when a dropdown value is not one of the listed options (a typed "Other" result). */
export const isCustomValue = (cfg, value) => hasValue(value) && typeof value === "string" && !((cfg?.options) || []).includes(value);

/** The code of the field to move to from `code`: the next one (or the previous one with `back`), or null at either end. */
export const adjacentFieldCode = (codes = [], code, back = false) => {
  const i = codes.indexOf(code);
  if (i < 0) return null;
  const j = back ? i - 1 : i + 1;
  return j >= 0 && j < codes.length ? codes[j] : null;
};

/** The first field (in form order) that is still empty: where the cursor starts. null when everything is filled. */
export const firstEmptyFieldCode = (fields = [], values = {}) => (fields.find((f) => !hasValue(values?.[f.code])) || {}).code || null;

/** What the main button of a line should say, and whether it can be pressed. */
export const lineAction = (line, can = {}) => {
  const s = line.resultStatus;
  if (s === "submitted") return { label: "View result", enabled: true };
  if (s === "correcting") return { label: can.correctResults ? "Continue correction" : "View result", enabled: true };
  if (s === "draft") return { label: can.enterResults ? "Continue draft" : "View draft", enabled: true };
  if (!line.ready) return { label: "Enter result", enabled: false, why: "Every required sample must be received first." };
  return can.enterResults ? { label: "Enter result", enabled: true } : { label: "Enter result", enabled: false, why: "You do not have permission to enter results." };
};

/** The review shown before submitting: how many deviations and notices, in neutral words. */
export const submitReview = ({ warnings = [], notices = [] } = {}) => ({
  warningCount: warnings.length, noticeCount: notices.length,
  summary: warnings.length
    ? `${warnings.length} value${warnings.length === 1 ? " is" : "s are"} outside the reference range. This is information for the report, not a diagnosis.`
    : "No value is outside its reference range.",
});

export const fmtTime = (iso) => fmtDateTime(iso, "");