import { useState, useEffect, useContext } from "react";
import { Password } from "primereact/password";
import { InputSwitch } from "primereact/inputswitch";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * REPORTS PASSWORD LOCK — a password shared with whoever is trusted to see revenue/financial data,
 * on top of (not instead of) the normal `financialreports.view` permission. Only the Super Admin sets
 * or resets it; the password itself is never read back here (or anywhere) once saved — only whether
 * the lock is currently on.
 */
export const ReportsLockPanel = () => {
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const enabled = !!settings?.reportsLock?.enabled;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);

  // A fresh password is only required the FIRST time the lock is turned on; afterwards an empty
  // field just means "keep the current one" — changing it is a deliberate, separate action.
  useEffect(() => { setPassword(""); setConfirm(""); }, [enabled]);

  const mismatch = password.length > 0 && password !== confirm;
  const tooShort = password.length > 0 && password.length < 4;

  const save = async (nextEnabled) => {
    if (nextEnabled && !enabled && !password) {
      showGlobalToast({ severity: "error", summary: "Password required", detail: "Set a password before turning the lock on.", life: 3000 });
      return;
    }
    if (password && (mismatch || tooShort)) return;
    setSaving(true);
    try {
      const res = await settingsApi.updateReportsLock({ enabled: nextEnabled, ...(password ? { password } : {}) });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      setPassword(""); setConfirm("");
      showGlobalToast({ severity: "success", summary: nextEnabled ? "Saved" : "Reset", detail: nextEnabled ? "Reports are now password-protected." : "The Reports lock was reset — anyone with report access can view them again.", life: 3000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save the Reports lock.", life: 3500 });
    } finally { setSaving(false); }
  };

  const confirmReset = () => {
    confirmDialog({
      header: "Reset the Reports lock?",
      message: "This turns the lock off and forgets the current password. Anyone who can already open Reports will see them without a password until a new one is set.",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: () => save(false),
    });
  };

  return (
    <div className="max-w-xl space-y-4">
      <ConfirmDialog />
      <div>
        <h3 className="font-semibold text-base mb-1">Reports Password Lock</h3>
        <p className="text-xs text-gray-500">
          Optional. Require a shared password before Reports (Revenue Dashboard, Financial Report,
          Emergency Daily Report, Department Reports, Lab Details, Daily Patient List) open — on top of
          the usual report-viewing permission, not instead of it. Entered once per session.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <InputSwitch checked={enabled} disabled={saving}
          onChange={(e) => {
            // Turning ON needs a password first (set it below, then "Turn lock on") — the switch can't
            // do that by itself. Turning OFF goes through the same confirmation as the Reset button.
            if (e.value) showGlobalToast({ severity: "info", summary: "Set a password below", detail: "Then click \"Turn lock on\".", life: 3000 });
            else confirmReset();
          }} />
        <span className="text-sm">{enabled ? "Password required to view Reports" : "Reports open with no extra password"}</span>
        <Tag className="ml-auto" value={enabled ? "Locked" : "Not locked"} severity={enabled ? "warning" : "secondary"} icon={enabled ? "pi pi-lock" : "pi pi-lock-open"} />
      </div>

      <div className="rounded-lg border p-3 space-y-3" style={{ borderColor: "#e5e7eb", background: "#fafafa" }}>
        <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
          {enabled ? "Change the password" : "Set a password to turn the lock on"}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-gray-500 mb-1">New password</label>
            <Password value={password} onChange={(e) => setPassword(e.target.value)}
              toggleMask feedback={false} autoComplete="new-password"
              placeholder="At least 4 characters" className="w-full" inputClassName="w-full" disabled={saving} />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Confirm password</label>
            <Password value={confirm} onChange={(e) => setConfirm(e.target.value)}
              toggleMask feedback={false} autoComplete="new-password"
              placeholder="Retype it" className="w-full" disabled={saving}
              inputClassName="w-full" inputStyle={mismatch ? { borderColor: "#ef4444" } : undefined} />
          </div>
        </div>
        {mismatch && <div className="text-xs text-red-500">The two passwords don't match.</div>}
        {tooShort && <div className="text-xs text-red-500">Use at least 4 characters.</div>}
        <div className="flex items-center gap-2">
          <Button label={enabled ? "Save new password" : "Turn lock on"} icon="pi pi-check" size="small"
            onClick={() => save(true)} loading={saving}
            disabled={saving || !password || mismatch || tooShort || password !== confirm} />
          {enabled && (
            <Button label="Reset (turn off)" icon="pi pi-lock-open" size="small" outlined severity="danger"
              onClick={confirmReset} disabled={saving} />
          )}
        </div>
      </div>
    </div>
  );
};
