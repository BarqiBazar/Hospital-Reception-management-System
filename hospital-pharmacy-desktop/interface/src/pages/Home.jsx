import { Navigate } from "react-router-dom";
import { useSettings } from "@/hooks/useSettings";
import { useAuth } from "@/hooks/useAuth";
import { RegistrationWorkspace } from "@/features/feecollection/components/RegistrationWorkspace";
import { OverviewWorkspace } from "@/features/workspace/components/OverviewWorkspace";
import { MSWorkspace } from "@/features/workspace/components/MSWorkspace";
import { ServerAddressBanner } from "@/features/system/components/ServerAddressBanner";

// Role-aware landing. Each role gets a consistent workspace: primary actions on top,
// their working table / breakdown in the middle, and a today-at-a-glance chart below.
const SUPERADMIN_ACTIONS = [
  { label: "Manage Staff", sub: "Users & permissions", icon: "pi pi-users", tone: "#2563eb", path: "/staff" },
  { label: "System Admin", sub: "Backup / restore / server", icon: "pi pi-server", tone: "#7c3aed", path: "/system" },
  { label: "Hospital Settings", sub: "Identity & branding", icon: "pi pi-cog", tone: "#0891b2", path: "/settings" },
  { label: "Revenue Dashboard", sub: "All collections", icon: "pi pi-chart-bar", tone: "#16a34a", path: "/dashboard" },
];
const MS_ACTIONS = [
  { label: "Registration", sub: "Register / collect fee", icon: "pi pi-id-card", tone: "#2563eb", path: "/registration", perm: "feecollection.create" },
  { label: "Patients", sub: "Records & history", icon: "pi pi-users", tone: "#7c3aed", path: "/patients", perm: "patients.view" },
  { label: "Transactions", sub: "All fee records", icon: "pi pi-money-bill", tone: "#0891b2", path: "/transactions", perm: "transactions.view" },
  { label: "Revenue Dashboard", sub: "Reports", icon: "pi pi-chart-bar", tone: "#16a34a", path: "/dashboard", perm: "financialreports.view" },
];
const ACCOUNTANT_ACTIONS = [
  { label: "Daily Closing", sub: "Reconcile the day's cash", icon: "pi pi-calculator", tone: "#2563eb", path: "/reconciliation" },
  { label: "Revenue Dashboard", sub: "Revenue split", icon: "pi pi-chart-bar", tone: "#16a34a", path: "/dashboard" },
  { label: "Transactions", sub: "All fee records", icon: "pi pi-money-bill", tone: "#0891b2", path: "/transactions" },
  { label: "Financial Report", sub: "Daily / monthly / yearly", icon: "pi pi-file-export", tone: "#7c3aed", path: "/report/financial" },
];

const ROLE_LABELS = {
  superadmin: "Super Admin",
  admin: "Medical Superintendent",
  accountant: "Accountant",
  receptionist: "Receptionist",
};

export default function Home() {
  const { settings } = useSettings();
  const { isAdmin, staffRole, userPermissions } = useAuth();
  const hasPerm = (p) => { if (!p) return true; const [m, a] = p.split("."); return isAdmin || userPermissions?.[m]?.[a]; };
  const msActions = MS_ACTIONS.filter((a) => hasPerm(a.perm));

  // role resolution: admin account = Super Admin; staff by staffRole.
  const view = isAdmin ? "superadmin" : staffRole || "receptionist";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  // Reception's starting screen IS the registration form for their desk(s).
  if (view === "receptionist") {
    return <RegistrationWorkspace />;
  }
  // The Pharmacist and the Laboratory Technician each have their own dashboard/worklist as their
  // real starting screen — Home below has no workspace for either role, so landing here (e.g. a
  // stored session reopening at "/" instead of going through Login's post-login redirect) showed
  // just the bare greeting with nothing underneath it. Send them on to where they actually work.
  if (view === "pharmacist") {
    return <Navigate to="/pharmacy/dashboard" replace />;
  }
  if (view === "lab_technician") {
    return <Navigate to="/lms/orders" replace />;
  }

  return (
    <div className="w-full mt-3">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="hms-page-title">{greeting}</h2>
          <p className="hms-page-subtitle">
            {settings?.clinicName || "Hospital Management System"} ·{" "}
            {new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
          </p>
        </div>
        <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-semibold"
          style={{ background: "#eff6ff", color: "#2563eb" }}>
          <i className="pi pi-user-circle" />
          {ROLE_LABELS[view] || "User"}
        </span>
      </div>

      {view === "superadmin" && <ServerAddressBanner />}

      {view === "accountant" && (
        <OverviewWorkspace quickActions={ACCOUNTANT_ACTIONS} dimension="byReceptionist" breakdownTitle="Today's cash by receptionist" />
      )}
      {view === "admin" && <MSWorkspace quickActions={msActions} />}
      {view === "superadmin" && <MSWorkspace quickActions={SUPERADMIN_ACTIONS} extended />}
    </div>
  );
}
