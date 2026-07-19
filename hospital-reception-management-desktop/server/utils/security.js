/**
 * Security hardening for the HRMS API:
 *   - a strong JWT secret (auto-generated + persisted if missing/weak),
 *   - HTTP security headers,
 *   - a login rate-limiter with failed-attempt lockout (in-memory, no external dependency),
 *   - a startup security audit (warns about default credentials).
 *
 * Pure helpers (jwtSecretStrength, pruneWindow, isLocked) are exported for unit testing.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { logError, logInfo, logWarning } = require("./logger");
const { appDataBase } = require("./paths");

// ---------------------------------------------------------------- JWT secret
const WEAK_SECRETS = new Set([
  "", "secret", "changeme", "change_me", "your_jwt_secret", "jwt_secret", "mysecret",
  "supersecret", "password", "hrms", "test", "dev", "development",
]);

/** Pure: is this JWT secret strong enough? */
const jwtSecretStrength = (secret) => {
  const s = (secret || "").trim();
  if (!s) return { ok: false, reason: "missing" };
  if (s.length < 32) return { ok: false, reason: "too-short" };
  if (WEAK_SECRETS.has(s.toLowerCase())) return { ok: false, reason: "well-known" };
  return { ok: true, reason: "ok" };
};

const SECRET_FILE = path.join(appDataBase, "jwt.secret");

/**
 * Ensure process.env.JWT_SECRET is a strong secret. Precedence:
 *   1) a strong value already in the environment (from .env) — kept as-is,
 *   2) a previously generated secret in the writable app-data file,
 *   3) a freshly generated 48-byte random secret, persisted for stability across restarts.
 * Replacing a weak/missing secret invalidates existing tokens (users simply log in again).
 */
const ensureJwtSecret = () => {
  const envStrength = jwtSecretStrength(process.env.JWT_SECRET);
  if (envStrength.ok) return { source: "env", generated: false };

  try {
    if (fs.existsSync(SECRET_FILE)) {
      const fromFile = fs.readFileSync(SECRET_FILE, "utf8").trim();
      if (jwtSecretStrength(fromFile).ok) {
        process.env.JWT_SECRET = fromFile;
        logInfo("[Security] Using persisted JWT secret from app-data.");
        return { source: "file", generated: false };
      }
    }
  } catch (e) { /* fall through to generate */ }

  const fresh = crypto.randomBytes(48).toString("hex");
  process.env.JWT_SECRET = fresh;
  try {
    fs.writeFileSync(SECRET_FILE, fresh, { mode: 0o600 });
    logWarning(`[Security] Generated a new strong JWT secret (${envStrength.reason}). Existing sessions must log in again.`);
  } catch (e) {
    logWarning(`[Security] Generated a strong JWT secret in memory (could not persist: ${e.message}). It will change on restart.`);
  }
  return { source: "generated", generated: true };
};

// ---------------------------------------------------------------- security headers
const securityHeaders = (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-XSS-Protection", "0");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  next();
};

// ---------------------------------------------------------------- login rate-limiter
/** Pure: keep only timestamps within the window. */
const pruneWindow = (times, now, windowMs) => (times || []).filter((t) => now - t < windowMs);

/** Pure: is this entry currently locked out? */
const isLocked = (entry, now) => !!entry && !!entry.lockUntil && entry.lockUntil > now;

/**
 * createLoginLimiter({ windowMs, maxAttempts, maxFailures, lockMs }) — Express middleware for the
 * login routes. Counts requests + failed logins (HTTP 401) per client IP; after too many, returns
 * 429 until the lock expires. In-memory (resets on restart), which is appropriate for a single LAN
 * server and needs no external store.
 */
const createLoginLimiter = (opts = {}) => {
  const windowMs = opts.windowMs || 10 * 60 * 1000;   // 10 minutes
  const maxAttempts = opts.maxAttempts || 30;          // hard cap on requests/window
  const maxFailures = opts.maxFailures || 8;           // failed logins before lockout
  const lockMs = opts.lockMs || 15 * 60 * 1000;        // 15 minute lockout
  const store = new Map();

  const middleware = (req, res, next) => {
    const now = Date.now();
    const ip = (req._deviceIp || req.ip || req.socket?.remoteAddress || "unknown").toString();
    let e = store.get(ip);
    if (!e) { e = { attempts: [], failures: [], lockUntil: 0 }; store.set(ip, e); }

    if (isLocked(e, now)) {
      const mins = Math.ceil((e.lockUntil - now) / 60000);
      logWarning(`[Security] Login blocked for ${ip} (locked ${mins} more min).`);
      return res.status(429).json({ message: `Too many login attempts. Try again in about ${mins} minute(s).` });
    }

    e.attempts = pruneWindow(e.attempts, now, windowMs);
    e.failures = pruneWindow(e.failures, now, windowMs);
    e.attempts.push(now);
    if (e.attempts.length > maxAttempts) {
      e.lockUntil = now + lockMs;
      logWarning(`[Security] Login rate cap hit for ${ip}; locked ${lockMs / 60000} min.`);
      return res.status(429).json({ message: `Too many login attempts. Try again in about ${lockMs / 60000} minute(s).` });
    }

    // Count a failure once the response is known (401 = bad credentials).
    res.on("finish", () => {
      if (res.statusCode === 401) {
        const t = Date.now();
        e.failures = pruneWindow(e.failures, t, windowMs);
        e.failures.push(t);
        if (e.failures.length >= maxFailures) {
          e.lockUntil = t + lockMs;
          logWarning(`[Security] ${ip} locked out after ${e.failures.length} failed logins.`);
        }
      } else if (res.statusCode >= 200 && res.statusCode < 300) {
        e.failures = []; // successful login clears the failure streak
      }
    });

    next();
  };
  middleware._store = store; // exposed for tests
  return middleware;
};

// ---------------------------------------------------------------- startup audit
/** Warn loudly if the seeded Super Admin still uses the default password. */
const runStartupAudit = async () => {
  try {
    const { dbAdmin } = require("../db/config");
    const res = await dbAdmin.query("admin/byEmail", { key: "admin@hospital.test", include_docs: true });
    const admin = res.rows[0]?.doc;
    if (admin && admin.password) {
      const stillDefault = await bcrypt.compare("Admin@123", admin.password);
      if (stillDefault) {
        logWarning("=".repeat(70));
        logWarning("[Security] The Super Admin still uses the DEFAULT password (Admin@123).");
        logWarning("[Security] Change it now: log in -> account menu -> Change password.");
        logWarning("=".repeat(70));
      }
    }
  } catch (e) { /* non-fatal */ }
};

module.exports = {
  jwtSecretStrength, ensureJwtSecret,
  securityHeaders,
  createLoginLimiter, pruneWindow, isLocked,
  runStartupAudit,
};
