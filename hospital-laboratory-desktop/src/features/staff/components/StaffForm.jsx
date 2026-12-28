import { useState, useContext, useEffect, useMemo } from "react";
import { InputText } from "primereact/inputtext";
import { InputMask } from "primereact/inputmask";
import { Button } from "primereact/button";
import { Password } from "primereact/password";
import { Checkbox } from "primereact/checkbox";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Message } from "primereact/message";
import { confirmDialog } from "primereact/confirmdialog";

import { useStaff } from "../hooks/useStaff";
import { useAuth } from "@/hooks/useAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

// The desk types a receptionist can be assigned to (paper-slip model).
const OPD_TYPE_OPTIONS = [
  { label: "General OPD", value: "general" },
  { label: "Emergency OPD", value: "emergency" },
  { label: "Specialist OPD", value: "specialist" },
  { label: "Laboratory", value: "laboratory" },
];
const DESK_LABEL = OPD_TYPE_OPTIONS.reduce((a, o) => ({ ...a, [o.value]: o.label }), {});
const STAFF_ROLE_OPTIONS = [
  { label: "Medical Superintendent", value: "admin" },
  { label: "Receptionist", value: "receptionist" },
  { label: "Accountant", value: "accountant" },
  // Laboratory module: only the Super Admin can assign this role (the server enforces it too).
  { label: "Laboratory Technician", value: "lab_technician", superAdminOnly: true },
  // Pharmacy module: only the Super Admin can assign this role (the server enforces it too).
  { label: "Pharmacist", value: "pharmacist", superAdminOnly: true },
];

// Modules that exist in the new flow (old catalogs — lab/procedure/OPD/doctor/appointments — are gone).
const MODULES = [
  { key: "feecollection", label: "Registration & Fees", actions: ["create", "view"] },
  { key: "patients", label: "Patient Records", actions: ["create", "view", "edit", "delete"] },
  { key: "transactions", label: "View Collections", actions: ["view"] },
  { key: "reconciliation", label: "Daily Closing", actions: ["create", "view"] },
  { key: "financialreports", label: "Reports (Revenue / Emergency)", actions: ["create", "view"] },
  // Chasing card-scheme money and refunding patients who paid against an inactive card. "create" is
  // what lets an account move a claim (submit / receive / refund), so it is the accountant's key.
  { key: "healthcard", label: "Health Card Claims", actions: ["create", "view"] },
  { key: "salesummary", label: "Sale Summary", actions: ["create", "view"] },
  { key: "expenses", label: "Expenses", actions: ["create", "view", "edit", "delete"] },
  { key: "staff", label: "Staff Overview", actions: ["view"] },
  { key: "dashboard", label: "Home", actions: ["view"] },
  // Fleet/drivers (create/edit/delete) + issuing and closing the dispatch token (also "create").
  { key: "ambulance", label: "Ambulance (fleet, drivers, trips)", actions: ["create", "view", "edit", "delete"] },
  // Laboratory module. `roles` limits which role's matrix shows the row (the server enforces the same rules).
  { key: "laborders", label: "Laboratory: Orders & Samples (Create = register samples, Edit = receive/process/reject)", actions: ["view", "create", "edit"], roles: ["lab_technician"] },
  { key: "labreports", label: "Laboratory: Final Reports (Edit = confirm receipt)", actions: ["view", "edit"], roles: ["lab_technician", "receptionist"] },
  // Pharmacy module. "manage" = add/edit/delete medicines, categories, suppliers and stock batches
  // (including the sale price, mandatory only in a private hospital) — never the Super Admin's job,
  // per project decision (development-utils/Pharmacy-Module-Plan.md). Purchase price / trade price /
  // the supplier ledger have NO row here at all: they cannot be granted to any staff account, ever —
  // see server/pharmacy/authorization/access.js.
  { key: "pharmacycatalog", label: "Pharmacy: Medicines, Categories & Stock (no price visibility beyond the sale price they enter)", actions: ["view", "manage"], roles: ["pharmacist"] },
  { key: "pharmacydispense", label: "Pharmacy: Dispense / Sell Counter", actions: ["view", "create"], roles: ["pharmacist"] },
  { key: "pharmacyreports", label: "Pharmacy: Reports (consumption / sales, no cost or profit)", actions: ["view"], roles: ["pharmacist"] },
  { key: "pharmacyexpenses", label: "Pharmacy: Expenses (its own running costs — rent, utilities, salaries)", actions: ["view", "create", "edit", "delete"], roles: ["pharmacist"] },
  // No "settings" module: hospital identity / fees / appointment configuration is Super-Admin-only
  // (the server refuses staff writes), and the Super Admin bypasses this matrix entirely. It used to
  // be listed here AND force-granted to everyone, which made the System Settings screen the landing
  // page for any account that had no other permission.
];
const ACTIONS = ["create", "view", "edit", "delete"];
const ACTION_LABEL = { create: "Create", view: "View", edit: "Edit", delete: "Delete" };

