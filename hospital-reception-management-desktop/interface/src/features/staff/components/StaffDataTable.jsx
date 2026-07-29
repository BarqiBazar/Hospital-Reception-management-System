import { useState, useEffect, useContext, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { ConfirmDialog } from "primereact/confirmdialog";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { Password } from "primereact/password";
import { Tag } from "primereact/tag";

import { DeleteStaffDialog } from "./DeleteStaffDialog";
import { EditStaffDialog } from "./EditStaffDialog";
import { StaffForm } from "./StaffForm";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { useStaff } from "../hooks/useStaff";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { exportTablePdf, exportTableCsv } from "@/utils/exportDocument";

const ROLE_TAG = {
  admin: { label: "Medical Supt.", severity: "info" },
  accountant: { label: "Accountant", severity: "success" },
  receptionist: { label: "Receptionist", severity: "warning" },
};

// OPD desk labels + colours, shown for receptionists so their assigned access is clear at a glance.
const DESK = {
  general: { label: "General", color: "#2563eb", bg: "#eff6ff" },
  emergency: { label: "Emergency", color: "#b4413c", bg: "#fef2f2" },
  specialist: { label: "Specialist", color: "#7c3aed", bg: "#f5f3ff" },
  laboratory: { label: "Laboratory", color: "#0891b2", bg: "#ecfeff" },
};

const ROLE_OPTIONS = [
  { label: "Medical Supt.", value: "admin" },
  { label: "Accountant", value: "accountant" },
  { label: "Receptionist", value: "receptionist" },
];
const DESK_OPTIONS = Object.entries(DESK).map(([value, d]) => ({ label: d.label, value }));

const money = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);

// The desks a user may work. A receptionist has either one `opdType` or several `allowedOpds`.
const desksOf = (u) => {
  if (u?.staffRole !== "receptionist") return [];
  const multi = Array.isArray(u.allowedOpds) ? u.allowedOpds.filter(Boolean) : [];
  return multi.length ? multi : (u.opdType ? [u.opdType] : []);
};

// `lastLogin` is "N/A" until the account is first used, so guard before parsing.
const loginDate = (u) => {
  const raw = u?.lastLogin;
  if (!raw || raw === "N/A") return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};
