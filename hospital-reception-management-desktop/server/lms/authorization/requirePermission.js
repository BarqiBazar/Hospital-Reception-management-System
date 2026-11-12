/**
 * @module LMS/RequirePermission
 * Route guard. Runs after HMS `authenticateToken` (so `req.user` is the authenticated HMS account).
 * Deny by default: a permission that does not exist in the registry is refused.
 *
 * WHERE STAFF PERMISSIONS COME FROM. HMS deliberately removes `permissions` from `req.user` for staff accounts
 * (staff.controller resolveStaffFromToken) and instead checks that the permissions inside the signed token still
 * equal the stored ones (401 PERMISSIONS_CHANGED otherwise). So by the time this guard runs, the token's
 * permissions are exactly the account's current permissions. We re-verify the token signature (same secret, same
 * library as HMS) and read them from there. If anything is missing or invalid the account gets NO permissions.
 */
const jwt = require("jsonwebtoken");
const { can, hospitalIdOf } = require("./access");

const bearerToken = (req) => {
  const h = req && req.headers && req.headers.authorization;
  return typeof h === "string" && h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};

/** The authenticated account with its permissions attached (Super Admin needs none). */
const effectiveUser = (req) => {
  const u = req.user;
  if (!u) return null;
  if (u.role === "admin" || u.permissions) return u;           // Super Admin, or a caller that already supplied them
  try {
    const payload = jwt.verify(bearerToken(req), process.env.JWT_SECRET);
    const permissions = payload && payload.permissions && typeof payload.permissions === "object" ? payload.permissions : {};
    return { ...u, permissions };
  } catch (e) {
    return { ...u, permissions: {} };                          // unverifiable token: no permissions
  }
};

const requirePermission = (permission) => (req, res, next) => {
  const user = effectiveUser(req);
  if (!user) return res.status(401).json({ message: "Authentication required.", code: "LMS_UNAUTHENTICATED" });
  if (!can(user, permission)) {
    return res.status(403).json({ message: "You are not allowed to use this laboratory feature.", code: "LMS_FORBIDDEN" });
  }
  const hospitalId = hospitalIdOf(user);
  if (!hospitalId) return res.status(403).json({ message: "Account has no hospital scope.", code: "LMS_NO_SCOPE" });
  req.lms = { hospitalId, user };
  return next();
};

module.exports = { requirePermission, effectiveUser };