// Sensible defaults per role — applied automatically when the role is chosen.
const ROLE_PRESETS = {
  admin: { patients: ["view"], transactions: ["view"], financialreports: ["create", "view"], salesummary: ["create", "view"], reconciliation: ["view"], healthcard: ["view"], staff: ["view"], dashboard: ["view"], ambulance: ["view"] },
  // labreports.view: the receptionist sees the laboratory reports of their own patients (view / download / print only).
  receptionist: { feecollection: ["create", "view"], patients: ["create", "view", "edit"], transactions: ["view"], dashboard: ["view"], labreports: ["view"], ambulance: ["create", "view"] },
  accountant: { transactions: ["view"], reconciliation: ["create", "view"], financialreports: ["create", "view"], salesummary: ["create", "view"], expenses: ["create", "view", "edit", "delete"], healthcard: ["create", "view"], dashboard: ["view"], ambulance: ["view"] },
  // The technician works only in the Laboratory module: no billing, no desk, no patient registration.
  lab_technician: { laborders: ["view", "create", "edit"], labreports: ["view"] },
  // The pharmacist works only in the Pharmacy module: no billing, no desk, no patient registration.
  pharmacist: { pharmacycatalog: ["view", "manage"], pharmacydispense: ["view", "create"], pharmacyreports: ["view"], pharmacyexpenses: ["view", "create", "edit", "delete"] },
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

/**
 * A staff record's desk assignment, read defensively.
 *
 * `allowedOpds` may hold desk codes (current), legacy OPD documents ({id, name}), or be missing
 * entirely on an account saved before multi-desk — in which case the single `opdType` is the answer.
 */
const readDesks = (seed) => {
  const raw = Array.isArray(seed?.allowedOpds) ? seed.allowedOpds : [];
  const codes = raw
    .map((d) => (typeof d === "string" ? d : d?.kind || d?.code || ""))
    .map((d) => `${d}`.trim().toLowerCase())
    .filter((d) => OPD_TYPE_OPTIONS.some((o) => o.value === d));
  if (codes.length) return [...new Set(codes)];
  const single = `${seed?.opdType || ""}`.trim().toLowerCase();
  return OPD_TYPE_OPTIONS.some((o) => o.value === single) ? [single] : [];
};

/** Anything the API can fail with, turned into something a human can act on. */
const readApiError = (error) => {
  const res = error?.response;
  if (res?.data?.message) return { message: res.data.message, field: res.data.field || null };
  if (res?.status === 403) return { message: "You are not allowed to manage staff accounts.", field: null };
  if (res?.status === 401) return { message: "Your session has expired — please sign in again.", field: null };
  if (res?.status) return { message: `The server rejected this (HTTP ${res.status}).`, field: null };
  // No response at all: the request never reached the server.
  return { message: "Could not reach the server. Check that it is running and try again.", field: null };
};

/** Create / edit a staff account — new-flow permissions, auto-set by role. */
export const StaffForm = ({ initialData = null, onSuccess = null, onCancel = null, mode = "create" }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isAdmin } = useAuth();
  const roleOptions = isAdmin ? STAFF_ROLE_OPTIONS : STAFF_ROLE_OPTIONS.filter((o) => o.value !== "admin" && !o.superAdminOnly);
  const { createStaff, isLoading, updateStaff } = useStaff();

  const seededDesks = readDesks(initialData);

  const [formData, setFormData] = useState({
    name: initialData?.name || "",
    cnic: initialData?.cnic || "",
    contactNumber: initialData?.contactNumber || "",
    username: initialData?.username || "",
    password: "",
    staffRole: initialData?.staffRole || "receptionist",
    // One or more desks the user may register/collect under.
    allowedOpds: seededDesks.length ? seededDesks : ["general"],
    opdType: seededDesks[0] || "general",
    permissions: buildFromPreset(initialData?.staffRole || "receptionist", initialData),
  });
  // Desk control: "single" reception (one desk) or "multi" (several / all).
  const [deskMode, setDeskMode] = useState(seededDesks.length > 1 ? "multi" : "single");
  // Field-level problems, keyed by field name, plus the banner shown at the top of the form.
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState("");

  // On a NEW form, seed permissions from the default role's preset (automated).
  useEffect(() => {
    if (!initialData) setFormData((p) => ({ ...p, permissions: buildFromPreset(p.staffRole, null) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Editing a different user (the dialog is reused) must not keep the previous one's values.
  useEffect(() => {
    if (!initialData) return;
    const desks = readDesks(initialData);
    setFormData({
      name: initialData.name || "",
      cnic: initialData.cnic || "",
      contactNumber: initialData.contactNumber || "",
      username: initialData.username || "",
      password: "",
      staffRole: initialData.staffRole || "receptionist",
      allowedOpds: desks.length ? desks : ["general"],
      opdType: desks[0] || "general",
      permissions: buildFromPreset(initialData.staffRole || "receptionist", initialData),
    });
    setDeskMode(desks.length > 1 ? "multi" : "single");
    setErrors({});
    setSubmitError("");
  }, [initialData?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Editing an input clears its own error — a stale red field is worse than none.
  const set = (patch) => {
    setFormData((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      Object.keys(patch).forEach((k) => delete next[k]);
      return next;
    });
  };
  const setRole = (role) => {
    setFormData((prev) => ({ ...prev, staffRole: role, permissions: buildFromPreset(role, null) }));
    setErrors({});
  };

  const toggle = (key, action) => setFormData((prev) => ({
    ...prev, permissions: { ...prev.permissions, [key]: { ...prev.permissions[key], [action]: !prev.permissions[key][action] } },
  }));
  const toggleRow = (key, on) => setFormData((prev) => {
    const mod = MODULES.find((m) => m.key === key);
    const next = { ...prev.permissions[key] };
    mod.actions.forEach((a) => { next[a] = on; });
    return { ...prev, permissions: { ...prev.permissions, [key]: next } };
  });
  const rowAllOn = (key) => MODULES.find((m) => m.key === key).actions.every((a) => formData.permissions[key]?.[a]);

  // A user who registers patients must have a desk; nobody else needs one.
  const needsDesk = formData.staffRole === "receptionist" || !!formData.permissions?.feecollection?.create;
  const hasAnyPermission = MODULES.some(({ key }) => Object.values(formData.permissions?.[key] || {}).some(Boolean));

  /**
   * Everything that would be rejected, found BEFORE the request — so the user fixes one form rather
   * than discovering one problem per round trip.
   */
  const validate = () => {
    const e = {};
    if (!formData.name.trim()) e.name = "Enter the user's full name.";
    if (!formData.username.trim()) e.username = "Enter a login username.";
    else if (/\s/.test(formData.username)) e.username = "A username cannot contain spaces.";
    else if (formData.username.trim().length < 3) e.username = "Use at least 3 characters.";

    if (mode === "create" && formData.password.length < 6) e.password = "Set a password of at least 6 characters.";
    else if (mode === "edit" && formData.password && formData.password.length < 6) e.password = "Use at least 6 characters, or leave blank to keep the current password.";

    const cnicDigits = formData.cnic.replace(/\D/g, "");
    if (formData.cnic.trim() && cnicDigits.length !== 13) e.cnic = "A CNIC has 13 digits.";

    const phoneDigits = formData.contactNumber.replace(/\D/g, "");
    if (formData.contactNumber.trim() && (phoneDigits.length < 10 || phoneDigits.length > 13)) {
      e.contactNumber = "Enter a valid contact number, e.g. 0300-1234567.";
    }

    if (needsDesk && !formData.allowedOpds.length) e.allowedOpds = "Assign at least one desk, or this user cannot register anyone.";
    if (!hasAnyPermission) e.permissions = "Grant at least one permission — this account could sign in but do nothing.";
    return e;
  };

  /**
   * What this save actually changes, in the admin's words.
   *
   * Editing an account can quietly move someone's desk, role or permissions, so the confirmation
   * lists the real before/after rather than asking "are you sure?" about nothing. An unchanged form
   * produces an empty list, which is how we know not to bother the user at all.
   */
  const describeChanges = () => {
    if (mode !== "edit" || !initialData) return [];
    const before = {
      name: initialData.name || "",
      username: initialData.username || "",
      cnic: initialData.cnic || "",
      contactNumber: initialData.contactNumber || "",
      staffRole: initialData.staffRole || "receptionist",
      desks: readDesks(initialData),
      permissions: buildFromPreset(initialData.staffRole || "receptionist", initialData),
    };
    const out = [];
    const roleLabel = (r) => STAFF_ROLE_OPTIONS.find((o) => o.value === r)?.label || r;

    if (before.name !== formData.name.trim()) out.push(`Name: “${before.name}” → “${formData.name.trim()}”`);
    if (before.username !== formData.username.trim()) out.push(`Username: “${before.username}” → “${formData.username.trim()}” — they must sign in with the new one`);
    if (before.cnic !== formData.cnic) out.push(`CNIC: ${before.cnic || "—"} → ${formData.cnic || "—"}`);
    if (before.contactNumber !== formData.contactNumber) out.push(`Contact: ${before.contactNumber || "—"} → ${formData.contactNumber || "—"}`);
    if (before.staffRole !== formData.staffRole) out.push(`Role: ${roleLabel(before.staffRole)} → ${roleLabel(formData.staffRole)}`);

    const nowDesks = needsDesk ? formData.allowedOpds : [];
    if (before.desks.join("|") !== nowDesks.join("|")) {
      const fmt = (d) => (d.length ? d.map((x) => DESK_LABEL[x] || x).join(", ") : "none");
      out.push(`Desks: ${fmt(before.desks)} → ${fmt(nowDesks)}`);
    }

    const changedPerms = MODULES.filter(({ key, actions }) =>
      actions.some((a) => !!before.permissions[key]?.[a] !== !!formData.permissions[key]?.[a]));
    if (changedPerms.length) out.push(`Permissions changed for: ${changedPerms.map((m) => m.label).join(", ")}`);

    if (formData.password) out.push("Password will be reset — tell them the new one");
    return out;
  };

  const submit = async (payload) => {
    try {
      const res = mode === "edit" && initialData?._id
        ? await updateStaff(initialData._id, payload)
        : await createStaff(payload);
      showGlobalToast({
        severity: "success", summary: mode === "edit" ? "Saved" : "User created",
        detail: res?.message || (mode === "edit" ? `${payload.name}'s account was updated.` : `${payload.name} can now sign in as ${payload.username}.`),
        life: 3000,
      });
      if (mode !== "edit") {
        setFormData({
          name: "", cnic: "", contactNumber: "", username: "", password: "",
          staffRole: "receptionist", allowedOpds: ["general"], opdType: "general",
          permissions: buildFromPreset("receptionist", null),
        });
        setDeskMode("single");
      }
      onSuccess?.();
    } catch (error) {
      const { message, field } = readApiError(error);
      setSubmitError(message);
      if (field) setErrors((prev) => ({ ...prev, [field]: message }));
      // The banner is the primary channel; the toast is for when the dialog is scrolled away.
      showGlobalToast({ severity: "error", summary: mode === "edit" ? "Could not save" : "Could not create user", detail: message, life: 5000 });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError("");

    const found = validate();
    if (Object.keys(found).length) {
      setErrors(found);
      setSubmitError(`Please fix ${Object.keys(found).length} field${Object.keys(found).length === 1 ? "" : "s"} below.`);
      return;
    }
    setErrors({});

    // The desk list is the source of truth; opdType stays as the primary desk for older screens.
    const payload = {
      ...formData,
      allowedOpds: needsDesk ? formData.allowedOpds : [],
      opdType: needsDesk ? (formData.allowedOpds[0] || "") : "",
    };

    if (mode === "edit") {
      const changes = describeChanges();
      // Nothing to save is worth saying out loud — a silent no-op reads as a failure.
      if (!changes.length) {
        showGlobalToast({ severity: "info", summary: "No changes", detail: "This account is already as shown.", life: 2500 });
        return;
      }
      confirmDialog({
        header: `Save changes to ${initialData?.name || "this account"}?`,
        icon: "pi pi-user-edit",
        acceptLabel: "Save changes",
        rejectLabel: "Keep editing",
        message: (
          <div className="text-sm">
            <p className="mb-2">The following will change:</p>
            <ul className="list-disc pl-5 space-y-1">
              {changes.map((c, i) => <li key={i}>{c}</li>)}
            </ul>
            {(changes.some((c) => c.startsWith("Role:") || c.startsWith("Permissions") || c.startsWith("Username:"))) && (
              <p className="mt-2 text-xs" style={{ color: "#b45309" }}>
                <i className="pi pi-info-circle mr-1" />
                They will be signed out and must log in again for this to take effect.
              </p>
            )}
          </div>
        ),
        accept: () => submit(payload),
      });
      return;
    }

    // Creating an account with no way in is almost always a mistake worth catching once.
    if (!hasAnyPermission) {
      confirmDialog({
        header: "Create an account with no permissions?",
        icon: "pi pi-exclamation-triangle",
        acceptLabel: "Create anyway",
        rejectLabel: "Go back",
        message: `${formData.name.trim()} will be able to sign in but cannot open or record anything until permissions are granted.`,
        accept: () => submit(payload),
      });
      return;
    }
    await submit(payload);
  };

  const lbl = "block text-sm font-semibold text-gray-600 mb-1";
  const invalid = (f) => (errors[f] ? "p-invalid" : "");
  const fieldError = (f) => (errors[f] ? <small className="block mt-1" style={{ color: "#dc2626" }}>{errors[f]}</small> : null);

  const deskSummary = useMemo(() => {
    if (!formData.allowedOpds.length) return "No desk assigned — this user cannot register patients.";
    const names = formData.allowedOpds.map((d) => DESK_LABEL[d] || d).join(", ");
    return formData.allowedOpds.length === OPD_TYPE_OPTIONS.length ? `All desks: ${names}` : names;
  }, [formData.allowedOpds]);

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4" noValidate>
      {/* One clear statement of what went wrong, at the top where it cannot be missed. */}
      {submitError && (
        <Message severity="error" className="w-full justify-start" text={submitError} />
      )}

      {/* Account details */}
      <div className="card p-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">Account details</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className={lbl}>Name <span style={{ color: "#dc2626" }}>*</span></label>
            <InputText value={formData.name} onChange={(e) => set({ name: e.target.value })}
              placeholder="Full name" className={`w-full ${invalid("name")}`} />
            {fieldError("name")}
          </div>
          <div>
            <label className={lbl}>CNIC</label>
            <InputMask value={formData.cnic} onChange={(e) => set({ cnic: e.value })}
              mask="99999-9999999-9" placeholder="99999-9999999-9" className={`w-full ${invalid("cnic")}`} />
            {fieldError("cnic")}
          </div>
          <div>
            <label className={lbl}>Contact Number</label>
            <InputText value={formData.contactNumber} onChange={(e) => set({ contactNumber: e.target.value })}
              keyfilter={/[\d+\-\s]/} placeholder="e.g. 0300-1234567" className={`w-full ${invalid("contactNumber")}`} />
            {fieldError("contactNumber")}
          </div>
          <div>
            <label className={lbl}>Username <span style={{ color: "#dc2626" }}>*</span></label>
            <InputText value={formData.username} onChange={(e) => set({ username: e.target.value.replace(/\s/g, "") })}
              placeholder="Login username" autoComplete="off" className={`w-full ${invalid("username")}`} />
            {fieldError("username")}
          </div>
          <div>
            <label className={lbl}>
              Password {mode === "create" ? <span style={{ color: "#dc2626" }}>*</span> : <span className="text-gray-400 font-normal">(optional)</span>}
            </label>
            <Password value={formData.password} onChange={(e) => set({ password: e.target.value })}
              toggleMask feedback={false} autoComplete="new-password"
              placeholder={mode === "edit" ? "Leave blank to keep current" : "At least 6 characters"}
              className={`w-full ${invalid("password")}`} inputClassName="w-full" />
            {fieldError("password") || (mode === "edit" && <small className="block mt-1 text-gray-400">Leave blank to keep their current password.</small>)}
          </div>
          <div>
            <label className={lbl}>Role</label>
            <Dropdown value={formData.staffRole} options={roleOptions} onChange={(e) => setRole(e.value)} className="w-full" />
            <small className="block mt-1 text-gray-400">Changing the role resets permissions to its defaults.</small>
          </div>
        </div>
      </div>

      {/* OPD desk access — only for users who actually register patients */}
      {needsDesk && (
        <div className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <div className="font-semibold">OPD Desk Access</div>
              <div className="text-xs text-gray-500">
                The desk(s) this user may register and collect at. The server enforces this — a fee taken at any other desk is refused.
              </div>
            </div>
            <SelectButton
              value={deskMode}
              options={[{ label: "Single desk", value: "single" }, { label: "Multiple desks", value: "multi" }]}
              allowEmpty={false}
              onChange={(e) => {
                if (!e.value) return;
                setDeskMode(e.value);
                // Narrowing to one desk keeps the first of the current selection, so switching modes
                // never silently empties the assignment.
                if (e.value === "single") {
                  const one = formData.allowedOpds[0] || "general";
                  set({ allowedOpds: [one], opdType: one });
                }
              }}
              pt={{ button: { className: "text-xs px-3 py-1" } }}
            />
          </div>

          {deskMode === "single" ? (
            <SelectButton value={formData.allowedOpds[0] || null} options={OPD_TYPE_OPTIONS}
              onChange={(e) => e.value && set({ allowedOpds: [e.value], opdType: e.value })}
              pt={{ root: { className: "flex flex-wrap gap-1.5" }, button: { className: "px-4" } }} />
          ) : (
            <>
              <div className="flex items-center gap-1 mb-1.5">
                <Button type="button" label="All desks" icon="pi pi-check-circle" size="small" text
                  onClick={() => set({ allowedOpds: OPD_TYPE_OPTIONS.map((o) => o.value), opdType: "general" })} />
                <Button type="button" label="Clear" icon="pi pi-times" size="small" text severity="secondary"
                  onClick={() => set({ allowedOpds: [], opdType: "" })} />
              </div>
              <SelectButton value={formData.allowedOpds} options={OPD_TYPE_OPTIONS} multiple
                onChange={(e) => set({ allowedOpds: e.value || [], opdType: (e.value && e.value[0]) || "" })}
                pt={{ root: { className: "flex flex-wrap gap-1.5" }, button: { className: "px-4" } }} />
            </>
          )}

          <div className="text-xs mt-1.5" style={{ color: errors.allowedOpds ? "#dc2626" : "#9ca3af" }}>
            {errors.allowedOpds || deskSummary}
          </div>
        </div>
      )}

      {/* Permissions — auto-set by role */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <div className="font-semibold">Permissions</div>
            <div className="text-xs text-gray-500">Set automatically from the role — adjust below if needed.</div>
          </div>
          <Button type="button" label={`Reset to ${formData.staffRole} defaults`} icon="pi pi-bolt" size="small" outlined
            onClick={() => { set({ permissions: buildFromPreset(formData.staffRole, null) }); setErrors((p) => { const n = { ...p }; delete n.permissions; return n; }); }} />
        </div>
        {/* An account with nothing ticked can sign in but do nothing — say so rather than letting it
            save quietly. "Reset to defaults" above repairs it in one click. */}
        {!hasAnyPermission && (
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
              {MODULES.filter((m) => !m.roles || m.roles.includes(formData.staffRole)).map(({ key, label, actions }) => (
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
      <div className="flex gap-2 justify-end items-center">
        {onCancel && <Button type="button" label="Cancel" severity="secondary" outlined icon="pi pi-times" onClick={onCancel} />}
        <Button type="submit" label={mode === "edit" ? "Save Changes" : "Create User"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"} loading={isLoading} disabled={isLoading} />
      </div>
    </form>
  );
};
