/**
 * The single route → permission map shared by the route guard (components/guard/AuthLayout),
 * the navbar and the post-login redirect, so all three always agree.
 *
 * NOTE: "/settings" is deliberately ABSENT. That screen is hospital identity / fees / appointment
 * configuration, and the server only accepts writes from the Super Admin
 * (settings.controller.js: "Only the Super Admin can change hospital settings"). The Super Admin
 * bypasses this map entirely, so no staff account should ever resolve a route to it — a receptionist
 * used to LAND on it, because it was the only permission they had been granted.
 */
export const routePermissions = {
    "/appointments": "appointments.view",
    "/appointment/create": "appointments.create",
    "/patients": "patients.view",
    "/patient/create": "patients.create",
    "/staff": "staff.view",
    "/staff/create": "staff.create",
    "/doctors": "doctors.view",
    "/doctor/create": "doctors.create",
    // "/doctor-schedule" is deliberately absent: it only ever redirects to /configuration?section=doctors (see main.jsx).
    "/ambulance": "ambulance.view",
    // "/pharmacy" itself is deliberately absent: it only ever redirects to /pharmacy/dashboard (see
    // main.jsx), so the real permission check happens on the dashboard route below.
    "/pharmacy/dashboard": ["pharmacyreports.view", "pharmacydispense.view", "pharmacydispense.create", "pharmacycatalog.view", "pharmacycatalog.manage"],
    "/pharmacy/dispense": ["pharmacydispense.view", "pharmacydispense.create"],
    "/pharmacy/stock": ["pharmacycatalog.view", "pharmacycatalog.manage", "pharmacypurchase.view", "pharmacypurchase.manage"],
    "/pharmacy/medicines": ["pharmacycatalog.view", "pharmacycatalog.manage"],
    "/pharmacy/suppliers": ["pharmacycatalog.view", "pharmacycatalog.manage"],
    "/pharmacy/categories": ["pharmacycatalog.view", "pharmacycatalog.manage"],
    "/pharmacy/reports": ["pharmacyreports.view", "pharmacycatalog.view", "pharmacycatalog.manage"],
    "/pharmacy/expenses": ["pharmacyexpenses.view", "pharmacyexpenses.create", "pharmacyexpenses.edit", "pharmacyexpenses.delete"],
    // Hospital Setup is Super-Admin territory for FEES (the server refuses staff writes), but the
    // Medical Superintendent must reach it to set the day-end closing time — the one control on that
    // screen they are allowed to change. Gating it on "staff.view" (which only the MS preset grants)
    // lets them in and keeps receptionists and accountants out. It used to be gated on
    // "visitcategories.view", an unrelated permission that let any account holding it open the screen.
    "/hospital-setup": "staff.view",
    "/registration": "feecollection.create",
    "/emergency-report": "financialreports.view",
    "/department-reports": "financialreports.view",
    // Daily register + lab management: reachable by the desks that produce the data AND the roles
    // that report on it (array = any-of).
    "/patient-list": ["patients.view", "feecollection.create", "financialreports.view"],
    "/lab-details": ["financialreports.view", "labcollection.view", "feecollection.create"],
    "/staff-overview": "staff.view",
    "/opds": "opds.view",
    "/opd/create": "opds.create",
    "/procedures": "procedures.view",
    "/procedure/create": "procedures.create",
    "/locations": "locations.view",
    "/location/create": "locations.create",
    "/collections": "feecollection.create",
    "/configuration": "opds.view",
    "/feecollection": "feecollection.create",
    "/dashboard": "financialreports.view",
    "/reconciliation": "reconciliation.create",
    "/ledger": "reconciliation.create",
    "/health-card": "healthcard.view",
    /*
     * Patient flow now has its OWN key rather than borrowing "staff.view".
     *
     * "staff.view" also opens /staff, /staff-overview and /hospital-setup, so the only way to give an
     * accountant the arrival graphs was to hand them user management as well — the wrong trade for a
     * chart. The array means "any of these": existing Medical Superintendent accounts hold
     * "staff.view" and keep their access with no migration, while new grants can be the narrow
     * "patientflow.view" on its own.
     */
    "/patient-flow": ["patientflow.view", "staff.view"],
    "/system": "system.view",
    "/transactions": "transactions.view",
    "/queue": "transactions.view",
    "/expenses": "expenses.view",
    "/expense/create": "expenses.create",
    "/expensecategories": "expensecategories.view",
    "/expensecategory/create": "expensecategories.create",
    "/report/financial": "financialreports.view",
    "/report/salesummary": "salesummary.view",
    // Laboratory module. Only the Laboratory Technician holds "laborders" (the server also requires the
    // lab_technician role). "/lms/backup" is deliberately absent: it is Super Admin only.
    "/lms/dashboard": "laborders.view",
    "/lms/orders": "laborders.view",
    "/lms/samples": "laborders.view",
    "/lms/results": "laborders.view",
    "/lms/reports": "laborders.view",
    "/lms/lab-reports": "labreports.view",     // (/lms/config and /lms/backup are deliberately absent: Super Admin only)
};

