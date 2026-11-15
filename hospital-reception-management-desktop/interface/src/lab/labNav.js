import { canAccessRoute } from "../conf/routePermissions.js";

/**
 * Navigation of the stand-alone Laboratory app. Pure functions (no React, no Electron) so the rules are unit-tested.
 *
 * Who may sign in to the Laboratory app: the Super Admin and a staff account with staffRole "lab_technician".
 * Every other account is refused at login (see pages/auth/Login.jsx) and is never offered a link here. The SERVER
 * still enforces every permission; this only decides what the screen shows.
 */
export const LAB_PATHS = {
    dashboard: "/lms/dashboard",
    orders: "/lms/orders",
    samples: "/lms/samples",
    results: "/lms/results",
    reports: "/lms/reports",
    config: "/lms/config",
    backup: "/lms/backup",
};

const ITEMS = [
    { label: "Dashboard", icon: "pi pi-chart-bar", path: LAB_PATHS.dashboard },
    { label: "Lab Orders", icon: "pi pi-list", path: LAB_PATHS.orders },
    { label: "Samples", icon: "pi pi-qrcode", path: LAB_PATHS.samples },
    { label: "Results", icon: "pi pi-pencil", path: LAB_PATHS.results },
    { label: "Reports", icon: "pi pi-file-pdf", path: LAB_PATHS.reports },
    { label: "Configuration", icon: "pi pi-sliders-h", path: LAB_PATHS.config, adminOnly: true },
    { label: "Lab Backup", icon: "pi pi-shield", path: LAB_PATHS.backup, adminOnly: true },
];

/** May this signed-in account use the Laboratory app at all? */
export const canUseLabApp = (user) => !!user && (user.role === "admin" || user.staffRole === "lab_technician");

/** The links to show for `user` ({ role, staffRole, permissions }). */
export const labNavItems = (user) => {
    if (!canUseLabApp(user)) return [];
    const admin = user.role === "admin";
    return ITEMS.filter((i) => (admin ? true : !i.adminOnly && canAccessRoute(i.path, user.permissions || {})));
};

/** Where to go right after signing in (and for "/"). */
export const labLanding = (user) => {
    const first = labNavItems(user)[0];
    return first ? first.path : null;
};
