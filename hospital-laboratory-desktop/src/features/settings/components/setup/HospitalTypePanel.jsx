import { useState, useEffect, useContext } from "react";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

/**
 * WHAT KIND OF HOSPITAL THIS IS — government or private, and the two fees only a private one charges.
 *
 * This is installation configuration: it is decided once when the system is commissioned and then left
 * alone. It sat on Hospital Setup next to the day-to-day fee tables, where it was both the least-used
 * control on the screen and the most destructive — flipping it changes which fee every desk charges.
 * It belongs with the other set-once decisions, in System Config.
 */
export const HospitalTypePanel = () => {
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [hospitalType, setHospitalType] = useState("government");
  const [consultationFee, setConsultationFee] = useState(0);
  const [registrationFee, setRegistrationFee] = useState(0);
  const [saving, setSaving] = useState(false);
  const [billingMode, setBillingMode] = useState("auto");
  const [savingBilling, setSavingBilling] = useState(false);

  useEffect(() => {
    setHospitalType(settings?.hospitalType === "private" ? "private" : "government");
    setConsultationFee(Number(settings?.consultationFee ?? 0));
    setRegistrationFee(Number(settings?.registrationFee ?? 0));
    setBillingMode(["paid", "free"].includes(settings?.pharmacyBillingMode) ? settings.pharmacyBillingMode : "auto");
  }, [settings]);

  const isPrivate = hospitalType === "private";
  const dirty = hospitalType !== (settings?.hospitalType === "private" ? "private" : "government")
    || Number(consultationFee) !== Number(settings?.consultationFee ?? 0)
    || Number(registrationFee) !== Number(settings?.registrationFee ?? 0);

  const save = async () => {
    setSaving(true);
    try {
      const res = await settingsApi.updateNiche({
        hospitalType,
        consultationFee: Number(consultationFee) || 0,
        registrationFee: Number(registrationFee) || 0,
      });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Hospital type updated.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setSaving(false); }
  };

  const savedBillingMode = ["paid", "free"].includes(settings?.pharmacyBillingMode) ? settings.pharmacyBillingMode : "auto";
  const billingDirty = billingMode !== savedBillingMode;
  const saveBilling = async () => {
    setSavingBilling(true);
    try {
      const res = await settingsApi.updatePharmacyBillingMode(billingMode);
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Pharmacy billing mode updated.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setSavingBilling(false); }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Hospital type</label>
        <SelectButton value={hospitalType} allowEmpty={false}
          onChange={(e) => e.value && setHospitalType(e.value)}
          options={[{ label: "Government", value: "government" }, { label: "Private", value: "private" }]}
          pt={{ button: { className: "py-1.5 px-4 text-sm" } }} />
        <div className="text-xs text-gray-500 mt-1.5">
          {isPrivate
            ? "Private: every visit is charged a consultation fee, and new patients also pay a one-time registration fee."
            : "Government: a flat General OPD fee, and Emergency is free."}
        </div>
      </div>

      {/* The two fees only a private hospital has. Hidden entirely for a government one — an input that
          can never affect a bill is worse than absent, because it looks like it might. */}
      {isPrivate && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Consultation fee</label>
            <InputNumber value={consultationFee} onValueChange={(e) => setConsultationFee(e.value ?? 0)} min={0}
              mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
              className="w-full" inputClassName="w-full font-semibold" />
            <div className="text-[11px] text-gray-400 mt-1">Charged at every OPD visit.</div>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Registration fee</label>
            <InputNumber value={registrationFee} onValueChange={(e) => setRegistrationFee(e.value ?? 0)} min={0}
              mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
              className="w-full" inputClassName="w-full font-semibold" />
            <div className="text-[11px] text-gray-400 mt-1">One-time, new patients only.</div>
          </div>
        </div>
      )}

      {/* Switching type changes what every desk charges from the next visit on, so it is stated as an
          outcome rather than left for the admin to infer from a toggle. */}
      {dirty && (
        <div className="rounded-lg px-3 py-2 text-xs flex items-start gap-2" style={{ background: "#fffbeb", border: "1px solid #fde68a", color: "#b45309" }}>
          <i className="pi pi-exclamation-triangle mt-0.5" style={{ fontSize: "0.75rem" }} />
          <span>
            From the next visit, the front counter charges{" "}
            <b>{isPrivate ? `${pkr(consultationFee)} consultation` : "the General OPD fee"}</b>
            {isPrivate && Number(registrationFee) > 0 ? <> plus <b>{pkr(registrationFee)}</b> for a new patient</> : null}.
            Visits already recorded are not changed.
          </span>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button label="Save" icon="pi pi-check" onClick={save} loading={saving} disabled={!dirty} />
        <span className="text-xs text-gray-400">
          Fee tables and patient categories are on <b>Hospital Setup</b>.
        </span>
      </div>

      {/* PHARMACY BILLING OVERRIDE — independent of the hospital niche above. A government (or COVID)
          hospital's OPD stays free either way; this only decides whether the PHARMACY charges for
          medicine. "Auto" (default) just follows the niche above, exactly as before this control existed. */}
      <div className="pt-4 border-t border-gray-100">
        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Pharmacy billing</label>
        <SelectButton value={billingMode} allowEmpty={false}
          onChange={(e) => e.value && setBillingMode(e.value)}
          options={[
            { label: "Auto (follow hospital type)", value: "auto" },
            { label: "Always paid", value: "paid" },
            { label: "Always free", value: "free" },
          ]}
          pt={{ button: { className: "py-1.5 px-4 text-sm" } }} />
        <div className="text-xs text-gray-500 mt-1.5">
          {billingMode === "auto" && "The pharmacy charges for medicine only if the hospital type above is Private."}
          {billingMode === "paid" && "The pharmacy always charges for medicine (sale price, payment, partial payment), even at a Government hospital — e.g. a COVID ward selling certain medicines."}
          {billingMode === "free" && "The pharmacy always dispenses for free, with no money field at all, even at a Private hospital — e.g. a free-medicine camp."}
        </div>
        <div className="mt-2">
          <Button label="Save" icon="pi pi-check" size="small" onClick={saveBilling} loading={savingBilling} disabled={!billingDirty} />
        </div>
      </div>
    </div>
  );
};
