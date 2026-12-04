import { canAccessRoute } from "../conf/routePermissions.js";

/**
 * Navigation of the stand-alone Laboratory app. Pure functions (no React, no Electron) so the rules are unit-tested.
 *
 * Who may sign in to the Laboratory app: ONLY a staff account with staffRole "lab_technician" (dashboard, orders, samples,
 * results, reports). The Super Admin does NOT use this app: their laboratory pages (dashboard, configuration, backup) are
 * the "Laboratory" menu of the Server Station. Every other account is refused at login (see pages/auth/Login.jsx) and is
 * never offered a link here. The SERVER still enforces every permission; this only decides what the screen shows.
 */
export const LAB_PATHS = {
    dashboard: "/lms/dashboard",
    orders: "/lms/orders",
    samples: "/lms/samples",
    results: "/lms/results",
    reports: "/lms/reports",
};

const ITEMS = [
    { label: "Dashboard", icon: "pi pi-chart-bar", path: LAB_PATHS.dashboard },
    { label: "Lab Orders", icon: "pi pi-list", path: LAB_PATHS.orders },
    { label: "Samples", icon: "pi pi-qrcode", path: LAB_PATHS.samples },
    { label: "Results", icon: "pi pi-pencil", path: LAB_PATHS.results },
    { label: "Reports", icon: "pi pi-file-pdf", path: LAB_PATHS.reports },
];

/** May this signed-in account use the Laboratory app at all? Only the Laboratory Technician. */
export const canUseLabApp = (user) => !!user && user.role !== "admin" && user.staffRole === "lab_technician";

/** The links to show for `user` ({ role, staffRole, permissions }). */
export const labNavItems = (user) => {
    if (!canUseLabApp(user)) return [];
    return ITEMS.filter((i) => canAccessRoute(i.path, user.permissions || {}));
};

/** Where to go right after signing in (and for "/"). */
export const labLanding = (user) => {
    const first = labNavItems(user)[0];
    return first ? first.path : null;
};
