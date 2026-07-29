import { useState, useContext, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { InputMask } from "primereact/inputmask";
import { Button } from "primereact/button";
import { InputNumber } from "primereact/inputnumber";
import { Password } from "primereact/password";
import { Checkbox } from "primereact/checkbox";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";

import { useStaff } from "../hooks/useStaff";
import { useAuth } from "@/hooks/useAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

// A receptionist works ONE desk type (paper-slip model).
const OPD_TYPE_OPTIONS = [
  { label: "General OPD", value: "general" },
  { label: "Emergency OPD", value: "emergency" },
  { label: "Specialist OPD", value: "specialist" },
  { label: "Laboratory", value: "laboratory" },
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
  // No "settings" module: hospital identity / fees / appointment configuration is Super-Admin-only
  // (the server refuses staff writes), and the Super Admin bypasses this matrix entirely. It used to
  // be listed here AND force-granted to everyone, which made the System Settings screen the landing
  // page for any account that had no other permission.
];
const ACTIONS = ["create", "view", "edit", "delete"];
const ACTION_LABEL = { create: "Create", view: "View", edit: "Edit", delete: "Delete" };

// Sensible defaults per role — applied automatically when the role is chosen.
const ROLE_PRESETS = {
  admin: { patients: ["view"], transactions: ["view"], financialreports: ["create", "view"], salesummary: ["create", "view"], reconciliation: ["view"], staff: ["view"], dashboard: ["view"] },
  receptionist: { feecollection: ["create", "view"], patients: ["create", "view", "edit"], transactions: ["view"], dashboard: ["view"] },
  accountant: { transactions: ["view"], reconciliation: ["create", "view"], financialreports: ["create", "view"], salesummary: ["create", "view"], expenses: ["create", "view", "edit", "delete"], dashboard: ["view"] },
};

/**
 * Build the permission matrix for the form.
 *
 * When `seed` is an existing account we show ITS permissions; otherwise we apply the role preset.
 * The distinction matters: an account created before the permission model existed (or seeded by a
 * script) has no `permissions` object at all. Reading every missing flag as `false` meant that simply
 * opening such a user and pressing Save silently stripped their entire access — which is exactly how
 * a receptionist ended up with nothing but a settings flag. A seed with no permissions is treated as
 * "not set yet" and falls back to the role preset.
 */
const buildFromPreset = (role, seed) => {
  const existing = seed?.permissions && Object.keys(seed.permissions).length ? seed.permissions : null;
  return MODULES.reduce((acc, { key, actions }) => {
    acc[key] = actions.reduce((a, action) => {
      a[action] = existing
        ? !!existing[key]?.[action]
        : (ROLE_PRESETS[role]?.[key] || []).includes(action);
      return a;
    }, {});
    return acc;
  }, {});
};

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
    // One or more OPD desks the user may register/collect under (multi-OPD).
    allowedOpds: (initialData?.allowedOpds?.length ? initialData.allowedOpds : (initialData?.opdType ? [initialData.opdType] : ["general"])),
    opdType: initialData?.opdType || (initialData?.allowedOpds?.[0]) || "general",
    permissions: buildFromPreset(initialData?.staffRole || "receptionist", initialData),
  });
  // Desk control mode: "single" reception (one desk) or "multi" reception (several / all desks).
  const [deskMode, setDeskMode] = useState((initialData?.allowedOpds?.length || 1) > 1 ? "multi" : "single");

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
      if (mode !== "edit") { setFormData({ name: "", cnic: "", contactNumber: "", username: "", password: "", salary: null, staffRole: "receptionist", allowedOpds: ["general"], opdType: "general", permissions: buildFromPreset("receptionist", null) }); setDeskMode("single"); }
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
          {/* OPD desk access: single-desk (one reception) or multi-desk (several / all). The user can
              register patients at the desks selected here (receptionists + any role granted Registration). */}
          {(formData.staffRole === "receptionist" || formData.permissions?.feecollection?.create) && (
            <div className="sm:col-span-2 lg:col-span-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label className={lbl + " mb-0"}>OPD Desk Access <span className="text-gray-400 font-normal">— which desk(s) this user can register at</span></label>
                <SelectButton
                  value={deskMode}
                  options={[{ label: "Single desk", value: "single" }, { label: "Multiple desks", value: "multi" }]}
                  allowEmpty={false}
                  onChange={(e) => {
                    if (!e.value) return;
                    setDeskMode(e.value);
                    if (e.value === "single") { const one = formData.allowedOpds?.[0] || "general"; set({ allowedOpds: [one], opdType: one }); }
                  }}
                  pt={{ button: { className: "text-xs px-3 py-1" } }}
                />
              </div>

              {deskMode === "single" ? (
                /* Single reception — exactly one desk */
                <SelectButton value={formData.allowedOpds?.[0] || null} options={OPD_TYPE_OPTIONS}
                  onChange={(e) => e.value && set({ allowedOpds: [e.value], opdType: e.value })}
                  pt={{ root: { className: "flex flex-wrap gap-1.5" }, button: { className: "px-4" } }} />
              ) : (
                /* Multi reception — several specific desks, or All */
                <>
                  <div className="flex items-center gap-1 mb-1.5">
                    <Button type="button" label="All OPDs" icon="pi pi-check-circle" size="small" text
                      onClick={() => set({ allowedOpds: OPD_TYPE_OPTIONS.map((o) => o.value), opdType: "general" })} />
                    <Button type="button" label="Clear" icon="pi pi-times" size="small" text severity="secondary"
                      onClick={() => set({ allowedOpds: [], opdType: "" })} />
                  </div>
                  <SelectButton value={formData.allowedOpds} options={OPD_TYPE_OPTIONS} multiple
                    onChange={(e) => set({ allowedOpds: e.value || [], opdType: (e.value && e.value[0]) || "" })}
                    pt={{ root: { className: "flex flex-wrap gap-1.5" }, button: { className: "px-4" } }} />
                </>
              )}

              <div className="text-xs text-gray-400 mt-1">
                {formData.allowedOpds?.length
                  ? `${deskMode === "single" ? "Single desk" : `${formData.allowedOpds.length} desks`}: ${formData.allowedOpds.join(", ")}`
                  : "No desk assigned — defaults to General."}
              </div>
            </div>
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
        {/* An account with nothing ticked can sign in but do nothing — say so rather than letting it
            save quietly. "Reset to defaults" above repairs it in one click. */}
        {!MODULES.some(({ key }) => Object.values(formData.permissions?.[key] || {}).some(Boolean)) && (
          <div className="flex items-start gap-2 rounded-lg border p-2.5 mb-2 text-sm"
            style={{ borderColor: "#fca5a5", background: "#fef2f2", color: "#b91c1c" }}>
            <i className="pi pi-exclamation-triangle" style={{ marginTop: 2 }} />
            <span>No permissions are granted. This user will be able to sign in but not open or record anything.</span>
          </div>
        )}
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
                  <td className="py-1.5 px-2 text-center"><Checkbox checked={rowAllOn(key)} onChange={(e) => toggleRow(key, e.checked)} /></td>
                  {ACTIONS.map((a) => (
                    <td key={a} className="py-1.5 px-2 text-center">
                      {actions.includes(a)
                        ? <Checkbox checked={!!formData.permissions[key]?.[a]} onChange={() => toggle(key, a)} />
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
