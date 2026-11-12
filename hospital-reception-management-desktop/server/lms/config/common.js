/**
 * @module LMS/Config/Common
 * Small validation helpers shared by the laboratory configuration services. Every failure is an LmsError 400
 * `LMS_VALIDATION` naming the field, so the screen can point at the offending input.
 */
const { LmsError } = require("../common/errors");

const CODE_RE = /^[A-Z0-9][A-Z0-9_.-]{0,31}$/;

const bad = (field, message) => new LmsError("LMS_VALIDATION", message, 400, { field });

/** Codes are stored upper-case, so "abc" and "ABC" are the same code. */
const normalizeCode = (value, field = "code") => {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!CODE_RE.test(code)) throw bad(field, "A code is 1-32 characters: letters, digits, dash, underscore or dot, starting with a letter or digit.");
  return code;
};

const str = (value, field, { min = 1, max = 200, required = true } = {}) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw bad(field, `${field} is required.`);
    return "";
  }
  if (typeof value !== "string") throw bad(field, `${field} must be text.`);
  const t = value.trim();
  if (required && t.length < min) throw bad(field, `${field} is required.`);
  if (t.length > max) throw bad(field, `${field} must be at most ${max} characters.`);
  return t;
};

const bool = (value, field, dflt) => {
  if (value === undefined) return dflt;
  if (typeof value !== "boolean") throw bad(field, `${field} must be true or false.`);
  return value;
};

const int = (value, field, { min, max }) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw bad(field, `${field} must be a whole number from ${min} to ${max}.`);
  return value;
};

const num = (value, field) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw bad(field, `${field} must be a number.`);
  return value;
};

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The document header every configuration document shares. */
const head = ({ id, type, hospitalId, nowIso, user }) => ({
  _id: id, type, schemaVersion: 1, hospitalId,
  lmsCreatedAt: nowIso, lmsUpdatedAt: nowIso,
  lmsCreatedBy: user ? { id: user._id || "", name: String(user.name || user.username || "").slice(0, 100) } : null,
});

const touch = (doc, { nowIso, user }) => {
  doc.lmsUpdatedAt = nowIso;
  doc.lmsUpdatedBy = user ? { id: user._id || "", name: String(user.name || user.username || "").slice(0, 100) } : null;
  return doc;
};

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

module.exports = { CODE_RE, bad, normalizeCode, str, bool, int, num, isObj, head, touch, sameJson };
