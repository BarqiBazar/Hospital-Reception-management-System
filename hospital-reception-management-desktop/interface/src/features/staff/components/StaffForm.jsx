import { useState, useContext, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { InputMask } from "primereact/inputmask";
import { Button } from "primereact/button";
import { InputNumber } from "primereact/inputnumber";
import { Password } from "primereact/password";
import { Checkbox } from "primereact/checkbox";
import { Dropdown } from "primereact/dropdown";

import { useStaff } from "../hooks/useStaff";
import { useAuth } from "@/hooks/useAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

// A receptionist works ONE desk type (paper-slip model).
const OPD_TYPE_OPTIONS = [
  { label: "General OPD", value: "general" },
  { label: "Emergency OPD", value: "emergency" },
  { label: "Specialist OPD", value: "specialist" },
];
const STAFF_ROLE_OPTIONS = [
  { label: "Medical Superintendent", value: "admin" },
  { label: "Receptionist", value: "receptionist" },
  { label: "Accountant", value: "accountant" },
];

// Modules that exist in the new flow (old catalogs — lab/procedure/OPD/doctor/appointments — are gone).
const MODULES = [
  { key: "feecollection", label: "Registration & Fees", actions: ["create", "view"] },
  { key: "patients", label: "Patient Records", actions: ["create", "view", "edit", "delete"] },
  { key: "transactions", label: "View Collections", actions: ["view"] },
  { key: "reconciliation", label: "Daily Closing", actions: ["create", "view"] },
  { key: "financialreports", label: "Reports (Revenue / Emergency)", actions: ["create", "view"] },
  { key: "salesummary", label: "Sale Summary", actions: ["create", "view"] },
  { key: "expenses", label: "Expenses", actions: ["create", "view", "edit", "delete"] },
  { key: "staff", label: "Staff Overview", actions: ["view"] },
  { key: "dashboard", label: "Home", actions: ["view"] },
  { key: "settings", label: "App Settings", actions: ["view"] },
];
const ACTIONS = ["create", "view", "edit", "delete"];
const ACTION_LABEL = { create: "Create", view: "View", edit: "Edit", delete: "Delete" };

// Sensible defaults per role — applied automatically when the role is chosen.
const ROLE_PRESETS = {
  admin: { patients: ["view"], transactions: ["view"], financialreports: ["create", "view"], salesummary: ["create", "view"], reconciliation: ["view"], staff: ["view"], dashboard: ["view"] },
  receptionist: { feecollection: ["create", "view"], patients: ["create", "view", "edit"], transactions: ["view"], dashboard: ["view"] },
  accountant: { transactions: ["view"], reconciliation: ["create", "view"], financialreports: ["create", "view"], salesummary: ["create", "view"], expenses: ["create", "view", "edit", "delete"], dashboard: ["view"] },
};

const buildFromPreset = (role, seed) =>
  MODULES.reduce((acc, { key, actions }) => {
    acc[key] = actions.reduce((a, action) => {
      const forced = key === "settings" && action === "view";
      const fromSeed = seed?.permissions?.[key]?.[action];
      a[action] = forced ? true : (seed ? !!fromSeed : (ROLE_PRESETS[role]?.[key] || []).includes(action));
      return a;
    }, {});
    return acc;
  }, {});

/** Create / edit a staff account — new-flow permissions, auto-set by role. */
export const StaffForm = ({ initialData = null, onSuccess = null, onCancel = null, mode = "create" }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isAdmin } = useAuth();
  const roleOptions = isAdmin ? STAFF_ROLE_OPTIONS : STAFF_ROLE_OPTIONS.filter((o) => o.value !== "admin");
  const { createStaff, isLoading, updateStaff } = useStaff();

  const [formData, setFormData] = useState({
    name: initialData?.name || "",
    cnic: initialData?.cnic || "",
    contactNumber: initialData?.contactNumber || "",
    username: initialData?.username || "",
    password: "",
    salary: initialData?.salary || null,
    staffRole: initialData?.staffRole || "receptionist",
    opdType: initialData?.opdType || "general",
    permissions: buildFromPreset(initialData?.staffRole || "receptionist", initialData),
  });

  // On a NEW form, seed permissions from the default role's preset (automated).
  useEffect(() => {
    if (!initialData) setFormData((p) => ({ ...p, permissions: buildFromPreset(p.staffRole, null) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (patch) => setFormData((prev) => ({ ...prev, ...patch }));
  const setRole = (role) => setFormData((prev) => ({ ...prev, staffRole: role, permissions: buildFromPreset(role, null) }));

  const toggle = (key, action) => setFormData((prev) => ({
    ...prev, permissions: { ...prev.permissions, [key]: { ...prev.permissions[key], [action]: !prev.permissions[key][action] } },
  }));
  const toggleRow = (key, on) => setFormData((prev) => {
    const mod = MODULES.find((m) => m.key === key);
    const next = { ...prev.permissions[key] };
    mod.actions.forEach((a) => { next[a] = key === "settings" && a === "view" ? true : on; });
    return { ...prev, permissions: { ...prev.permissions, [key]: next } };
  });
  const rowAllOn = (key) => MODULES.find((m) => m.key === key).actions.every((a) => formData.permissions[key]?.[a]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = mode === "edit" && initialData?._id ? await updateStaff(initialData._id, formData) : await createStaff(formData);
      showGlobalToast({ severity: "success", summary: "Success", detail: `${res?.message}`, life: 3000 });
      if (mode !== "edit") setFormData({ name: "", cnic: "", contactNumber: "", username: "", password: "", salary: null, staffRole: "receptionist", opdType: "general", permissions: buildFromPreset("receptionist", null) });
      onSuccess?.();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: `${error?.response?.data?.message}`, life: 3000 });
    }
  };

  const lbl = "block text-sm font-semibold text-gray-600 mb-1";

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4">
      {/* Account details — compact grid, full width */}
      <div className="card p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">Account details</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div><label className={lbl}>Name</label><InputText value={formData.name} onChange={(e) => set({ name: e.target.value })} placeholder="Full name" required className="w-full" /></div>
          <div><label className={lbl}>CNIC</label><InputMask value={formData.cnic} onChange={(e) => set({ cnic: e.value })} mask="99999-9999999-9" placeholder="99999-9999999-9" required className="w-full" /></div>
          <div><label className={lbl}>Contact Number</label><InputText value={formData.contactNumber} onChange={(e) => set({ contactNumber: e.target.value })} keyfilter={/[\d+\-\s]/} placeholder="e.g. 0300-1234567" required className="w-full" /></div>
          <div><label className={lbl}>Salary</label><InputNumber value={formData.salary} onValueChange={(e) => set({ salary: e.value })} min={0} minFractionDigits={0} maxFractionDigits={0} placeholder="Monthly salary" className="w-full" inputClassName="w-full" /></div>
          <div><label className={lbl}>Username</label><InputText value={formData.username} onChange={(e) => set({ username: e.target.value })} placeholder="Login username" required className="w-full" /></div>
          <div><label className={lbl}>Password</label><Password value={formData.password} onChange={(e) => set({ password: e.target.value })} toggleMask feedback={false} minLength={6} placeholder={mode === "edit" ? "Leave blank to keep" : "Set a password"} className="w-full" inputClassName="w-full" /></div>
          <div><label className={lbl}>Role</label><Dropdown value={formData.staffRole} options={roleOptions} onChange={(e) => setRole(e.value)} className="w-full" /></div>
          {formData.staffRole === "receptionist" && (
            <div><label className={lbl}>OPD Desk</label><Dropdown value={formData.opdType} options={OPD_TYPE_OPTIONS} onChange={(e) => set({ opdType: e.value })} placeholder="Which desk" className="w-full" /></div>
          )}
        </div>
      </div>

      {/* Permissions — full-width, auto-set by role */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <div className="font-semibold">Permissions</div>
            <div className="text-xs text-gray-500">Set automatically from the role — adjust below if needed.</div>
          </div>
          <Button type="button" label={`Reset to ${formData.staffRole} defaults`} icon="pi pi-bolt" size="small" outlined
            onClick={() => set({ permissions: buildFromPreset(formData.staffRole, null) })} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-gray-500" style={{ borderBottom: "2px solid #eef2f6" }}>
                <th className="text-left py-2 px-2 font-semibold">Module</th>
                <th className="py-2 px-2 font-semibold text-center w-16">All</th>
                {ACTIONS.map((a) => <th key={a} className="py-2 px-2 font-semibold text-center w-20">{ACTION_LABEL[a]}</th>)}
              </tr>
            </thead>
            <tbody>
              {MODULES.map(({ key, label, actions }) => (
                <tr key={key} className="hover:bg-blue-50/40" style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td className="py-1.5 px-2 font-medium text-gray-700">{label}</td>
                  <td className="py-1.5 px-2 text-center"><Checkbox checked={rowAllOn(key)} onChange={(e) => toggleRow(key, e.checked)} disabled={key === "settings"} /></td>
                  {ACTIONS.map((a) => (
                    <td key={a} className="py-1.5 px-2 text-center">
                      {actions.includes(a)
                        ? <Checkbox checked={!!formData.permissions[key]?.[a]} onChange={() => toggle(key, a)} disabled={key === "settings" && a === "view"} />
                        : <span className="text-gray-300">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-2 justify-end">
        {onCancel && <Button type="button" label="Cancel" severity="secondary" outlined icon="pi pi-times" onClick={onCancel} />}
        <Button type="submit" label={mode === "edit" ? "Save Changes" : "Create User"} icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"} loading={isLoading} disabled={isLoading} />
      </div>
    </form>
  );
};