/**
 * Laboratory screens that are the Technician's daily work. The Super Admin bypasses the permission map everywhere else, but NOT
 * here: Lab Orders, Samples, Results and the Reports worklist are hidden from the Super Admin's menus and the route guard sends them
 * home (the server refuses the same calls for the Super Admin: server/lm/authorization/access.js, rules marked `work`).
 * Configuration, Backup, the Laboratory dashboard and the administrator's "Laboratory Reports" page stay with the Super Admin.
 */
export const ADMIN_HIDDEN_ROUTES = new Set(["/lms/orders", "/lms/samples", "/lms/results", "/lms/reports"]);

/** May the Super Admin open `path`? Everything except the technician's work screens. */
export const adminCanOpen = (path) => !ADMIN_HIDDEN_ROUTES.has(path);

/**
 * Routes any SIGNED-IN user may open regardless of module permissions.
 *
 * "/" is the role-aware landing page — it renders the registration desk for a receptionist, an
 * overview for an accountant, and so on — so gating it behind `dashboard.view` only bounced users
 * away from the one screen already tailored to them.
 *
 * The rest are PERSONAL screens whose data the server already scopes to the signed-in user, so a
 * module permission adds nothing: "/my-day" is that receptionist's own registrations for today,
 * "/my-ledger" their own cash ledger, "/printer" this machine's printer preference. All three were
 * gated behind `dashboard.view` while the navbar showed them to every receptionist — so the links
 * were visible but bounced straight back, which is why "My Day" appeared to do nothing.
 */
export const OPEN_ROUTES = new Set(["/", "/my-day", "/my-ledger", "/printer"]);

/**
 * Does `permissions` satisfy a "module.action" key?
 *
 * A route may list SEVERAL keys, in which case any one of them is enough. That is what lets a route be
 * re-homed onto a narrower permission without stranding the accounts that hold the old, broader one.
 */
const allows = (permissions, permissionKey) => {
    if (!permissionKey) return false;
    if (Array.isArray(permissionKey)) return permissionKey.some((k) => allows(permissions, k));
    const [module, action] = permissionKey.split(".");
    return !!permissions?.[module]?.[action];
};

/** May this user open `path`? Unknown paths are denied; OPEN_ROUTES are always allowed. */
export const canAccessRoute = (path, permissions) =>
    OPEN_ROUTES.has(path) || allows(permissions, routePermissions[path]);

/**
 * Where a user should land after signing in.
 *
 * This used to be "whichever key appears first in the object literal above", which is not a decision
 * at all: an account whose only permission happened to sort early was sent there — which is how a
 * receptionist ended up staring at System Settings. Each role now has an explicit preference list,
 * and "/" (the role-aware home) is the natural answer for everyone.
 *
 * @param {object} permissions  the account's permission map
 * @param {string} [staffRole]  "receptionist" | "accountant" | "admin"
 * @returns {string} a route this user can actually open
 */
export const resolveLandingRoute = (permissions, staffRole) => {
    const preferred = {
        receptionist: ["/", "/registration", "/queue", "/patients"],
        accountant: ["/", "/reconciliation", "/transactions", "/dashboard", "/expenses"],
        admin: ["/", "/registration", "/transactions", "/dashboard", "/patients"],
        // The laboratory technician works from the laboratory worklist.
        lab_technician: ["/lms/orders", "/"],
        // The pharmacist has no "dashboard.view" (that's the general home, a different permission),
        // so without this they'd land on "/" — always openable (OPEN_ROUTES) but blank for them.
        pharmacist: ["/pharmacy/dashboard", "/pharmacy/dispense", "/pharmacy/stock", "/"],
    }[staffRole] || ["/"];

    for (const route of preferred) {
        if (canAccessRoute(route, permissions)) return route;
    }
    // Fall back to any route this account can actually open.
    for (const [route, permissionKey] of Object.entries(routePermissions)) {
        if (allows(permissions, permissionKey)) return route;
    }
    return "/";
};

// The modules this app actually routes on. Anything else in a stored permission map is legacy (e.g.
// the retired "settings" flag) and must not count towards "this account has access".
// flat() because a route may carry several alternative keys — `k.split` would throw on the array.
const LIVE_MODULES = new Set(Object.values(routePermissions).flat().map((k) => k.split(".")[0]));

/** True when the account has at least one usable module permission. */
export const hasAnyPermission = (permissions) =>
    Object.entries(permissions || {}).some(
        ([module, actions]) => LIVE_MODULES.has(module) && Object.values(actions || {}).some(Boolean)
    );
