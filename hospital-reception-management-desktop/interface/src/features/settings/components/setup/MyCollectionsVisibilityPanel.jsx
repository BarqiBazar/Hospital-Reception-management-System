import { useContext, useState } from "react";
import { InputSwitch } from "primereact/inputswitch";
import { Tag } from "primereact/tag";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Whether the "My Collections" tab (a receptionist's own Transactions view) appears on the Reception
 * app at all — a Super Admin/MS configuration choice, not a per-desk preference. On by default;
 * turning it off removes both the navbar link and the page for every receptionist. Independent of
 * [[MyDayVisibilityPanel]] — a Super Admin may hide one tab and keep the other.
 */
export const MyCollectionsVisibilityPanel = () => {
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [saving, setSaving] = useState(false);

  const enabled = settings?.showMyCollectionsPanel !== false;

  const save = async (next) => {
    setSaving(true);
    try {
      const res = await settingsApi.updateMyCollectionsVisibility(next);
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({
        severity: "success", summary: "Saved",
        detail: next ? "\"My Collections\" now shows on the Reception app." : "\"My Collections\" is now hidden on the Reception app.",
        life: 3000,
      });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save this setting.", life: 3500 });
    } finally { setSaving(false); }
  };

  return (
    <div className="max-w-xl space-y-4">
      <div>
        <h3 className="font-semibold text-base mb-1">"My Collections" Tab on the Reception App</h3>
        <p className="text-xs text-gray-500">
          Controls whether receptionists see the "My Collections" tab (their own Transactions view)
          on the Reception app. Turning this off removes the tab and the page for every receptionist
          — it has no effect on the Super Admin or MS's own "Transactions" screen.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <InputSwitch checked={enabled} disabled={saving} onChange={(e) => save(e.value)} />
        <span className="text-sm">{enabled ? "\"My Collections\" is shown on Reception" : "\"My Collections\" is hidden on Reception"}</span>
        <Tag className="ml-auto" value={enabled ? "Visible" : "Hidden"} severity={enabled ? "success" : "secondary"}
          icon={enabled ? "pi pi-eye" : "pi pi-eye-slash"} />
      </div>
    </div>
  );
};
