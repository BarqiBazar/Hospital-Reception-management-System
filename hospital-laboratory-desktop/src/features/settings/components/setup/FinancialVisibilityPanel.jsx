import { useContext, useState } from "react";
import { InputSwitch } from "primereact/inputswitch";
import { Tag } from "primereact/tag";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Whether the money tiles (Revenue, Cash, Digital/Bank, Health Card, Employee dues) appear at all on
 * the Hospital Overview (Home) and Revenue Dashboard screens, for every signed-in user — a Super
 * Admin/MS configuration choice, not a per-browser preference (replaces the old per-screen eye-icon
 * toggle, which only masked the numbers with dots rather than removing the tiles).
 */
export const FinancialVisibilityPanel = () => {
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [saving, setSaving] = useState(false);

  const enabled = !!settings?.showFinancialFigures;

  const save = async (next) => {
    setSaving(true);
    try {
      const res = await settingsApi.updateFinancialVisibility(next);
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({
        severity: "success", summary: "Saved",
        detail: next ? "Money tiles now show on Home and Revenue Dashboard." : "Money tiles are now hidden on Home and Revenue Dashboard.",
        life: 3000,
      });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save this setting.", life: 3500 });
    } finally { setSaving(false); }
  };

  return (
    <div className="max-w-xl space-y-4">
      <div>
        <h3 className="font-semibold text-base mb-1">Money Tiles on Dashboards</h3>
        <p className="text-xs text-gray-500">
          Controls whether the Revenue, Cash, Digital/Bank, Health Card and Employee dues tiles appear
          on the Hospital Overview (Home) and Revenue Dashboard screens, for everyone who signs in —
          useful if those screens can be glanced at by people who shouldn't see exact collection figures.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <InputSwitch checked={enabled} disabled={saving} onChange={(e) => save(e.value)} />
        <span className="text-sm">{enabled ? "Money tiles are shown" : "Money tiles are hidden"}</span>
        <Tag className="ml-auto" value={enabled ? "Visible" : "Hidden"} severity={enabled ? "success" : "secondary"}
          icon={enabled ? "pi pi-eye" : "pi pi-eye-slash"} />
      </div>
    </div>
  );
};
