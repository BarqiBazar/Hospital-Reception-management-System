import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { ConfirmDialog } from "primereact/confirmdialog";
import { Dialog } from "primereact/dialog";
import { Password } from "primereact/password";
import { Tag } from "primereact/tag";
import { DeleteStaffDialog } from "./DeleteStaffDialog";
import { EditStaffDialog } from "./EditStaffDialog";
import { StaffForm } from "./StaffForm";
import { FilterMatchMode } from "primereact/api";
import { DebouncedSearch } from "@/components/DebouncedSearch";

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

import { useStaff } from "../hooks/useStaff";
import { useElectronAuth } from "@/hooks/useElectronAuth";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";

import { GlobalToastContext } from "@/providers/GlobalToastProvider";

export const StaffDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [staffMembers, setStaffMembers] = useState([]);
  const [editingStaffMember, setEditingStaffMember] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    username: "",
    password: "",
    role: null,
    salary: 0,
  });
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);
  const [staffToDelete, setStaffToDelete] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [newPassword, setNewPassword] = useState("");
  const [resetting, setResetting] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const { createStaff, deleteStaff, getAllStaff, isLoading, updateStaff } =
    useStaff();
  const { authData } = useElectronAuth();

  const [filters, setFilters] = useState({
    global: { value: null, matchMode: FilterMatchMode.CONTAINS },
  });
  const onSearch = (value) => {
    setFilters((prev) => ({ ...prev, global: { ...prev.global, value: value || null } }));
  };

  useEffect(() => {
    loadStaff();
  }, []);

  // Live refresh: reflect account changes made on another station immediately.
  useLiveRefresh("staff", () => loadStaff());

  /**
   * Load Staff
   */
  const loadStaff = async () => {
    try {
      const response = await getAllStaff();
      setStaffMembers(response);
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load staff",
      });
    }
  };

  /**
   * Delete staff
   */
  const handleDelete = async () => {
    try {
      await deleteStaff(staffToDelete._id);
      setStaffMembers(
        staffMembers.filter((staff) => staff._id !== staffToDelete._id)
      );
      setDeleteDialogVisible(false);
    } catch (error) {
      console.error("Staff Deletion failed:", error);
    }
  };

  /**
   * Open edit category modal
   * @param {*} category
   */
  const handleEdit = (staff) => {
    setEditingStaffMember(staff);
    setFormData({
      name: staff.name,
      username: staff.username,
      salary: staff.salary,
      password: staff.password,
      role: staff.role,
    });
  };

  /**
   * Update Category
   */
  const handleUpdate = async () => {
    try {
      await updateStaff(editingStaffMember._id, formData);
      await loadStaff();
      setEditingStaffMember(null);
      setFormData({
        name: "",
        username: "",
        password: "",
        role: null,
        salary: 0,
      });
    } catch (error) {
      console.error("Update failed:", error);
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

  const roleBodyTemplate = (rowData) => {
    const r = ROLE_TAG[rowData.staffRole] || { label: rowData.staffRole || "Staff", severity: "secondary" };
    return <Tag value={r.label} severity={r.severity} />;
  };

  // Desk / Access — the OPD desk(s) a receptionist is assigned to (single opdType or multiple allowedOpds).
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
    const multi = Array.isArray(rowData.allowedOpds) ? rowData.allowedOpds.filter(Boolean) : [];
    const keys = multi.length ? multi : (rowData.opdType ? [rowData.opdType] : []);
    if (!keys.length) return <span className="text-gray-400 text-xs">Not assigned</span>;
    return <div className="flex flex-wrap gap-1">{keys.map(deskChip)}</div>;
  };

  const actionBodyTemplate = (rowData) => (
    <div className="flex items-center gap-2">
      <Button
        icon="pi pi-pencil"
        severity="warning"
        outlined
        rounded
        tooltip="Edit user & permissions"
        tooltipOptions={{ position: "bottom" }}
        onClick={() => handleEdit(rowData)}
      />
      <Button
        icon="pi pi-key"
        severity="info"
        outlined
        rounded
        tooltip="Reset password"
        tooltipOptions={{ position: "bottom" }}
        onClick={() => { setResetTarget(rowData); setNewPassword(""); }}
      />
      <Button
        icon="pi pi-trash"
        severity="danger"
        outlined
        rounded
        tooltip="Delete user"
        tooltipOptions={{ position: "bottom" }}
        onClick={() => {
          setStaffToDelete(rowData);
          setDeleteDialogVisible(true);
        }}
      />
    </div>
  );

  const renderHeader = () => {
    return (
      <div className="flex justify-between items-center flex-wrap gap-2">
        <div>
          <span className="m-0 text-xl font-semibold">User Management</span>
          <div className="text-xs text-gray-400">Create accounts, edit permissions, reset passwords, or remove users.</div>
        </div>
        <div className="flex items-center gap-2">
          <DebouncedSearch onSearch={onSearch} placeholder="Search by name, username or role" delay={300} />
          <Button label="New User" icon="pi pi-user-plus" onClick={() => setShowCreate(true)} />
        </div>
      </div>
    );
  };
  const header = renderHeader();

  /**
   * Format date
   *
   */
  const formatDate = (rowData) => {
    const date = new Date(rowData.createdAt);
    if (!rowData.createdAt || isNaN(date.getTime())) {
      return "N/A";
    }

    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  };

  return (
    <>
      <div className="card">
        <ConfirmDialog />
        <DataTable
          value={staffMembers}
          loading={isLoading}
          paginator
          rows={10}
          className="p-datatable-sm"
          sortField="name"
          sortOrder={1}
          stripedRows
          header={header}
          showGridlines
          globalFilterFields={["name", "username", "staffRole"]}
          filters={filters}
        >
          <Column field="name" header="Name" sortable />
          <Column field="username" header="Username" />
          <Column header="Role" body={roleBodyTemplate} sortable sortField="staffRole" />
          <Column header="Desk / Access" body={accessBodyTemplate} />
          <Column field="cnic" header="CNIC" />
          <Column field="contactNumber" header="Contact Number" />
          <Column field="salary" 
           body={(rowData) =>
            new Intl.NumberFormat("en-PK",{style: 'currency', currency: 'PKR' }).format(rowData.salary)
          }
          header="Salary" />
          <Column field="lastLogin" body={formatDate} header="Last Login" />
          <Column body={actionBodyTemplate} header="Actions" />
        </DataTable>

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
          onUpdate={handleUpdate}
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
    </>
  );
};
