import { useState, useContext } from "react";
import { InputSwitch } from "primereact/inputswitch";
import { settingsApi } from "@/features/settings/api/settingApi";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * On/off switch for "Pay later" at the laboratory desk. On (the default): the receptionist can receive less than the bill, or
 * nothing, and collect the balance later. Off: the receptionist must receive the full amount, and the server refuses a part
 * payment. Saved on its own through the same endpoint as the other receipt settings (Super Admin and MS).
 */
export const PayLaterCard = () => {
  const { settings, setSettings } = useSettings() || {};
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [saving, setSaving] = useState(false);
  const enabled = settings?.allowPayLater !== false;

  const change = async (allowPayLater) => {
    setSaving(true);
    try {
      const res = await settingsApi.updatePrint({ allowPayLater });
      // Believe the server, not the click: an older server build ignores this field and still answers "saved".
      if (res?.settings?.allowPayLater !== allowPayLater) throw new Error("The server did not store this setting. Restart the server app (it may still be running an older version), then try again.");
      setSettings?.((prev) => ({ ...(prev || {}), ...res.settings }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: allowPayLater ? "Receptionists can now use Pay later." : "Pay later is switched off. Receptionists must receive the full amount.", life: 3500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Not saved", detail: e?.response?.data?.message || e?.message || "Could not save.", life: 4000 });
    } finally { setSaving(false); }
  };

  return (
    <div className="card p-4 space-y-2">
      <div className="flex items-center gap-2">
        <i className="pi pi-clock" style={{ color: "#2563eb" }} />
        <span className="font-semibold text-sm">Pay later (laboratory desk)</span>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-xs font-semibold" style={{ color: enabled ? "#15803d" : "#6b7280" }}>{enabled ? "On" : "Off"}</span>
          <InputSwitch checked={enabled} onChange={(e) => change(e.value)} disabled={saving} aria-label="Allow Pay later for receptionists" />
        </span>
      </div>
      <div className="text-xs text-gray-600">
        {enabled
          ? "Receptionists can receive part of the bill, or nothing, and collect the balance later."
          : "Receptionists must receive the full amount. The Received now / Pay later box is hidden at the desk."}
      </div>
    </div>
  );
};

export default PayLaterCard;
