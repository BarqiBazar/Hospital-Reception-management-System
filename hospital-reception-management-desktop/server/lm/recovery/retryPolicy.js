/**
 * @module LM/Recovery/RetryPolicy
 * Which failures are TEMPORARY (worth retrying) and how long to wait. Pure, no I/O.
 *
 * Retried: network interruptions, timeouts, temporary database / file-system errors (busy, locked, unavailable).
 * Never retried: anything the LM code raises on purpose (LmError: validation, permissions, invalid sample type,
 * medical result validation, missing manual approval, stale data...). Unknown programming errors are not retried.
 */
const { LmError } = require("../common/errors");

/** Delays before retry 1..4 (milliseconds). After the last one the operation is declared unresolved. */
const BACKOFF_MS = [5000, 15000, 45000, 120000];
const MAX_RETRIES = BACKOFF_MS.length;
const JITTER = 0.2;                       // +/- 20 %

const NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "ETIMEDOUT", "ESOCKETTIMEDOUT", "EPIPE", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);
const FS_TEMPORARY_CODES = new Set(["EBUSY", "EAGAIN", "EMFILE", "ENFILE", "EPERM"]);   // EPERM/EBUSY: Windows file locked by antivirus/indexer
const TEMPORARY_LM_CODES = new Set(["LMS_DB_UNAVAILABLE", "LMS_TEMPORARY"]);
const TEMPORARY_HTTP = new Set([408, 425, 429, 500, 502, 503, 504]);
const TEMPORARY_MESSAGE = /(timeout|timed out|database is not open|ECONNRESET|ETIMEDOUT|temporarily unavailable|EBUSY|resource busy|socket hang up|LEVEL_DATABASE_NOT_OPEN)/i;

const isTemporary = (err) => {
  if (!err) return false;
  if (err instanceof LmError) return TEMPORARY_LM_CODES.has(err.code);
  if (err.code && (NETWORK_CODES.has(err.code) || FS_TEMPORARY_CODES.has(err.code))) return true;
  if (err.temporary === true) return true;
  const status = Number(err.status || err.statusCode);
  if (status === 401 || status === 403 || status === 404 || status === 409 || status === 400 || status === 422) return false;
  if (TEMPORARY_HTTP.has(status)) return true;
  if (err.name === "TimeoutError" || err.name === "AbortError") return true;
  return typeof err.message === "string" && TEMPORARY_MESSAGE.test(err.message);
};

/** Delay before the retry that follows `retryCount` earlier retries (0 -> 5 s, 1 -> 15 s, 2 -> 45 s, 3 -> 2 min), or null when exhausted. */
const delayFor = (retryCount, random = Math.random) => {
  if (retryCount < 0 || retryCount >= MAX_RETRIES) return null;
  const base = BACKOFF_MS[retryCount];
  const spread = (random() * 2 - 1) * JITTER;
  return Math.round(base * (1 + spread));
};

/** A technical, patient-free description of an error for the journal. */
const describeError = (err) => ({
  code: String((err && (err.code || err.name)) || "ERROR").slice(0, 60),
  message: String((err && err.message) || err || "").replace(/\s+/g, " ").slice(0, 300),
  temporary: isTemporary(err),
});

module.exports = { isTemporary, delayFor, describeError, BACKOFF_MS, MAX_RETRIES, JITTER };
