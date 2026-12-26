/**
 * @module Pharmacy/Authorization/StaffGuard
 * Only the Super Admin may create or edit the Pharmacist role, or grant/change any `pharmacy*`
 * permission on any account — mirrors server/lm/authorization/staffGuard.js. Called by
 * staff.controller.js on both create and update.
 */
const PHARMACIST_ROLE = "pharmacist";

const isPharmacyModule = (key) => typeof key === "string" && key.startsWith("pharmacy");

/** Only the TRUE flags of pharmacy modules, in a stable shape, so two permission maps can be compared. */
const pharmacyFlags = (permissions) => {
  const out = {};
  if (!permissions || typeof permissions !== "object") return out;
  for (const [mod, actions] of Object.entries(permissions)) {
    if (!isPharmacyModule(mod) || !actions || typeof actions !== "object") continue;
    const on = Object.keys(actions).filter((a) => actions[a] === true).sort();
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
  if (actor && actor.role === "admin") return null; // the Super Admin may do anything here
  const wantsRole = requested && requested.staffRole;
  if (wantsRole === PHARMACIST_ROLE && (!existing || existing.staffRole !== PHARMACIST_ROLE)) {
    return "Only the Super Admin can assign the Pharmacist role.";
  }
  if (requested && requested.permissions !== undefined) {
    // pharmacypurchase can never be granted to anyone (see authorization/access.js), so even a
    // tampered request body is refused here regardless of who is asking.
    if (pharmacyFlags(requested.permissions).pharmacypurchase?.length) {
      return "Purchase pricing permission cannot be granted to any staff account.";
    }
    const before = JSON.stringify(pharmacyFlags(existing && existing.permissions));
    const after = JSON.stringify(pharmacyFlags(requested.permissions));
    if (before !== after) return "Only the Super Admin can grant or change pharmacy permissions.";
  }
  return null;
};

module.exports = { checkGrant, pharmacyFlags, PHARMACIST_ROLE };
