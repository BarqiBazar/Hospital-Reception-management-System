// OPD desk scoping (government-hospital model).
//
// A receptionist is meant to work only the OPD desk(s) they were assigned when their account was
// created. Everyone else is unrestricted:
//   - Super Admin        (req.user.role === "admin")
//   - Medical Supt. (MS) (staffRole === "admin")
//   - Accountant         (staffRole === "accountant")
//
// Assignment lives on the staff document as `allowedOpds: [{ id, name }]`. For backward compatibility
// with accounts created before multi-OPD support, a legacy single `department: { id, name }` is treated
// as an allow-list of one. A receptionist with NEITHER assigned stays unrestricted (non-breaking) —
// the admin opts a desk into restriction by assigning its OPD(s).

/** Is this user a front-desk receptionist (the only restricted role)? */
const isReceptionist = (user) =>
  user?.role !== "admin" && (user?.staffRole || "receptionist") === "receptionist";

/**
 * Resolve the OPD ids a user may collect under.
 * @returns {string[]|null} array of allowed OPD ids, or `null` meaning "no restriction".
 */
const resolveAllowedOpdIds = (user) => {
  if (!isReceptionist(user)) return null;
  const list = Array.isArray(user?.allowedOpds) ? user.allowedOpds : [];
  const ids = list.map((o) => o?.id).filter(Boolean);
  if (ids.length) return ids;
  if (user?.department?.id) return [user.department.id]; // legacy single-OPD assignment
  return null; // receptionist with no OPD assigned → unrestricted (back-compat)
};

/**
 * May this user record a collection under the given OPD?
 * A null/empty opdId (non-OPD collection, e.g. a pure lab fee) is always allowed.
 */
const isOpdAllowed = (user, opdId) => {
  if (!opdId) return true;
  const allowed = resolveAllowedOpdIds(user);
  if (!allowed) return true;
  return allowed.includes(opdId);
};

module.exports = { isReceptionist, resolveAllowedOpdIds, isOpdAllowed };
