/**
 * @module LM/StaffGuard
 * HMS lets the Super Admin AND the Medical Superintendent manage staff accounts. Laboratory access is different:
 * only the existing Super Admin may create the Laboratory Technician role or grant/change laboratory permissions
 * (modules whose key starts with "lab"). This is called by staff.controller on create and update.
 */
const TECHNICIAN_ROLE = "lab_technician";

const isLabModule = (key) => typeof key === "string" && key.toLowerCase().startsWith("lab");

/** Only the TRUE flags of laboratory modules, in a stable shape, so two permission maps can be compared. */
const labFlags = (permissions, { receptionist = false } = {}) => {
  const out = {};
  if (!permissions || typeof permissions !== "object") return out;
  for (const [mod, actions] of Object.entries(permissions)) {
    if (!isLabModule(mod) || !actions || typeof actions !== "object") continue;
    // A receptionist's view-only access to laboratory reports is their baseline (every receptionist gets it by default), so it is
    // not a "laboratory permission grant". Anything that can change a result or confirm receipt (edit) still needs the Super Admin.
    const on = Object.keys(actions).filter((a) => actions[a] === true && !(receptionist && mod === "labreports" && a === "view")).sort();
    if (on.length) out[mod] = on;
  }
  return out;
};

/**
 * @param actor     req.user
 * @param requested { staffRole, permissions } from the request body (undefined fields = not being changed)
 * @param existing  the stored staff document, or null on create
 * @returns {string|null} a refusal message, or null when allowed
 */
const checkGrant = (actor, requested, existing) => {
  if (actor && actor.role === "admin") return null;                      // the Super Admin may do anything here
  const wantsRole = requested && requested.staffRole;
  if (wantsRole === TECHNICIAN_ROLE && (!existing || existing.staffRole !== TECHNICIAN_ROLE)) {
    return "Only the Super Admin can assign the Laboratory Technician role.";
  }
  if (requested && requested.permissions !== undefined) {
    const receptionist = (wantsRole || (existing && existing.staffRole)) === "receptionist";
    const before = JSON.stringify(labFlags(existing && existing.permissions, { receptionist }));
    const after = JSON.stringify(labFlags(requested.permissions, { receptionist }));
    if (before !== after) return "Only the Super Admin can grant or change laboratory permissions.";
  }
  return null;
};

module.exports = { checkGrant, labFlags, TECHNICIAN_ROLE };