const fmtDateTime = (d) =>
  d ? new Intl.DateTimeFormat("en-PK", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(d) : "";
const relative = (d) => {
  if (!d) return "";
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return days < 30 ? `${days}d ago` : `${Math.round(days / 30)}mo ago`;
};

const StatTile = ({ label, value, sub, icon, tone }) => (
  <div className="card p-3 flex items-center gap-3">
    <span className="flex items-center justify-center h-10 w-10 rounded-lg shrink-0" style={{ background: tone.bg, color: tone.fg }}>
      <i className={`pi ${icon}`} style={{ fontSize: "1.15rem" }} />
    </span>
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-bold leading-tight truncate">{value}</div>
      {sub ? <div className="text-xs text-gray-400 truncate">{sub}</div> : null}
    </div>
  </div>
);

export const StaffDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { deleteStaff, getAllStaff, isLoading, updateStaff } = useStaff();
  const { settings } = useSettings();

  const [staffMembers, setStaffMembers] = useState([]);
  const [editingStaffMember, setEditingStaffMember] = useState(null);
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);
  const [staffToDelete, setStaffToDelete] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetting, setResetting] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  // table controls — the list is small (tens of accounts), so it is filtered and paged in the browser.
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState(null);
  const [deskFilter, setDeskFilter] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);

  const loadStaff = async () => {
    try {
      const response = await getAllStaff();
      setStaffMembers(Array.isArray(response) ? response : []);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load staff" });
    }
  };

  useEffect(() => { loadStaff(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // Live refresh: reflect account changes made on another station immediately.
  useLiveRefresh("staff", () => loadStaff());

  const rowsFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffMembers.filter((u) => {
      if (roleFilter && u.staffRole !== roleFilter) return false;
      if (deskFilter && !desksOf(u).includes(deskFilter)) return false;
      if (!q) return true;
      const hay = [u.name, u.username, ROLE_TAG[u.staffRole]?.label || u.staffRole, u.cnic, u.contactNumber]
        .filter(Boolean).join(" ").toLowerCase();
      return q.split(/\s+/).every((t) => hay.includes(t));
    });
  }, [staffMembers, search, roleFilter, deskFilter]);

  // Reset to the first page whenever the filters change the result set.
  useEffect(() => { setFirst(0); }, [search, roleFilter, deskFilter]);

  const stats = useMemo(() => {
    const byRole = { admin: 0, accountant: 0, receptionist: 0 };
    let never = 0;
    let payroll = 0;
    for (const u of staffMembers) {
      if (byRole[u.staffRole] !== undefined) byRole[u.staffRole] += 1;
      if (!loginDate(u)) never += 1;
      payroll += Number(u.salary) || 0;
    }
    return { byRole, never, payroll };
  }, [staffMembers]);

  const handleDelete = async () => {
    try {
      await deleteStaff(staffToDelete._id);
      showGlobalToast({ severity: "success", summary: "Deleted", detail: `${staffToDelete.name} was removed.`, life: 2500 });
      setDeleteDialogVisible(false);
      setStaffToDelete(null);
      await loadStaff(); // re-read rather than splicing locally, so the list matches the server
    } catch (error) {
      showGlobalToast({
        severity: "error", summary: "Error",
        detail: error?.response?.data?.message || "Could not delete this user.",
      });
    }
  };

  // Quick reset of a user's password (Super Admin). Reuses the staff-edit endpoint with just a password.
  const handleResetPassword = async () => {
    if (!resetTarget || newPassword.length < 6) return;
    setResetting(true);
    try {
      await updateStaff(resetTarget._id, { password: newPassword });
      showGlobalToast({ severity: "success", summary: "Password reset", detail: `${resetTarget.name}'s password was updated.`, life: 3000 });
      setResetTarget(null);
      setNewPassword("");
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Reset failed", life: 3500 });
    } finally {
      setResetting(false);
    }
  };

  // ---- Export: the staff register. Credentials are never included — only who exists, their role,
  // desk access and contact details.
  // Widths are tuned so the eight columns fill an A4 LANDSCAPE page without overflowing, leaving the
  // widest share to the name (the only column with unpredictable length).
  const exportColumns = [
    { header: "Name", field: "name" },
    { header: "Username", field: "username", width: 85 },
    { header: "Role", body: (u) => ROLE_TAG[u.staffRole]?.label || u.staffRole || "Staff", width: 80 },
    { header: "Desk / Access", body: (u) => desksOf(u).map((k) => DESK[k]?.label || k).join(", ") || "—", width: 100 },
    { header: "CNIC", field: "cnic", width: 92 },
    { header: "Contact", field: "contactNumber", width: 85 },
    { header: "Salary (PKR)", body: (u) => Number(u.salary) || 0, align: "right", width: 78 },
    { header: "Last Login", body: (u) => fmtDateTime(loginDate(u)) || "Never", width: 100 },
  ];

  const runExport = (kind) => {
    const base = {
      title: "USER REGISTER",
      subtitle: [
        roleFilter ? ROLE_TAG[roleFilter]?.label : "All roles",
        deskFilter ? DESK[deskFilter]?.label + " desk" : null,
        search ? `“${search}”` : null,
      ].filter(Boolean).join("   ·   "),
      columns: exportColumns,
      rows: rowsFiltered,
      fileName: "User_Register",
    };
    if (kind === "csv") { exportTableCsv(base); return; }
    exportTablePdf({
      ...base,
      hospitalName: settings?.clinicName || "",
      badge: `${rowsFiltered.length} user${rowsFiltered.length === 1 ? "" : "s"}`,
      orientation: "landscape",
      summary: [
        { label: "Users", value: `${rowsFiltered.length}` },
        { label: "Receptionists", value: `${stats.byRole.receptionist}` },
        { label: "Accountants", value: `${stats.byRole.accountant}` },
        { label: "Never signed in", value: `${stats.never}` },
      ],
    });
  };

  // ---- column bodies
  const roleBodyTemplate = (rowData) => {
    const r = ROLE_TAG[rowData.staffRole] || { label: rowData.staffRole || "Staff", severity: "secondary" };
    return <Tag value={r.label} severity={r.severity} />;
  };

  const deskChip = (key) => {
    const d = DESK[key];
    if (!d) return null;
    return (
      <span key={key} className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold"
        style={{ color: d.color, background: d.bg, border: `1px solid ${d.color}33` }}>{d.label}</span>
    );
  };
  const accessBodyTemplate = (rowData) => {
    if (rowData.staffRole !== "receptionist") return <span className="text-gray-300">—</span>;
    const keys = desksOf(rowData);
    if (!keys.length) return <span className="text-gray-400 text-xs">Not assigned</span>;
    return <div className="flex flex-wrap gap-1">{keys.map(deskChip)}</div>;
  };

  const userBodyTemplate = (rowData) => (
    <div className="flex items-center gap-2 min-w-0">
      <span className="flex items-center justify-center h-8 w-8 rounded-full shrink-0 text-xs font-bold"
        style={{ background: "#e0e7ff", color: "#4338ca" }}>
        {(rowData.name || "?").split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
      </span>
      <div className="min-w-0">
        <div className="font-medium truncate">{rowData.name || "—"}</div>
        <div className="text-xs text-gray-400 truncate">@{rowData.username}</div>
      </div>
    </div>
  );

  // Was rendering `createdAt` under a "Last Login" header — it now reads the real lastLogin field and
  // says so plainly when the account has never been used.
  const lastLoginBodyTemplate = (rowData) => {
    const d = loginDate(rowData);
    if (!d) return <Tag value="Never signed in" severity="danger" rounded className="text-xs" />;
    return (
      <div className="leading-tight">
        <div className="text-sm">{fmtDateTime(d)}</div>
        <div className="text-xs text-gray-400">{relative(d)}</div>
      </div>
    );
  };

  const actionBodyTemplate = (rowData) => (
    <div className="flex items-center justify-center gap-1">
      <Button icon="pi pi-pencil" severity="warning" text rounded
        tooltip="Edit user & permissions" tooltipOptions={{ position: "top" }}
        onClick={() => setEditingStaffMember(rowData)} />
      <Button icon="pi pi-key" severity="info" text rounded
        tooltip="Reset password" tooltipOptions={{ position: "top" }}
        onClick={() => { setResetTarget(rowData); setNewPassword(""); }} />
      <Button icon="pi pi-trash" severity="danger" text rounded
        tooltip="Delete user" tooltipOptions={{ position: "top" }}
        onClick={() => { setStaffToDelete(rowData); setDeleteDialogVisible(true); }} />
    </div>
  );

  const header = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <span className="m-0 text-lg font-semibold">User Management({rowsFiltered.length})</span>
        <div className="flex flex-wrap items-center gap-3">
          <Dropdown value={roleFilter} options={ROLE_OPTIONS} onChange={(e) => setRoleFilter(e.value)}
            className="w-44" placeholder="All roles" showClear />
          <Dropdown value={deskFilter} options={DESK_OPTIONS} onChange={(e) => setDeskFilter(e.value)}
            className="w-44" placeholder="All desks" showClear />
          <DebouncedSearch onSearch={setSearch} placeholder="Search name, username, CNIC, contact…" delay={300} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <Button label="New User" icon="pi pi-user-plus" onClick={() => setShowCreate(true)} />
        <Button label="Export PDF" icon="pi pi-file-pdf" severity="danger" outlined onClick={() => runExport("pdf")} />
        <Button label="Export CSV" icon="pi pi-file-excel" severity="success" outlined onClick={() => runExport("csv")} />
        <span className="text-xs text-gray-400 ml-auto">Create accounts, edit permissions, reset passwords, or remove users.</span>
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <ConfirmDialog />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <StatTile label="Total users" value={staffMembers.length}
          sub={`${stats.byRole.admin} Medical Supt. · ${stats.byRole.accountant} Accountant`}
          icon="pi-users" tone={{ bg: "#e0e7ff", fg: "#4f46e5" }} />
        <StatTile label="Receptionists" value={stats.byRole.receptionist}
          sub="one per OPD desk" icon="pi-id-card" tone={{ bg: "#fef3c7", fg: "#b45309" }} />
        <StatTile label="Never signed in" value={stats.never}
          sub={stats.never ? "accounts not yet used" : "every account is active"}
          icon="pi-exclamation-circle" tone={stats.never ? { bg: "#fee2e2", fg: "#dc2626" } : { bg: "#dcfce7", fg: "#16a34a" }} />
        <StatTile label="Monthly payroll" value={money(stats.payroll)}
          sub="sum of recorded salaries" icon="pi-wallet" tone={{ bg: "#dcfce7", fg: "#16a34a" }} />
      </div>

      <div className="card">
        <DataTable
          value={rowsFiltered}
          loading={isLoading}
          dataKey="_id"
          header={header}
          showGridlines
          paginator
          first={first}
          rows={rows}
          onPage={(e) => { setFirst(e.first); setRows(e.rows); }}
          rowsPerPageOptions={[10, 25, 50, 100]}
          totalRecords={rowsFiltered.length}
          sortField="name"
          sortOrder={1}
          emptyMessage="No users match this selection."
        >
          <Column body={(row, options) => first + options.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
          <Column header="User" body={userBodyTemplate} sortable sortField="name" style={{ minWidth: "14rem" }} />
          <Column header="Role" body={roleBodyTemplate} sortable sortField="staffRole" style={{ width: "10rem" }} />
          <Column header="Desk / Access" body={accessBodyTemplate} style={{ minWidth: "11rem" }} />
          <Column field="cnic" header="CNIC" body={(r) => r.cnic || <span className="text-gray-300">—</span>} style={{ width: "11rem" }} />
          <Column field="contactNumber" header="Contact" body={(r) => r.contactNumber || <span className="text-gray-300">—</span>} style={{ width: "10rem" }} />
          <Column field="salary" header="Salary" sortable style={{ width: "9rem" }}
            body={(r) => <span className="font-semibold">{money(r.salary)}</span>} />
          <Column header="Last Login" body={lastLoginBodyTemplate} sortable sortField="lastLogin" style={{ width: "12rem" }} />
          <Column body={actionBodyTemplate} header="Actions" style={{ width: "9rem", textAlign: "center" }} />
        </DataTable>
      </div>

      <DeleteStaffDialog
        visible={deleteDialogVisible}
        staff={staffToDelete}
        onHide={() => setDeleteDialogVisible(false)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />

      <EditStaffDialog
        visible={!!editingStaffMember}
        staff={editingStaffMember}
        onHide={() => setEditingStaffMember(null)}
        onSuccess={loadStaff}
      />

      {/* Create new user */}
      <Dialog
        visible={showCreate}
        style={{ width: "92rem" }}
        breakpoints={{ "1400px": "95vw" }}
        header="New User"
        modal
        maximizable
        draggable={false}
        onHide={() => setShowCreate(false)}
      >
        <StaffForm
          mode="create"
          onSuccess={() => { setShowCreate(false); loadStaff(); }}
          onCancel={() => setShowCreate(false)}
        />
      </Dialog>

      {/* Quick reset password */}
      <Dialog
        visible={!!resetTarget}
        header={`Reset password — ${resetTarget?.name || ""}`}
        modal
        draggable={false}
        style={{ width: "24rem", maxWidth: "94vw" }}
        onHide={() => setResetTarget(null)}
      >
        <div className="p-fluid flex flex-col gap-3">
          <div>
            <label className="block text-sm font-medium mb-1">New password</label>
            <Password value={newPassword} onChange={(e) => setNewPassword(e.target.value)} toggleMask feedback={false} placeholder="Min 6 characters" autoFocus />
          </div>
          <div className="flex justify-end gap-2">
            <Button label="Cancel" severity="secondary" outlined onClick={() => setResetTarget(null)} />
            <Button label="Reset Password" icon="pi pi-key" loading={resetting} disabled={newPassword.length < 6} onClick={handleResetPassword} />
          </div>
        </div>
      </Dialog>
    </div>
  );
};
