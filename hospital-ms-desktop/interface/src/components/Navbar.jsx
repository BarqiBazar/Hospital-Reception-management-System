import { DOONKHAV_NAME, DOONKHAV_PHONE, DOONKHAV_URL } from "@/components/common/SlipBrandFooter";
import { useEffect, useRef, useState } from "react";
import { Menubar } from "primereact/menubar";
import { Menu } from "primereact/menu";
import { useNavigate, useLocation } from "react-router-dom";
import "primeicons/primeicons.css";
import { clearAuthCache } from "../utils/auth/authStore";
import { useSettings } from "@/hooks/useSettings";
import { DEFAULT_LOGO } from "@/assets/defaultLogo";
import { ChangePasswordDialog } from "@/features/account/components/ChangePasswordDialog";
import { MyAccountDialog } from "@/features/account/components/MyAccountDialog";
import { adminCanOpen, canAccessRoute } from "@/conf/routePermissions";

const ROLE_LABELS = {
  admin: "Super Admin",
  ms: "Medical Superintendent",
  accountant: "Accountant",
  receptionist: "Receptionist",
  lab_technician: "Laboratory Technician",
  pharmacist: "Pharmacist",
};

export default function Navbar() {
  const { settings } = useSettings();
  const [permissions, setPermissions] = useState({});
  const [userRole, setUserRole] = useState("");
  const [staffRole, setStaffRole] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountHandle, setAccountHandle] = useState("");
  const [showChangePw, setShowChangePw] = useState(false);
  const [showMyAccount, setShowMyAccount] = useState(false);
  // The bar is drawn only once it knows WHO is signed in and WHICH hospital this is (otherwise it flashes a placeholder user, the
  // default hospital name and an empty menu, then swaps them one after another). The grace timer stops a slow or unreachable
  // server from keeping it hidden: after 1.5 s it shows whatever it has.
  const [userLoaded, setUserLoaded] = useState(false);
  const [settingsGrace, setSettingsGrace] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSettingsGrace(true), 1500); return () => clearTimeout(t); }, []);
  const accountMenuRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const isActive = (path) => (path === "/" ? location.pathname === "/" : location.pathname.startsWith(path));

  useEffect(() => {
    const fetchUserData = async () => {
      try {
        const token = await window.electronAPI.getUserData();
        setPermissions(token?.permissions || {});
        setUserRole(token?.role || "");
        setStaffRole(token?.staffRole || "");
        setDisplayName(token?.name || "");
        // Secondary identifier under the name: admin logs in by email, staff by username.
        setAccountHandle(token?.email || token?.username || "");
      } finally {
        setUserLoaded(true);
      }
    };
    fetchUserData();
  }, []);

  const handleNavigate = (url) => navigate(url);

  // Build identity from the preload: "server" (blue), "client" = Reception Desk (amber), "laboratory" = Laboratory Desk
  // (green), "ms" = Medical Superintendent app (pink), "pharmacy" = Pharmacy Desk (orange).
  const appMode = ((typeof window !== "undefined" && window.electronAPI?.appMode) || "").toLowerCase();
  const isClientApp = appMode === "client";
  const isLabApp = appMode === "laboratory";
  const isMsApp = appMode === "ms";
  const isPharmacyApp = appMode === "pharmacy";

  const handleLogout = async () => {
    clearAuthCache();
    await window.electronAPI.deleteUserData();
    navigate(isLabApp || isMsApp ? "/staff/login" : "/admin/login");
  };

  const handleSetting = () => navigate("/system");
  const handleRefresh = () => window.location.reload();

  // Permission helpers
  const hasPermission = (section, action) => {
    if (userRole === "admin") return true;
    return permissions?.[section]?.[action] === true;
  };

  const hasAnyPerm = (section, actions = []) => {
    if (userRole === "admin") return true;
    const sec = permissions?.[section] || {};
    return actions.some((a) => sec[a] === true);
  };

  const getPlural = (word) => {
    const irregularPlurals = {
      staff: "Staff",
      patient: "Patients",
      appointment: "Appointments",
      transaction: "Transactions",
      expense: "Expenses",
      expensecategory: "ExpenseCategories",
      salesummary: "SaleSummary",
      doctor: "Doctors",
      opd: "OPDs",
      "visit category": "Visit Categories",
      "lab test": "Lab Tests",
      location: "Locations",
    };
    return irregularPlurals[word.toLowerCase()] || `${word}s`;
  };

  /**
   * UPDATED: createMenuItem now supports an optional 6th argument "extraActions".
   * - Backward compatible with existing calls (create+view).
   * - You can pass either:
   *    a) a string path (quick default for "Bulk <BaseLabel>"), or
   *    b) an array of { label, icon, path, perm } (perm can be string or string[])
   * Extra actions render AFTER Add/View in the given order.
   */
  const createMenuItem = (
    section,
    baseLabel,
    icon,
    createPath,
    viewPath,
    extraActions = []
  ) => {
    const items = [];

    if (createPath && hasPermission(section, "create")) {
      items.push({
        label: `Add ${baseLabel}`,
        icon: "pi pi-plus-circle",
        command: () => handleNavigate(createPath),
      });
    }

    if (viewPath && hasPermission(section, "view")) {
      items.push({
        label: `View ${getPlural(baseLabel)}`,
        icon: "pi pi-eye",
        command: () => handleNavigate(viewPath),
      });
    }

    // Normalize extraActions:
    // If a string is passed, treat it as "Bulk <BaseLabel>"
    const normalizedExtras =
      typeof extraActions === "string"
        ? [
          {
            label: `Bulk ${baseLabel}`,
            icon: "pi pi-sliders-h", // PrimeIcons; change if you prefer another
            path: extraActions,
            perm: ["bulk_stock", "bulk_stock", "bulk"],
          },
        ]
        : Array.isArray(extraActions)
          ? extraActions
          : [];

    normalizedExtras.forEach((act) => {
      const perms = Array.isArray(act.perm)
        ? act.perm
        : act.perm
          ? [act.perm]
          : ["view"];
      if (hasAnyPerm(section, perms)) {
        items.push({
          label: act.label,
          icon: act.icon || "pi pi-angle-right",
          command: () => handleNavigate(act.path),
        });
      }
    });

    return items.length ? { label: baseLabel, icon, items } : null;
  };

  // Flat, role-aware navigation. Related screens are consolidated into single tabbed pages
  // (Collections, Configuration) so the header stays shallow with minimal dropdowns.
  // A link the route guard would bounce is worse than no link: it looks broken. `nav` therefore
  // returns null for any destination this account cannot actually open, and the menu drops nulls —
  // so the navbar and components/guard/AuthLayout can never disagree again. (The role conditions
  // below still decide what is *offered*; this is the backstop that decides what is *reachable*.)
  const canOpen = (path) => (userRole === "admin" ? adminCanOpen(path) : canAccessRoute(path, permissions));

  const menuItems = () => {
    const items = [];
    const nav = (label, icon, path) =>
      canOpen(path)
        ? {
          label, icon,
          command: () => handleNavigate(path),
          className: isActive(path) ? "hms-nav-active" : "",
        }
        : null;

    // Laboratory Technician → a FLAT bar with just the laboratory worklist (and their printer, on the stations that have the Printer screen).
    if (staffRole === "lab_technician") {
      items.push(nav("Dashboard", "pi pi-chart-bar", "/lms/dashboard"));
      items.push(nav("Lab Orders", "pi pi-flask", "/lms/orders"));
      items.push(nav("Samples", "pi pi-qrcode", "/lms/samples"));
      items.push(nav("Results", "pi pi-pencil", "/lms/results"));
      items.push(nav("Reports", "pi pi-file-pdf", "/lms/reports"));
      return items.filter(Boolean);
    }

    // The Laboratory Desk is for the Laboratory Technician only. Anyone else signed in there (the sign-in screen refuses them, so
    // this is only a backstop) gets no links; the Super Admin's Laboratory pages are the Laboratory menu of the Server Station.
    if (isLabApp) return [];

    // Pharmacist → a FLAT bar, same idea as the Laboratory Technician above: each screen is its own
    // top-level item (not tabs nested inside one "Pharmacy" page), so Dashboard/Dispense/Reports read
    // the same way Dashboard/Lab Orders/Samples/Results/Reports do for the lab.
    if (staffRole === "pharmacist") {
      if (hasAnyPerm("pharmacyreports", ["view"]) || hasAnyPerm("pharmacydispense", ["view", "create"]) || hasAnyPerm("pharmacycatalog", ["view", "manage"]))
        items.push(nav("Dashboard", "pi pi-chart-bar", "/pharmacy/dashboard"));
      if (hasAnyPerm("pharmacydispense", ["view", "create"])) items.push(nav("Dispense", "pi pi-send", "/pharmacy/dispense"));
      if (hasAnyPerm("pharmacycatalog", ["view", "manage"])) items.push(nav("Stock", "pi pi-box", "/pharmacy/stock"));
      if (hasAnyPerm("pharmacycatalog", ["view", "manage"])) items.push(nav("Medicines", "pi pi-heart", "/pharmacy/medicines"));
      if (hasAnyPerm("pharmacycatalog", ["view", "manage"])) items.push(nav("Suppliers", "pi pi-truck", "/pharmacy/suppliers"));
      if (hasAnyPerm("pharmacycatalog", ["view", "manage"])) items.push(nav("Categories", "pi pi-tags", "/pharmacy/categories"));
      if (hasAnyPerm("pharmacyreports", ["view"]) || hasAnyPerm("pharmacycatalog", ["view", "manage"])) items.push(nav("Reports", "pi pi-file", "/pharmacy/reports"));
      if (hasAnyPerm("pharmacyexpenses", ["view", "create", "edit", "delete"])) items.push(nav("Expenses", "pi pi-wallet", "/pharmacy/expenses"));
      return items.filter(Boolean);
    }

    // Accountant → a FLAT top bar (no dropdowns): they have a small, focused set of screens, with the
    // Daily Closing (cash reconciliation) front and centre. Everything is one click, nothing nested.
    if (staffRole === "accountant") {
      if (hasPermission("dashboard", "view")) items.push(nav("Home", "pi pi-home", "/"));
      if (hasPermission("reconciliation", "create")) items.push(nav("Daily Closing", "pi pi-calculator", "/reconciliation"));
      if (hasPermission("reconciliation", "create")) items.push(nav("Employee Ledger", "pi pi-book", "/ledger"));
      // Money that is NOT in the drawer: what the card scheme owes, and what the hospital owes back to
      // patients who paid against an inactive card. It is the accountant's job, so it sits in their bar.
      if (hasPermission("healthcard", "view")) items.push(nav("Health Card", "pi pi-id-card", "/health-card"));
      if (hasPermission("financialreports", "view")) items.push(nav("Revenue Dashboard", "pi pi-chart-bar", "/dashboard"));
      if (hasPermission("financialreports", "view")) items.push(nav("Financial Report", "pi pi-file-export", "/report/financial"));
      if (hasPermission("financialreports", "view")) items.push(nav("Emergency Report", "pi pi-bolt", "/emergency-report"));
      if (hasPermission("financialreports", "view")) items.push(nav("Departments", "pi pi-building", "/department-reports"));
      if (hasPermission("transactions", "view")) items.push(nav("Transactions", "pi pi-money-bill", "/transactions"));
      if (hasPermission("expenses", "view")) items.push(nav("Expenses", "pi pi-wallet", "/expenses"));
      if (hasPermission("ambulance", "view")) items.push(nav("Ambulance", "pi pi-car", "/ambulance"));
      if (hasAnyPerm("pharmacycatalog", ["view", "manage"]) || hasAnyPerm("pharmacydispense", ["view", "create"])) {
        items.push(nav("Pharmacy", "pi pi-box", "/pharmacy"));
      }
      return items.filter(Boolean);
    }

    // Minimal, paper-slip nav. Reception: Registration + Patients + Transactions. Money/reports for
    // accountant & MS. Setup/users/system for the Super Admin. Old catalogs (OPDs, visit categories,
    // lab tests, procedures, appointments, queue) are retired for now — "doctors" was reactivated: the
    // Medical Superintendent needs a place to add doctors (name, specialty, weekly timings) and print
    // the roster for the notice board.
    const isReception = staffRole === "receptionist";
    // Reception starts on the registration form (its Home). Everyone else gets the dashboard Home.
    if (isReception) items.push(nav("Registration", "pi pi-id-card", "/"));
    else if (hasPermission("dashboard", "view")) items.push(nav("Home", "pi pi-home", "/"));
    // Anyone else granted "Registration & Fees" (e.g. an MS who also registers/collects) gets a
    // Registration tab too — routed to the multi-desk registration workspace.
    if (!isReception && hasPermission("feecollection", "create")) items.push(nav("Registration", "pi pi-id-card", "/registration"));
    if (hasPermission("patients", "view")) items.push(nav("Patients", "pi pi-users", "/patients"));
    // How the hospital RUNS, next to the people it runs on — an MS reads this beside the patient list,
    // not down among the configuration screens they open once a month.
    // Shown on the PERMISSION rather than the role, so an accountant granted patient flow actually
    // gets the link. The role check stays as the fallback for MS / Super Admin accounts, which hold
    // "staff.view" and were never given the narrower key.
    if (userRole === "admin" || staffRole === "admin" || hasPermission("patientflow", "view")) {
      items.push(nav("Patient Flow", "pi pi-sitemap", "/patient-flow"));
    }
    // Doctors (name, specialty, weekly/monthly schedule, roster PDF) moved into Hospital Configuration
    // ("Doctors" section) — no longer its own top-level tab here; /doctor-schedule now redirects there.
    // Laboratory Reports: its OWN top-level item beside Patients and Patient Flow (not inside the Laboratory or Reports dropdowns).
    // The Super Admin opens the administrator page; a receptionist holding labreports.view opens the reception page.
    if (userRole === "admin") items.push(nav("Laboratory Reports", "pi pi-file-pdf", "/lms/admin-reports"));
    else if (isReception) items.push(nav("Laboratory Reports", "pi pi-file-pdf", "/lms/lab-reports"));
    // A receptionist sees only THEIR OWN collections + a personal analytics tab + their cash ledger.
    // "My Day" is Super-Admin-controlled (System Config -> Reports Lock section) — hidden on the
    // Reception app entirely when turned off, not merely greyed out.
    if (isReception && settings?.showMyDayPanel !== false) items.push(nav("My Day", "pi pi-chart-bar", "/my-day"));
    // "My Collections" (the reception label for this tab) is Super-Admin-controlled the same way "My
    // Day" is — hidden on the Reception app entirely when turned off. Never affects the Super
    // Admin/MS's own "Transactions" view.
    if (hasPermission("transactions", "view") && !(isReception && settings?.showMyCollectionsPanel === false)) {
      items.push(nav(isReception ? "My Collections" : "Transactions", "pi pi-money-bill", "/transactions"));
    }
    if (isReception) items.push(nav("Day List", "pi pi-list", "/patient-list"));
    if (isReception) items.push(nav("My Ledger", "pi pi-wallet", "/my-ledger"));
    if (hasPermission("ambulance", "view")) items.push(nav("Ambulance", "pi pi-car", "/ambulance"));
    if (hasAnyPerm("pharmacycatalog", ["view", "manage"]) || hasAnyPerm("pharmacydispense", ["view", "create"])) {
      items.push(nav("Pharmacy", "pi pi-box", "/pharmacy"));
    }

    const reports = [
      hasPermission("financialreports", "view") && nav("Revenue Dashboard", "pi pi-chart-bar", "/dashboard"),
      hasPermission("financialreports", "view") && nav("Financial Report", "pi pi-file-export", "/report/financial"),
      hasPermission("financialreports", "view") && nav("Emergency Daily Report", "pi pi-bolt", "/emergency-report"),
      hasPermission("financialreports", "view") && nav("Department Reports", "pi pi-building", "/department-reports"),
      hasPermission("financialreports", "view") && nav("Lab Details", "pi pi-chart-scatter", "/lab-details"),
      (hasPermission("patients", "view") || hasPermission("financialreports", "view")) && nav("Daily Patient List", "pi pi-list", "/patient-list"),
      hasPermission("reconciliation", "create") && nav("Daily Closing", "pi pi-calculator", "/reconciliation"),
      hasPermission("reconciliation", "create") && nav("Employee Ledger", "pi pi-book", "/ledger"),
      hasPermission("healthcard", "view") && nav("Health Card Claims", "pi pi-id-card", "/health-card"),
    ].filter(Boolean);
    if (reports.length) items.push({ label: "Reports", icon: "pi pi-chart-bar", items: reports });

    if (hasPermission("expenses", "view")) items.push(nav("Expenses", "pi pi-wallet", "/expenses"));

    // Super Admin only: user accounts, system config.
    // Laboratory module: Super Admin only (the Medical Superintendent has no laboratory access).
    if (userRole === "admin") {
      // One page, so a plain link (no dropdown). Lab Orders / Samples / Results / Reports are the technician's work: not offered to the
      // Super Admin (nav() drops them too). Lab Backup is in System Config > Data & Backup; laboratory configuration in Configuration.
      items.push(nav("Laboratory", "pi pi-flask", "/lms/dashboard"));
    }
    if (userRole === "admin") items.push(nav("User Management", "pi pi-user-edit", "/staff"));
    // Hospital Setup (fees & types) now lives INSIDE System Config as one of its sections, not as its
    // own top-level tab — so it needs the same gate System Config has. The MS needs this too: they are
    // the role allowed to set the day-end closing time (HospitalSetup's own canEditClosing says so), so
    // staffRole "admin" gets System Config even without an explicit permissions.system.view grant.
    if (hasPermission("system", "view") || staffRole === "admin") items.push(nav("System Config", "pi pi-cog", "/system"));

    // Printing has ONE home per role. Admin/MS: the Hospital Configuration page (its Printing tab
    // carries the full print management) — link it, or the page is unreachable. Desk roles flow
    // through this same tail, so they get their day-to-day Printer screen here instead.
    if (userRole === "admin" || staffRole === "admin") {
      items.push(nav("Configuration", "pi pi-wrench", "/configuration"));
    }
    // (Desk roles have no Printer menu entry: printers and desk document types are set by the admin under Configuration → Printing.)

    return items.filter(Boolean);
  };

  // Station identity from the build (preload appMode): SERVER = blue, RECEPTION CLIENT = amber, LABORATORY = green,
  // MS APP = pink. Makes it obvious at a glance which app this window is.
  const station = isClientApp
    ? { short: "Reception", icon: "pi-desktop", bar: "#f59e0b", tint: "#fffbeb", border: "#f59e0b" }
    : isLabApp
      ? { short: "Laboratory", icon: "pi-flask", bar: "#059669", tint: "#ecfdf5", border: "#059669" }
      : isMsApp
        ? { short: "MS", icon: "pi-user-edit", bar: "#be185d", tint: "#fdf2f8", border: "#be185d" }
        : isPharmacyApp
          ? { short: "Pharmacy", icon: "pi-box", bar: "#ea580c", tint: "#fff7ed", border: "#ea580c" }
          : { short: "Server", icon: "pi-server", bar: "#2563eb", tint: "#eff6ff", border: "#2563eb" };

  const start = (
    <div className="flex items-center gap-2.5 pl-1 pr-3">
      {/* Subtle station identifier: a colored ring + tiny corner dot on the logo (server = blue, client = amber, MS = pink). */}
      <div className="relative shrink-0" title={isClientApp ? "Reception Desk (Client)" : isLabApp ? "Laboratory Desk" : isMsApp ? "Medical Superintendent App" : isPharmacyApp ? "Pharmacy Desk" : "Server Station"}>
        <div
          className="flex items-center justify-center h-10 w-10 rounded-xl bg-white"
          style={{ boxShadow: "0 2px 8px rgba(30,58,138,0.15)", border: `2px solid ${station.bar}` }}
        >
          <img
            src={settings?.logo || DEFAULT_LOGO}
            alt="Logo"
            style={{ width: 28, height: 28, objectFit: "contain" }}
          />
        </div>
        <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full"
          style={{ background: station.bar, border: "2px solid #fff" }} />
      </div>
      <div className="hidden sm:flex flex-col leading-tight">
        <span className="font-extrabold text-sm" style={{ color: "#1e3a8a" }}>
          {settings?.clinicName || "Hospital Management System"}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "#2563eb", opacity: 0.7 }}>
          {isLabApp ? "Laboratory" : "OPD & Revenue"}
        </span>
      </div>
    </div>
  );

  const isAdmin = userRole === "admin";
  // The Medical Superintendent is a STAFF account whose staffRole is "admin" (that's how the server grants
  // its elevated powers). Only the real Super Admin signs in via /admin/login (userRole === "admin"), so a
  // staffRole of "admin" must read as Medical Superintendent — never "Super Admin".
  const roleLabel = isAdmin
    ? ROLE_LABELS.admin
    : staffRole === "admin"
      ? ROLE_LABELS.ms
      : (ROLE_LABELS[staffRole] || "User");

  // Identity shown on the account chip. Fall back to the role when no name was stored (older sessions
  // signed in before name was captured — a re-login refreshes it).
  const accountName = (displayName || "").trim() || roleLabel;
  // Two letters: the first letter of the first two words ("Ali Khan" -> AK), or the first two letters of a
  // single word ("admin" -> AD).
  const nameWords = accountName.split(/\s+/).filter(Boolean);
  const accountInitials = (nameWords.length > 1
    ? nameWords.slice(0, 2).map((w) => w[0]).join("")
    : (nameWords[0] || "U").slice(0, 2)
  ).toUpperCase();

  // Account dropdown — password change is available to every role EXCEPT the Pharmacist, by project
  // decision: only the Super Admin may change a pharmacist's password (User Management > Staff >
  // Reset Password), never the pharmacist themselves. Account edit + system config are Super-Admin-only.
  // Keeps a single tidy menu instead of a row of loose icon buttons.
  const accountMenuModel = [
    { template: () => (
        <div className="px-4 pt-4 pb-3" style={{ background: "linear-gradient(135deg,#eff6ff,#e0e7ff)" }}>
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center h-12 w-12 rounded-full text-white font-bold text-lg shrink-0"
              style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)", boxShadow: "0 4px 10px rgba(37,99,235,0.3)" }}>
              {accountInitials}
            </span>
            <div className="min-w-0">
              <div className="font-bold text-base leading-tight truncate" style={{ color: "#1e3a8a" }} title={accountName}>{accountName}</div>
              {accountHandle ? (
                <div className="flex items-center gap-1 text-xs text-gray-500 truncate mt-1" title={accountHandle}>
                  <i className="pi pi-user" style={{ fontSize: "0.65rem" }} />
                  <span className="truncate">{accountHandle}</span>
                </div>
              ) : null}
            </div>
          </div>
          {/* What this account is, and which desk it is signed in on. */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide"
              style={{ background: "rgba(37,99,235,0.12)", color: "#1d4ed8" }}>
              <i className="pi pi-id-card" style={{ fontSize: "0.65rem" }} />
              {roleLabel}
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide"
              style={{ background: station.tint, color: station.bar, border: `1px solid ${station.border}33` }}>
              <i className={`pi ${station.icon}`} style={{ fontSize: "0.65rem" }} />
              {station.short} {isClientApp || isLabApp || isMsApp || isPharmacyApp ? "Desk" : "Station"}
            </span>
          </div>
        </div>
      ) },
    { separator: true },
    ...(staffRole !== "pharmacist" ? [{ label: "Change Password", icon: "pi pi-key", command: () => setShowChangePw(true) }] : []),
    ...(isAdmin ? [{ label: "My Account", icon: "pi pi-user-edit", command: () => setShowMyAccount(true) }] : []),
    ...(isAdmin && !isLabApp ? [{ label: "System Configuration", icon: "pi pi-cog", command: handleSetting }] : []),
    { label: "Refresh Page", icon: "pi pi-refresh", command: handleRefresh },
    { separator: true },
    { label: "Logout", icon: "pi pi-sign-out", command: handleLogout },
    { separator: true },
    // Who supports this system, reachable from anywhere in it. A desk that hits trouble at 2am should
    // not have to find a contract to know who to ring.
    { template: () => (
      <button
        type="button"
        onClick={() => window.electronAPI?.openExternal?.(DOONKHAV_URL)}
        className="w-full text-left px-3 py-2 transition-colors hover:bg-gray-50"
        title="Open doonkhav.com"
      >
        <div className="text-[11px] text-gray-400 leading-tight">Powered by</div>
        <div className="text-xs font-semibold leading-tight" style={{ color: "#334155" }}>
          {DOONKHAV_NAME} <i className="pi pi-external-link" style={{ fontSize: "0.6rem" }} />
        </div>
        <div className="text-[11px] text-gray-400 leading-tight">Support: {DOONKHAV_PHONE}</div>
      </button>
    ) },
  ];

  const end = (
    <div className="flex gap-2 items-center pr-1">
      <Menu model={accountMenuModel} popup ref={accountMenuRef} id="account-menu" style={{ width: "19rem" }} />
      {/* Quick reload — one click, always to hand next to the account chip. */}
      <button
        type="button"
        aria-label="Reload page"
        title="Reload page"
        onClick={handleRefresh}
        className="flex items-center justify-center h-9 w-9 rounded-full border transition-all hover:shadow-sm active:scale-95"
        style={{ borderColor: "#e5edfb", background: "#fff", color: "#2563eb" }}
      >
        <i className="pi pi-refresh" />
      </button>
      <button
        type="button"
        aria-label="Account menu"
        aria-haspopup="true"
        title={`${accountName} · ${roleLabel}`}
        onClick={(e) => accountMenuRef.current?.toggle(e)}
        className="flex items-center justify-center rounded-full p-1 border transition-all hover:shadow-sm"
        style={{ borderColor: "#e5edfb", background: "#fff" }}
      >
        <span className="flex items-center justify-center h-9 w-9 rounded-full text-white font-bold text-sm shrink-0"
          style={{ background: "linear-gradient(135deg, #2563eb, #1e40af)", boxShadow: "0 2px 6px rgba(37,99,235,0.28)" }}>
          {accountInitials}
        </span>
      </button>
    </div>
  );

  const barReady = userLoaded && (!!settings || settingsGrace);

  return (
    <div className="bg-white" style={{ opacity: barReady ? 1 : 0, transition: "opacity 160ms ease" }}>
      <Menubar
        model={menuItems()}
        start={start}
        end={end}
        className="bg-white"
        /**
         * Accessibility hardening:
         * Ensure the actionable anchor is never marked aria-hidden,
         * which triggers Chrome's "Blocked aria-hidden on a <a> element..." warning
         * when it receives focus.
         */
        pt={{
          action: { "aria-hidden": "false" }, // affect <a data-pc-section="action">
        }}
      />

      <ChangePasswordDialog visible={showChangePw} onHide={() => setShowChangePw(false)} />
      {userRole === "admin" && (
        <MyAccountDialog visible={showMyAccount} onHide={() => setShowMyAccount(false)} />
      )}
    </div >
  );
}
