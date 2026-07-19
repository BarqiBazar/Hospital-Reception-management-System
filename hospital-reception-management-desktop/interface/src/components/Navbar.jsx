import { useEffect, useRef, useState } from "react";
import { Menubar } from "primereact/menubar";
import { Menu } from "primereact/menu";
import { Button } from "primereact/button";
import { useNavigate, useLocation } from "react-router-dom";
import "primeicons/primeicons.css";
import { clearAuthCache } from "../utils/auth/authStore";
import { useSettings } from "@/hooks/useSettings";
import { DEFAULT_LOGO } from "@/assets/defaultLogo";
import { ChangePasswordDialog } from "@/features/account/components/ChangePasswordDialog";
import { MyAccountDialog } from "@/features/account/components/MyAccountDialog";

const ROLE_LABELS = {
  admin: "Super Admin",
  ms: "Medical Superintendent",
  accountant: "Accountant",
  receptionist: "Receptionist",
};

export default function Navbar() {
  const { settings, isLoading: isSettingsLoading } = useSettings();
  const [permissions, setPermissions] = useState({});
  const [userRole, setUserRole] = useState("");
  const [staffRole, setStaffRole] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountHandle, setAccountHandle] = useState("");
  const [showChangePw, setShowChangePw] = useState(false);
  const [showMyAccount, setShowMyAccount] = useState(false);
  const accountMenuRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const isActive = (path) => (path === "/" ? location.pathname === "/" : location.pathname.startsWith(path));

  useEffect(() => {
    const fetchUserData = async () => {
      const token = await window.electronAPI.getUserData();
      setPermissions(token?.permissions || {});
      setUserRole(token?.role || "");
      setStaffRole(token?.staffRole || "");
      setDisplayName(token?.name || "");
      // Secondary identifier under the name: admin logs in by email, staff by username.
      setAccountHandle(token?.email || token?.username || "");
    };
    fetchUserData();
  }, []);

  const handleNavigate = (url) => navigate(url);

  const handleLogout = async () => {
    clearAuthCache();
    await window.electronAPI.deleteUserData();
    navigate("/admin/login");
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

  const hasAnyModule = (modules, action) => modules.some((m) => hasPermission(m, action));

  // Flat, role-aware navigation. Related screens are consolidated into single tabbed pages
  // (Collections, Configuration) so the header stays shallow with minimal dropdowns.
  const menuItems = () => {
    const items = [];
    const nav = (label, icon, path) => ({
      label, icon,
      command: () => handleNavigate(path),
      className: isActive(path) ? "hms-nav-active" : "",
    });

    // Accountant → a FLAT top bar (no dropdowns): they have a small, focused set of screens, with the
    // Daily Closing (cash reconciliation) front and centre. Everything is one click, nothing nested.
    if (staffRole === "accountant") {
      if (hasPermission("dashboard", "view")) items.push(nav("Home", "pi pi-home", "/"));
      if (hasPermission("reconciliation", "create")) items.push(nav("Daily Closing", "pi pi-calculator", "/reconciliation"));
      if (hasPermission("financialreports", "view")) items.push(nav("Revenue Dashboard", "pi pi-chart-bar", "/dashboard"));
      if (hasPermission("transactions", "view")) items.push(nav("Transactions", "pi pi-money-bill", "/transactions"));
      if (hasPermission("transactions", "view")) items.push(nav("Queue", "pi pi-sort-amount-down", "/queue"));
      if (hasPermission("salesummary", "create")) items.push(nav("Sale Summary", "pi pi-file", "/report/salesummary"));
      if (hasPermission("expenses", "view")) items.push(nav("Expenses", "pi pi-wallet", "/expenses"));
      items.push(nav("Doctor Schedule", "pi pi-calendar-clock", "/doctor-schedule"));
      items.push(nav("Printer", "pi pi-print", "/printer"));
      return items;
    }

    if (hasPermission("dashboard", "view")) items.push(nav("Home", "pi pi-home", "/"));
    // FRONT DESK — the daily reception tasks grouped in ONE menu so fee collection and appointment
    // booking sit right next to each other and are managed from a single place.
    const frontDesk = [
      hasAnyModule(["feecollection", "labcollection", "healthcard"], "create") && nav("Fee Collection", "pi pi-money-bill", "/collections"),
      hasPermission("appointments", "view") && nav("Appointment Booking", "pi pi-calendar-plus", "/appointments"),
      hasPermission("transactions", "view") && nav("OPD Queue", "pi pi-sort-amount-down", "/queue"),
    ].filter(Boolean);
    if (frontDesk.length) items.push({ label: "Front Desk", icon: "pi pi-desktop", items: frontDesk });
    if (hasPermission("patients", "view")) items.push(nav("Patients", "pi pi-users", "/patients"));
    items.push(nav("Doctor Schedule", "pi pi-calendar-clock", "/doctor-schedule"));
    items.push(nav("Printer", "pi pi-print", "/printer"));
    if (hasAnyModule(["opds", "visitcategories", "labtests", "procedures", "locations", "doctors"], "view"))
      items.push(nav("Configuration", "pi pi-cog", "/configuration"));
    if (hasPermission("visitcategories", "view")) items.push(nav("Hospital Setup", "pi pi-building", "/hospital-setup"));
    // View Collections — the transactions ledger (who collected, patient, amount, status). Top-level so
    // every role that can view it (incl. receptionists) reaches it in one click.
    if (hasPermission("transactions", "view")) items.push(nav("Transactions", "pi pi-money-bill", "/transactions"));

    const reports = [
      hasPermission("financialreports", "view") && nav("Revenue Dashboard", "pi pi-chart-bar", "/dashboard"),
      hasPermission("reconciliation", "create") && nav("Cash Reconciliation", "pi pi-calculator", "/reconciliation"),
      hasPermission("salesummary", "create") && nav("Sale Summary", "pi pi-file-word", "/report/salesummary"),
    ].filter(Boolean);
    if (reports.length) items.push({ label: "Reports", icon: "pi pi-chart-bar", items: reports });

    const finance = [
      hasPermission("expenses", "view") && nav("Expenses", "pi pi-wallet", "/expenses"),
      hasPermission("expensecategories", "view") && nav("Expense Categories", "pi pi-table", "/expensecategories"),
    ].filter(Boolean);
    if (finance.length) items.push({ label: "Finance", icon: "pi pi-money-bill", items: finance });

    if (hasPermission("staff", "view")) {
      items.push(nav("User Management", "pi pi-user-edit", "/staff"));
      items.push(nav("Staff Overview", "pi pi-chart-line", "/staff-overview"));
    }
    if (hasPermission("system", "view")) items.push(nav("System Config", "pi pi-cog", "/system"));

    return items;
  };

  const start = (
    <div className="flex items-center gap-2.5 pl-1 pr-3">
      <div
        className="flex items-center justify-center h-10 w-10 rounded-xl bg-white shrink-0"
        style={{ boxShadow: "0 2px 8px rgba(30,58,138,0.15)", border: "1px solid #e8eef7" }}
      >
        <img
          src={settings?.logo || DEFAULT_LOGO}
          alt="Logo"
          style={{ width: 28, height: 28, objectFit: "contain" }}
        />
      </div>
      <div className="hidden sm:flex flex-col leading-tight">
        <span className="font-extrabold text-sm" style={{ color: "#1e3a8a" }}>
          {settings?.clinicName || "Hospital Management System"}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "#2563eb", opacity: 0.7 }}>
          OPD &amp; Revenue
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
  const accountInitials = accountName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "U";

  // Account dropdown — password change is available to EVERY role; account edit + system config are
  // Super-Admin-only. Keeps a single tidy menu instead of a row of loose icon buttons.
  const accountMenuModel = [
    { template: () => (
        <div className="flex items-center gap-3 px-4 py-4" style={{ background: "linear-gradient(135deg,#eff6ff,#e0e7ff)" }}>
          <span className="flex items-center justify-center h-12 w-12 rounded-full text-white font-bold text-lg shrink-0"
            style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)", boxShadow: "0 4px 10px rgba(37,99,235,0.3)" }}>
            {accountInitials}
          </span>
          <div className="min-w-0">
            <div className="font-bold leading-tight truncate" style={{ color: "#1e3a8a" }} title={accountName}>{accountName}</div>
            <div className="mt-0.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
              style={{ background: "rgba(37,99,235,0.12)", color: "#1d4ed8" }}>
              <i className="pi pi-id-card" style={{ fontSize: "0.6rem" }} />
              {roleLabel}
            </div>
            {accountHandle ? (
              <div className="text-[11px] text-gray-500 truncate mt-1" title={accountHandle}>{accountHandle}</div>
            ) : null}
          </div>
        </div>
      ) },
    { separator: true },
    { label: "Change Password", icon: "pi pi-key", command: () => setShowChangePw(true) },
    ...(isAdmin ? [{ label: "My Account", icon: "pi pi-user-edit", command: () => setShowMyAccount(true) }] : []),
    ...(isAdmin ? [{ label: "System Configuration", icon: "pi pi-cog", command: handleSetting }] : []),
    { label: "Refresh Page", icon: "pi pi-refresh", command: handleRefresh },
    { separator: true },
    { label: "Logout", icon: "pi pi-sign-out", command: handleLogout },
  ];

  const end = (
    <div className="flex gap-2 items-center pr-1">
      <Menu model={accountMenuModel} popup ref={accountMenuRef} id="account-menu" />
      <button
        type="button"
        aria-label="Account menu"
        aria-haspopup="true"
        title={`${accountName} · ${roleLabel}`}
        onClick={(e) => accountMenuRef.current?.toggle(e)}
        className="group flex items-center gap-2.5 rounded-full pl-1 pr-2.5 py-1 border transition-all hover:shadow-sm"
        style={{ borderColor: "#e5edfb", background: "#fff" }}
      >
        <span className="flex items-center justify-center h-9 w-9 rounded-full text-white font-bold text-sm shrink-0"
          style={{ background: "linear-gradient(135deg, #2563eb, #1e40af)", boxShadow: "0 2px 6px rgba(37,99,235,0.28)" }}>
          {accountInitials}
        </span>
        <span className="hidden md:flex flex-col items-start leading-tight max-w-[11rem]">
          <span className="text-sm font-semibold truncate w-full" style={{ color: "#1e3a8a" }}>{accountName}</span>
          <span className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: "#2563eb", opacity: 0.7 }}>{roleLabel}</span>
        </span>
        <i className="pi pi-chevron-down hidden md:inline text-[10px] transition-transform group-hover:translate-y-0.5" style={{ color: "#94a3b8" }} />
      </button>
    </div>
  );

  return (
    <div className="bg-white">
      {/* <Menubar model={menuItems()} start={start} end={end} className="bg-white" /> */}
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
