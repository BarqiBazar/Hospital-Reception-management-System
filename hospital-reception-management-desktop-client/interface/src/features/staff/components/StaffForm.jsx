import { useState, useContext, useMemo, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { InputMask } from "primereact/inputmask";
import { Button } from "primereact/button";
import { InputNumber } from "primereact/inputnumber";
import { Password } from "primereact/password";
import { Checkbox } from "primereact/checkbox";
import { Dropdown } from "primereact/dropdown";

import { useStaff } from "../hooks/useStaff";
import { useAuth } from "@/hooks/useAuth";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useVisitCategory } from "@/features/visitcategories/hooks/useVisitCategory";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

// Staff role types (government-hospital model, Phase 9). The admin (MS) account and the Super Admin
// (Phase 11) are separate account types; staff members are one of these front-office roles.
const STAFF_ROLE_OPTIONS = [
  { label: "Medical Superintendent", value: "admin" },
  { label: "Receptionist", value: "receptionist" },
  { label: "Accountant", value: "accountant" },
];

// Default module permissions per staff role — one click sets a sensible starting map.
// (The Super Admin — user/permission/system/identity management — is the separate top account.)
const ROLE_PRESETS = {
  admin: {
    opds: ["create", "view", "edit", "delete"],
    visitcategories: ["create", "view", "edit", "delete"],
    labtests: ["create", "view", "edit", "delete"],
    locations: ["create", "view", "edit", "delete"],
    doctors: ["create", "view", "edit", "delete"],
    patients: ["create", "view", "edit", "delete"],
    appointments: ["create", "view", "delete"],
    expenses: ["create", "view", "edit", "delete"],
    expensecategories: ["create", "view", "edit", "delete"],
    transactions: ["view"],
    financialreports: ["create", "view"],
    reconciliation: ["create", "view"],
    dashboard: ["view"],
  },
  receptionist: {
    feecollection: ["create", "view"],
    labcollection: ["create", "view"],
    healthcard: ["create", "view"],
    patients: ["create", "view", "edit"],
    appointments: ["create", "view"],
    dashboard: ["view"],
  },
  accountant: {
    transactions: ["view"],
    reconciliation: ["create", "view"],
    financialreports: ["create", "view"],
    salesummary: ["create", "view"],
    dashboard: ["view"],
  },
};

// The three collection desks a receptionist can be allowed to operate. The Super Admin grants any
// combination (one, some, or all three) — this maps directly to the feecollection / labcollection /
// healthcard module permissions and drives which tabs appear under "Collections".
const COLLECTION_MODULES = [
  { key: "feecollection", label: "OPD Fee Collection", icon: "pi pi-money-bill", sub: "General / Emergency OPD fees", tone: "#2563eb" },
  { key: "labcollection", label: "Laboratory", icon: "pi pi-list", sub: "Lab test fees", tone: "#0891b2" },
  { key: "healthcard", label: "Health Card", icon: "pi pi-id-card", sub: "Non-cash program visits", tone: "#f59e0b" },
];

/**
 * StaffForm component that handles both creation and editing
 */
