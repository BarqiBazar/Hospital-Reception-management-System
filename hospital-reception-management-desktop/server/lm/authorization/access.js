/**
 * @module LM/Authorization
 *
 * One login: authorization is derived from `req.user`, which HMS's own `authenticateToken` already set
 * (middlewares/auth.js). Nothing here validates tokens.
 *
 *  - Administrator       = the HMS Super Admin: `req.user.role === "admin"`. NEVER `staffRole === "admin"`
 *                          (that is the Medical Superintendent, who passes many HMS "admin" checks).
 *  - Laboratory Technician = a staff account with `staffRole === "lab_technician"`; each capability needs a
 *                          flag such as `permissions.laborders.view` (granted by the Administrator in User Management).
 *  - Receptionist reports  = staff accounts holding `permissions.labreports.view` (and `.edit` = confirm receipt).
 *                          No other lab access.
 *  - Everyone else (Medical Superintendent, Accountant, ...) is denied. Deny by default.
 *
 * The Super Admin runs the laboratory (configuration, backup, audit, dashboard, the administrator's Laboratory Reports page) but does
 * NOT work it: Lab Orders, Samples, Results and the technician Reports worklist (receive, enter, approve, generate, publish) belong to
 * the Laboratory Technician. Those rules carry `work: true` and are refused for the Super Admin on the server, not just hidden in the UI.
 */

/**
 * permission -> how a non-admin account earns it. Flags use HMS's own two-level model
 * (`permissions[module][action]`), so the Administrator grants them in the existing User Management screen:
 *   technician: only an account with staffRole "lab_technician" AND the flag
 *   staff:      any staff account holding the flag (an explicit Administrator grant)
 *   reception:  a staff account that is NOT the technician (confirming receipt is the receptionist's act)
 */
const W = { work: true };                                  // technician work: not available to the Super Admin
const PERMISSIONS = {
  "lms.me": { any: true },                                 // every signed-in user may ask what they can do
  "lms.orders.view": { technician: ["laborders", "view"], ...W },
  "lms.config.view": { technician: ["laborders", "view"] },        // read the laboratory configuration (no prices)
  "lms.config.manage": { admin: true },                            // create/edit categories, tests, templates, sample types, reasons, label
  "lms.samples.view": { technician: ["laborders", "view"], ...W },
  "lms.samples.create": { technician: ["laborders", "create"], needs: ["laborders", "view"], ...W },   // register a sample (needs view as well)
  "lms.samples.edit": { technician: ["laborders", "edit"], needs: ["laborders", "view"], ...W },       // receive, start, complete, reject (needs view as well)
  "lms.results.view": { technician: ["laborders", "view"], ...W },
  "lms.results.enter": { technician: ["laborders", "create"], needs: ["laborders", "view"], ...W },     // save drafts and submit a result
  "lms.results.correct": { technician: ["laborders", "edit"], needs: ["laborders", "view"], ...W },     // start, save and submit a correction
  "lms.audit.view": { admin: true },
  "lms.backup.view": { admin: true },
  "lms.backup.manage": { admin: true },
  "lms.sync.run": { admin: true },
  // Laboratory side of reports (Phase 5): the worklist and PDF preview, and the manual-approval / generate / publish steps.
  "lms.reports.worklist": { technician: ["laborders", "view"], ...W },
  "lms.reports.approve": { technician: ["laborders", "edit"], needs: ["laborders", "view"], ...W },
  // Dashboards (Phase 6): queues and recent activity for the technician; the Super Admin additionally gets totals, per-user activity, configuration and backup health.
  "lms.dashboard.view": { technician: ["laborders", "view"] },
  "lms.dashboard.admin": { admin: true },
  "lms.config.report": { admin: true },                          // report header/footer text
  "lms.config.portal": { admin: true },                          // patient report e-mail: service address, key, outbox
  // The Administrator's own Laboratory Reports page (every report, with results, units and ranges). Super Admin only.
  "lms.reports.admin": { admin: true },
  // Reception side: only finalized (published) reports. Confirming receipt also needs view.
  "lms.reports.view": { staff: ["labreports", "view"] },
  "lms.reports.confirm": { reception: ["labreports", "edit"], needs: ["labreports", "view"] },
};

const TECHNICIAN_ROLE = "lab_technician";

const flag = (permissions, section, action) => !!(permissions && permissions[section] && permissions[section][action] === true);

const isSuperAdmin = (user) => !!user && user.role === "admin";
const isTechnician = (user) => !!user && !isSuperAdmin(user) && user.staffRole === TECHNICIAN_ROLE;

/** The hospital scope key HMS uses everywhere: key = role === "admin" ? user._id : user.adminId. */
const hospitalIdOf = (user) => (isSuperAdmin(user) ? user._id : user && user.adminId) || null;

const can = (user, permission) => {
  if (!user) return false;
  const rule = PERMISSIONS[permission];
  if (!rule) return false;                                   // unknown permission: deny
  if (rule.any) return true;
  if (isSuperAdmin(user)) return !rule.work;                 // Super Admin: every LM permission except the technician's daily work
  if (rule.admin) return false;
  const perms = user.permissions || {};
  if (rule.technician && isTechnician(user) && flag(perms, rule.technician[0], rule.technician[1])) {
    return !rule.needs || flag(perms, rule.needs[0], rule.needs[1]);   // e.g. registering or receiving a sample also needs "view"
  }
  const needsOk = !rule.needs || flag(perms, rule.needs[0], rule.needs[1]);
  if (rule.staff && flag(perms, rule.staff[0], rule.staff[1]) && needsOk) return true;
  if (rule.reception && !isTechnician(user) && flag(perms, rule.reception[0], rule.reception[1]) && needsOk) return true;
  return false;
};

const describe = (user) => ({
  role: isSuperAdmin(user) ? "administrator" : isTechnician(user) ? "laboratory_technician" : "other",
  permissions: Object.keys(PERMISSIONS).filter((p) => can(user, p)),
});

module.exports = { PERMISSIONS, TECHNICIAN_ROLE, can, describe, hospitalIdOf, isSuperAdmin, isTechnician };
