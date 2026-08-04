require("dotenv").config();
const jwt = require("jsonwebtoken");
const { logError, logWarning, logInfo } = require("../utils/logger");
const { resolveAdminFromToken } = require("../controllers/admin.controller");
const { resolveStaffFromToken } = require("../controllers/staff.controller");

/**
 * AUTHENTICATION — resolved IN-PROCESS.
 *
 * This used to `axios.get` the server's own /admin/validate or /staff/validate on EVERY authenticated
 * request. That put a second full HTTP round trip (with a 10s timeout) in front of every query, and —
 * worse — those loopback calls competed for sockets with the very requests that triggered them. Under
 * ordinary use (two desks, open SSE event streams, a report running) the self-call could stall, and a
 * stall was reported as 401: the user was thrown back to the login screen mid-session, and every
 * screen felt slow for no visible reason.
 *
 * The validation logic itself is unchanged — it is simply called directly instead of over HTTP.
 */

// Collapses the burst of parallel calls one screen makes (a page load fires several endpoints at once)
// into a single account lookup. Deliberately short: a revoked token or a permissions change must still
// take effect within a couple of seconds, which is what the 401-on-change behaviour depends on.
const TOKEN_CACHE_TTL_MS = 3000;
const tokenCache = new Map(); // token -> { at, result }

const resolveToken = async (token, role) => {
  const hit = tokenCache.get(token);
  if (hit && Date.now() - hit.at < TOKEN_CACHE_TTL_MS) return hit.result;

  const result = role === "admin"
    ? await resolveAdminFromToken(token)
    : await resolveStaffFromToken(token);

  // Only successes are cached; a failure is re-checked immediately so a recovering account is never
  // locked out for the length of the TTL.
  if (result.status === 200) {
    tokenCache.set(token, { at: Date.now(), result });
    // Bound the map: tokens are per session, so this only grows with sign-ins.
    if (tokenCache.size > 500) tokenCache.clear();
  }
  return result;
};

const authenticateToken = async (req, res, next) => {
  const publicPaths = ["/admin/register", "/admin/login", "/staff/login", "/public/hospital", "/sync-progress"];
  const validationPath = ["/staff/validate", "/admin/validate"];

  if (publicPaths.includes(req.path) || validationPath.includes(req.path)) {
    return next();
  }

  const authHeader = req.headers["authorization"];

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Bearer token is required." });
  }
  const token = authHeader.split(" ")[1];

  if (!token || token.trim() === "") {
    return res.status(401).json({ message: "Auth token is missing or invalid" });
  }

  try {
    // Decoded here only to choose which account store to look in; the resolver verifies it again.
    const decodedToken = jwt.verify(token, process.env.JWT_SECRET);
    if (!decodedToken) {
      logWarning("AUTH MIDDLEWARE: Invalid token");
      return res.status(401).json({ message: "Invalid token" });
    }

    const userRole = decodedToken.role;
    const result = await resolveToken(token, userRole);

    if (result.status !== 200) {
      // Propagate the REAL auth status so the client reacts correctly: a stale/expired/mismatched token
      // surfaces as 401 (the frontend then returns to login), never as a confusing 500.
      if (result.status === 403) {
        return res.status(403).json({ message: result.message || "Forbidden access" });
      }
      return res.status(result.status).json({
        message: result.message || "Your session is no longer valid — please log in again.",
        code: result.code || "SESSION_INVALID",
      });
    }

    req.user = result.user;

    // Mark this device as logged-in for the LAN monitor. `userRole === "admin"` (from the JWT) is the
    // Super Admin; staff carry a staffRole (admin = Medical Supt., accountant, receptionist).
    try {
      const monitorRole = userRole === "admin" ? "superadmin" : (req.user?.staffRole || "staff");
      require("../utils/systemState").recordDevice(req._deviceIp, {
        authenticated: true,
        user: req.user?.username || req.user?.email || "",
        role: monitorRole,
      });
    } catch (e) { /* ignore */ }

    logInfo("AUTH MIDDLEWARE: Token validation successful.");
    return next();
  } catch (error) {
    logError(error.message);

    if (error instanceof jwt.TokenExpiredError || error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        message: "Your session is no longer valid — please log in again.",
        code: "SESSION_INVALID",
      });
    }

    console.error("Error validating token:", { message: error.message });
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  authenticateToken,
};