export const StaffForm = ({
  initialData = null,
  onSuccess = null,
  onCancel = null,
  mode = "create", // 'create' or 'edit'
}) => {
  // Permission modules (extended & aligned with routes and navbar)
  // Plain-language module names (front desk uses these — keep them simple, not technical keys).
  const permissions = [
    // Front desk
    { key: "feecollection", label: "Collect OPD Fees", actions: ["create", "view"] },
    { key: "labcollection", label: "Collect Lab Fees", actions: ["create", "view"] },
    { key: "healthcard", label: "Health Card Visits", actions: ["create", "view"] },
    { key: "appointments", label: "Appointments", actions: ["create", "view", "delete"] },
    { key: "patients", label: "Patient Records", actions: ["create", "view", "edit", "delete"] },
    { key: "doctors", label: "Doctors", actions: ["create", "view", "edit", "delete"] },

    // Hospital setup (MS / Super Admin)
    { key: "opds", label: "Departments (OPD)", actions: ["create", "view", "edit", "delete"] },
    { key: "visitcategories", label: "Fee Categories", actions: ["create", "view", "edit", "delete"] },
    { key: "labtests", label: "Lab Tests", actions: ["create", "view", "edit", "delete"] },
    { key: "locations", label: "Areas (District/Tehsil)", actions: ["create", "view", "edit", "delete"] },

    // Money
    { key: "transactions", label: "View Collections", actions: ["create", "view"] },
    { key: "expenses", label: "Expenses", actions: ["create", "view", "edit", "delete"] },
    { key: "expensecategories", label: "Expense Types", actions: ["create", "view", "edit", "delete"] },
    { key: "reconciliation", label: "Daily Cash Closing", actions: ["create", "view"] },
    { key: "financialreports", label: "Revenue Reports", actions: ["create", "view"] },
    { key: "salesummary", label: "Sales Summary", actions: ["create", "view"] },

    // General
    { key: "dashboard", label: "Home Dashboard", actions: ["view"] },
    { key: "staff", label: "Manage Users", actions: ["create", "view", "edit", "delete"] },
    { key: "system", label: "System Settings", actions: ["view"] },
    { key: "settings", label: "App Settings", actions: ["view"] },
  ];

  // Build default permissions object from the definition above
  const buildPerms = (seed) =>
    permissions.reduce((acc, { key, actions }) => {
      acc[key] = actions.reduce((actionAcc, action) => {
        // For edit mode, hydrate from initialData; otherwise defaults
        const fromInitial =
          seed?.permissions?.[key]?.[action] ??
          (key === "settings" && action === "view" ? true : false);

        actionAcc[action] = fromInitial;
        return actionAcc;
      }, {});
      return acc;
    }, {});

  const [formData, setFormData] = useState({
    name: initialData?.name || "",
    cnic: initialData?.cnic || "",
    contactNumber: initialData?.contactNumber || "",
    username: initialData?.username || "",
    password: "",
    salary: initialData?.salary || null,
    staffRole: initialData?.staffRole || "receptionist",
    department: initialData?.department || null, // { id, name } OPD, for receptionists
    defaultCategory: initialData?.defaultCategory || null, // { id, name, code, billingType }
    permissions: buildPerms(initialData),
  });

  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isAdmin } = useAuth();
  // Only the Super Admin may create/assign the Medical Superintendent role.
  const roleOptions = isAdmin ? STAFF_ROLE_OPTIONS : STAFF_ROLE_OPTIONS.filter((o) => o.value !== "admin");
  const { createStaff, isLoading, updateStaff } = useStaff();
  const { getAllOpds } = useOpd();
  const { getAllVisitCategories } = useVisitCategory();
  const [opds, setOpds] = useState([]);
  const [categories, setCategories] = useState([]);

  useEffect(() => {
    (async () => {
      const [o, c] = await Promise.all([
        getAllOpds(0, 200, "name", 1, ""),
        getAllVisitCategories(0, 200, "name", 1, ""),
      ]);
      setOpds((o?.opds || []).filter((x) => x.status !== "inactive"));
      setCategories((c?.visitCategories || []).filter((x) => x.status !== "inactive"));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Overwrite the permission map from a role preset (keeps settings.view forced on).
  const applyRolePreset = (role) => {
    const preset = ROLE_PRESETS[role] || {};
    const next = permissions.reduce((acc, { key, actions }) => {
      acc[key] = actions.reduce((a, action) => {
        const on = key === "settings" && action === "view"
          ? true
          : (preset[key] || []).includes(action);
        a[action] = on;
        return a;
      }, {});
      return acc;
    }, {});
    setFormData((prev) => ({ ...prev, permissions: next }));
    showGlobalToast({
      severity: "info",
      summary: "Preset applied",
      detail: `Default ${role} permissions set — adjust below if needed.`,
      life: 2500,
    });
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData({ ...formData, [name]: value });
  };

  const handleCheckboxChange = (permissionKey, action) => {
    setFormData((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [permissionKey]: {
          ...prev.permissions[permissionKey],
          [action]: !prev.permissions[permissionKey][action],
        },
      },
    }));
  };

  const handleSalaryChange = (e) => {
    setFormData({ ...formData, salary: e.value });
  };

  // Turn every action of one module on/off in a single click (settings.view stays forced on).
  const setModuleAll = (key, on) => {
    setFormData((prev) => {
      const mod = permissions.find((p) => p.key === key);
      const next = { ...prev.permissions[key] };
      mod.actions.forEach((a) => { next[a] = key === "settings" && a === "view" ? true : on; });
      return { ...prev, permissions: { ...prev.permissions, [key]: next } };
    });
  };

  // Grant or clear the ENTIRE permission matrix at once.
  const setAllPermissions = (on) => {
    setFormData((prev) => {
      const next = permissions.reduce((acc, { key, actions }) => {
        acc[key] = actions.reduce((a, action) => {
          a[action] = key === "settings" && action === "view" ? true : on;
          return a;
        }, {});
        return acc;
      }, {});
      return { ...prev, permissions: next };
    });
  };

  const moduleAllChecked = (key) => {
    const mod = permissions.find((p) => p.key === key);
    return mod.actions.every((a) => formData.permissions[key]?.[a]);
  };

  // Collection-desk access toggles (create + view together) — the friendly front for feecollection /
  // labcollection / healthcard permissions.
  const collectionOn = (key) => !!formData.permissions[key]?.create;
  const toggleCollection = (key) => {
    setFormData((prev) => {
      const on = !prev.permissions[key]?.create;
      return { ...prev, permissions: { ...prev.permissions, [key]: { ...prev.permissions[key], create: on, view: on } } };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (mode === "edit" && initialData?._id) {
        let response = await updateStaff(initialData._id, formData);
        showGlobalToast({
          severity: "success",
          summary: "Success",
          detail: `${response?.message}`,
          life: 3000,
        });
      } else {
        let response = await createStaff(formData);
        showGlobalToast({
          severity: "success",
          summary: "Success",
          detail: `${response?.message}`,
          life: 3000,
        });
      }

      // Reset form (keep Settings:view true)
      setFormData({
        name: "",
        cnic: "",
        contactNumber: "",
        username: "",
        password: "",
        salary: null,
        staffRole: "receptionist",
        department: null,
        defaultCategory: null,
        permissions: buildPerms(null),
      });

      onSuccess?.();
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
    }
  };

  // Dynamically derive the union of all actions across modules.
  // This makes the table future-proof for custom actions like "bulkStock".
  const allActions = useMemo(() => {
    const set = new Set();
    permissions.forEach((p) => p.actions.forEach((a) => set.add(a)));
    // Order core CRUD first, then any custom actions alphabetically
    const core = ["create", "view", "edit", "delete"];
    const customs = [...set].filter((a) => !core.includes(a)).sort();
    return [...core, ...customs];
  }, [permissions]);

  // Pretty labels for headers
  const actionLabels = {
    create: "Create",
    view: "View",
    edit: "Edit",
    delete: "Delete",
    bulkStock: "Bulk Stock.",
    stockHistory: "Stock History",
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Wide two-column layout: permissions on the LEFT (roomy matrix), person/role details on the RIGHT. */}
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start">
        {/* ============ RIGHT COLUMN — details (shown first on small screens) ============ */}
        <div className="space-y-4 xl:col-span-2 xl:order-2">
        {/* Personal Information */}
        <fieldset className="border rounded-sm p-4">
          <legend className="text-xl font-semibold">Personal Information</legend>
          <div className="grid grid-cols-1 gap-4">
            <div className="w-full">
              <label htmlFor="name" className="block">Name</label>
              <InputText
                id="name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="Enter name"
                required
                className="w-full"
              />
            </div>
            <div className="w-full">
              <label htmlFor="cnic" className="block">CNIC</label>
              <InputMask
                id="cnic"
                name="cnic"
                value={formData.cnic}
                onChange={handleChange}
                mask="99999-9999999-9"
                placeholder="99999-9999999-9"
                required
                className="w-full"
              />
            </div>
            <div className="w-full">
              <label htmlFor="contactNumber" className="block">Contact Number</label>
              <InputText
                id="contactNumber"
                name="contactNumber"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                keyfilter={/[\d+\-\s]/}
                value={formData.contactNumber}
                onChange={handleChange}
                placeholder="e.g. 0300-1234567"
                required
                className="w-full"
              />
            </div>
            <div className="w-full">
              <label htmlFor="username" className="block">Username</label>
              <InputText
                id="username"
                name="username"
                value={formData.username}
                onChange={handleChange}
                placeholder="Enter username"
                required
                className="w-full"
              />
            </div>
            <div className="w-full">
              <label htmlFor="password" className="block">Password</label>
              <Password
                id="password"
                name="password"
                value={formData.password}
                onChange={handleChange}
                toggleMask
                placeholder="Enter password"
                minLength={6}
                className="w-full"
              />
            </div>
            <div className="w-full">
              <label htmlFor="salary" className="block">Salary</label>
              <InputNumber
                id="salary"
                name="salary"
                value={formData.salary}
                onChange={handleSalaryChange}
                placeholder="Enter salary"
                required
                className="w-full"
                min={0}
                minFractionDigits={0}
                maxFractionDigits={0}
              />
            </div>
          </div>
        </fieldset>

        {/* Role & Department */}
        <fieldset className="border rounded-sm p-4">
          <legend className="text-xl font-semibold">Role &amp; Department</legend>
          <div className="grid grid-cols-1 gap-4 items-end">
            <div className="w-full">
              <label htmlFor="staffRole" className="block">Role</label>
              <Dropdown
                id="staffRole"
                value={formData.staffRole}
                options={roleOptions}
                onChange={(e) => setFormData({ ...formData, staffRole: e.value })}
                className="w-full"
              />
            </div>
            {formData.staffRole === "receptionist" && (
              <div className="w-full">
                <label htmlFor="department" className="block">Department (OPD)</label>
                <Dropdown
                  id="department"
                  value={formData.department?.id || null}
                  options={opds.map((o) => ({ label: o.name, value: o._id }))}
                  onChange={(e) => {
                    const opd = opds.find((o) => o._id === e.value);
                    setFormData({
                      ...formData,
                      department: opd ? { id: opd._id, name: opd.name } : null,
                    });
                  }}
                  placeholder="Assign to an OPD"
                  showClear
                  className="w-full"
                />
              </div>
            )}
            {formData.staffRole === "receptionist" && (
              <div className="w-full">
                <label htmlFor="defaultCategory" className="block">Default Fee Category</label>
                <Dropdown
                  id="defaultCategory"
                  value={formData.defaultCategory?.id || null}
                  options={categories.map((c) => ({ label: c.name, value: c._id }))}
                  onChange={(e) => {
                    const c = categories.find((x) => x._id === e.value);
                    setFormData({
                      ...formData,
                      defaultCategory: c
                        ? { id: c._id, name: c.name, code: c.code, billingType: c.billingType }
                        : null,
                    });
                  }}
                  placeholder="Auto-select this at collection"
                  showClear
                  className="w-full"
                />
              </div>
            )}
            <div className="w-full">
              <Button
                type="button"
                label={`Apply ${formData.staffRole} preset`}
                icon="pi pi-bolt"
                severity="help"
                outlined
                onClick={() => applyRolePreset(formData.staffRole)}
                className="w-full"
              />
            </div>
          </div>
          <small className="text-gray-500 block mt-2">
            A receptionist scoped to a department is meant to work only that OPD's desk. Applying a
            preset overwrites the checkboxes on the left with sensible defaults for the role.
          </small>
        </fieldset>
        </div>

        {/* ============ LEFT COLUMN — permissions (roomy) ============ */}
        <div className="space-y-4 xl:col-span-3 xl:order-1">
        {/* Collection Access — which collection desks this user may operate (one, some, or all three) */}
        <fieldset className="border rounded-sm p-4">
          <legend className="text-xl font-semibold">Collection Access</legend>
          <p className="text-sm text-gray-600 !mt-0 mb-3">
            Choose which collection desks this user can operate. Only the selected ones appear under
            <strong> Collections</strong> for them.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {COLLECTION_MODULES.map((m) => {
              const on = collectionOn(m.key);
              return (
                <button key={m.key} type="button" onClick={() => toggleCollection(m.key)}
                  className="rounded-xl border p-3 text-left transition-all flex items-start gap-3"
                  style={{ borderColor: on ? m.tone : "#e2e8f0", background: on ? `${m.tone}0f` : "#fff", boxShadow: on ? "0 4px 12px rgba(37,99,235,0.12)" : "none" }}>
                  <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0"
                    style={{ background: on ? m.tone : "#f1f5f9", color: on ? "#fff" : "#94a3b8" }}>
                    <i className={m.icon} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm leading-tight">{m.label}</div>
                    <div className="text-xs text-gray-500">{m.sub}</div>
                  </div>
                  <i className={on ? "pi pi-check-circle" : "pi pi-circle"} style={{ color: on ? m.tone : "#cbd5e1", fontSize: "1.1rem" }} />
                </button>
              );
            })}
          </div>
          <small className="text-gray-400 block mt-2">Tip: leave all off for non-reception roles (MS, Accountant).</small>
        </fieldset>

        {/* Manage Permissions */}
        <fieldset className="border rounded-sm p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <legend className="text-xl font-semibold !mb-0">Manage Permissions</legend>
            <div className="flex gap-2">
              <Button type="button" label="Grant all" icon="pi pi-check-circle" size="small" outlined
                onClick={() => setAllPermissions(true)} />
              <Button type="button" label="Clear all" icon="pi pi-times-circle" size="small" severity="secondary" outlined
                onClick={() => setAllPermissions(false)} />
            </div>
          </div>
          <blockquote className="!mt-0 text-sm text-gray-600">
            Apply a role preset above for sensible defaults, then fine-tune. Use each row's <strong>All</strong> box to
            toggle a whole module, or Grant/Clear all for the entire matrix.
          </blockquote>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse border mb-4 border-gray-300">
              <thead className="bg-gray-100 text-gray-700">
                <tr>
                  <th className="px-4 py-2 text-left">Module</th>
                  <th className="px-3 py-2">All</th>
                  {allActions.map((action) => (
                    <th key={action} className="px-4 py-2">{actionLabels[action] || action}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-gray-600">
                {permissions.map(({ key, label, actions }) => (
                  <tr key={key} className="border-t hover:bg-blue-50/40">
                    <td className="px-4 py-2 font-medium">{label}</td>
                    <td className="px-3 py-2 text-center border-r border-gray-200">
                      <Checkbox
                        checked={moduleAllChecked(key)}
                        onChange={(e) => setModuleAll(key, e.checked)}
                        disabled={key === "settings"}
                      />
                    </td>
                    {allActions.map((action) => (
                      <td key={action} className="px-4 py-2 text-center">
                        {actions.includes(action) ? (
                          <Checkbox
                            checked={formData.permissions[key][action]}
                            onChange={() => handleCheckboxChange(key, action)}
                            disabled={key === "settings" && action === "view"}
                          />
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </fieldset>
        </div>
        </div>

        {/* Actions */}
        <div className="flex gap-2 justify-end">
          {onCancel && (
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              outlined
              icon="pi pi-times"
              size="small"
              onClick={onCancel}
            />
          )}
          <Button
            type="submit"
            label={mode === "edit" ? "Save Changes" : "Create Staff"}
            icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading}
            disabled={isLoading}
            size="small"
          />
        </div>
      </form>
    </div>
  );
};
