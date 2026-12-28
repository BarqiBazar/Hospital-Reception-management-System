/**
 * @module Pharmacy/Authorization/Access
 * Permission registry for the Pharmacy module. Deny by default: an unknown permission string is
 * refused. The Super Admin (`role === "admin"`) is granted every permission here EXCEPT nothing is
 * special-cased in this file for catalogue management — the Super Admin keeps API-level access on
 * purpose (see staffGuard.js), it is simply never exposed in their own UI.
 *
 * `pharmacy.purchase.*` is the one pair with no staff-grantable module row anywhere in the interface
 * (see interface/src/features/staff/components/StaffForm.jsx — there is no "pharmacypurchase" entry
 * in MODULES): the project decision is that purchase price / trade price / the distributor's
 * financial ledger are the Super Admin's alone, never delegable to any staff account.
 */
const jwt = require("jsonwebtoken");

const PERMISSIONS = {
  "pharmacy.catalog.view": { section: "pharmacycatalog", action: "view" },
  "pharmacy.catalog.manage": { section: "pharmacycatalog", action: "manage" },
  "pharmacy.purchase.view": { section: "pharmacypurchase", action: "view" },
  "pharmacy.purchase.manage": { section: "pharmacypurchase", action: "manage" },
  "pharmacy.dispense.view": { section: "pharmacydispense", action: "view" },
  "pharmacy.dispense.create": { section: "pharmacydispense", action: "create" },
  "pharmacy.reports.view": { section: "pharmacyreports", action: "view" },
  // Pharmacy's own running costs (rent, utilities, salaries) — separate from HMS's own "expenses"
  // module, which belongs to the OPD/accountant side; see pharmacyExpenses.controller.js.
  "pharmacy.expenses.view": { section: "pharmacyexpenses", action: "view" },
  "pharmacy.expenses.create": { section: "pharmacyexpenses", action: "create" },
  "pharmacy.expenses.edit": { section: "pharmacyexpenses", action: "edit" },
  "pharmacy.expenses.delete": { section: "pharmacyexpenses", action: "delete" },
};

/** @param {string} permission one of the PERMISSIONS keys above */
const can = (user, permission) => {
  const rule = PERMISSIONS[permission];
  if (!rule || !user) return false;
  if (rule.section === "pharmacypurchase") return user.role === "admin"; // no staff grant exists, ever
  if (user.role === "admin") return true;
  return !!user.permissions?.[rule.section]?.[rule.action];
};

const bearerToken = (req) => {
  const h = req && req.headers && req.headers.authorization;
  return typeof h === "string" && h.startsWith("Bearer ") ? h.slice(7).trim() : "";
};

/**
 * HMS deliberately strips `permissions` from `req.user` for staff accounts
 * (server/controllers/staff.controller.js `resolveStaffFromToken`) — by the time `authenticateToken`
 * runs, the token's permissions are already proven to match the stored ones (it 401s otherwise), so we
 * re-verify the token signature and read them from there (same pattern as server/lm/authorization/
 * requirePermission.js). Without this, every staff permission check in this module silently fails.
 */
const effectiveUser = (req) => {
  const u = req.user;
  if (!u) return null;
  if (u.role === "admin" || u.permissions) return u; // Super Admin, or a caller that already supplied them
  try {
    const payload = jwt.verify(bearerToken(req), process.env.JWT_SECRET);
    const permissions = payload && payload.permissions && typeof payload.permissions === "object" ? payload.permissions : {};
    return { ...u, permissions };
  } catch (e) {
    return { ...u, permissions: {} }; // unverifiable token: no permissions
  }
};

module.exports = { PERMISSIONS, can, effectiveUser };
