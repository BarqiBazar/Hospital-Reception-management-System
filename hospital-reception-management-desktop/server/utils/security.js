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

// Template text such as "change-me-to-a-long-random-secret-at-least-32-chars" is long enough to pass the length check,
// but it is printed in a file shipped with every copy of the app, so it is no secret at all.
const PLACEHOLDER_SECRET = /change[-_ ]?me/i;

/** Pure: is this JWT secret strong enough? */
const jwtSecretStrength = (secret) => {
  const s = (secret || "").trim();
  if (!s) return { ok: false, reason: "missing" };
  if (s.length < 32) return { ok: false, reason: "too-short" };
  if (WEAK_SECRETS.has(s.toLowerCase()) || PLACEHOLDER_SECRET.test(s)) return { ok: false, reason: "well-known" };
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

// The SERVER host (loopback + the server machine's own LAN IPs) is NEVER rate-limited or locked —
// a fat-fingered password on the server desk must never lock the admin (and therefore the whole
// hospital) out. Resolved lazily to avoid any module load-order coupling.
let _sysState = null;
const isServerHost = (ip) => {
  try { _sysState = _sysState || require("./systemState"); return _sysState.isProtectedIp(ip); }
  catch (e) { return false; }
};

/**
 * createLoginLimiter({ windowMs, maxAttempts, maxFailures, lockMs }) — Express middleware for the
 * login routes. Counts requests + failed logins (HTTP 401) per client IP; after `maxFailures` failures
 * it returns 429 until the lock expires OR the user confirms an unlock. In-memory (resets on
 * restart), appropriate for a single LAN server. The server host itself is exempt entirely.
 *
 * The returned middleware also exposes:
 *   .unlock(ip)   — clear the lock + failure streak for one IP (used by the /login/unlock route),
 *   .lockInfo(ip) — { locked, retryAfterSec } for that IP.
 */
const createLoginLimiter = (opts = {}) => {
  const windowMs = opts.windowMs || 10 * 60 * 1000;   // 10 minutes
  const maxAttempts = opts.maxAttempts || 40;          // hard cap on requests/window (kept above maxFailures)
  const maxFailures = opts.maxFailures || 8;           // failed logins before lockout — "8 chances"
  const lockMs = opts.lockMs || 15 * 60 * 1000;        // 15 minute lockout
  const store = new Map();
  const keyOf = (ip) => (ip || "unknown").toString();
  const lockPayload = (e, now) => ({
    locked: true,
    retryAfterSec: Math.max(0, Math.ceil((e.lockUntil - now) / 1000)),
    canUnlock: true, // can be lifted immediately with a confirmation (see /login/unlock)
    message: `Too many login attempts. Confirm to unlock now, or wait ${Math.ceil((e.lockUntil - now) / 60000)} minute(s).`,
  });

  const middleware = (req, res, next) => {
    const now = Date.now();
    const ip = keyOf(req._deviceIp || req.ip || req.socket?.remoteAddress);

    // The server host can never be locked out.
    if (isServerHost(ip)) return next();

    let e = store.get(ip);
    if (!e) { e = { attempts: [], failures: [], lockUntil: 0 }; store.set(ip, e); }

    if (isLocked(e, now)) {
      logWarning(`[Security] Login blocked for ${ip} (locked, ${Math.ceil((e.lockUntil - now) / 1000)}s left).`);
      return res.status(429).json(lockPayload(e, now));
    }

    e.attempts = pruneWindow(e.attempts, now, windowMs);
    e.failures = pruneWindow(e.failures, now, windowMs);
    e.attempts.push(now);
    if (e.attempts.length > maxAttempts) {
      e.lockUntil = now + lockMs;
      logWarning(`[Security] Login rate cap hit for ${ip}; locked ${lockMs / 60000} min.`);
      return res.status(429).json(lockPayload(e, now));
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
  // Clear a lock + failure streak for one IP (confirmed unlock).
  middleware.unlock = (ip) => {
    const e = store.get(keyOf(ip));
    if (e) { e.failures = []; e.attempts = []; e.lockUntil = 0; }
    return true;
  };
  // Current lock state for one IP.
  middleware.lockInfo = (ip) => {
    const now = Date.now();
    const e = store.get(keyOf(ip));
    return isLocked(e, now) ? lockPayload(e, now) : { locked: false };
  };
  return middleware;
};

// ---------------------------------------------------------------- startup audit
/** Warn loudly if the seeded Super Admin still uses the default password. */
const runStartupAudit = async () => {
  try {
    const { dbAdmin } = require("../db/config");
    // A hospital normally has one administrator. Registration used to be open to the network, so name them all.
    const everyone = await dbAdmin.query("admin/byEmail", { include_docs: true });
    if (everyone.rows.length > 1) {
      logWarning(`[Security] ${everyone.rows.length} administrator accounts exist: ${everyone.rows.map((r) => r.doc?.email).join(", ")}`);
      logWarning("[Security] Check that you know every one of them.");
    }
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
