import { useState, useEffect, useContext } from "react";
import { SelectButton } from "primereact/selectbutton";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Message } from "primereact/message";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { useVisitCategory } from "@/features/visitcategories/hooks/useVisitCategory";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const TYPE_OPTIONS = [
  { label: "Government", value: "government" },
  { label: "Private", value: "private" },
];

/**
 * Hospital setup — niche (Government / Private) + core fees.
 *  - Hospital type & private-hospital extras: SUPER ADMIN only can edit; the MS sees them read-only.
 *  - OPD fees (General / Emergency …): editable by BOTH the MS and the Super Admin.
 */
export const HospitalSetup = () => {
  const { isAdmin, userPermissions } = useAuth();       // isAdmin = Super Admin account
  const { settings, setSettings } = useSettings();
  const { getAllVisitCategories, updateVisitCategory } = useVisitCategory();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const isSuperAdmin = isAdmin;
  const canEditFees = isAdmin || userPermissions?.visitcategories?.edit;

  const [type, setType] = useState(settings?.hospitalType || "government");
  const [consultationFee, setConsultationFee] = useState(settings?.consultationFee || 0);
  const [registrationFee, setRegistrationFee] = useState(settings?.registrationFee || 0);
  const [privateNote, setPrivateNote] = useState(settings?.privateNote || "");
  const [savingNiche, setSavingNiche] = useState(false);

  const [flatCats, setFlatCats] = useState([]);
  const [fees, setFees] = useState({}); // categoryId -> fee
  const [savingFees, setSavingFees] = useState(false);

  useEffect(() => {
    setType(settings?.hospitalType || "government");
    setConsultationFee(settings?.consultationFee || 0);
    setRegistrationFee(settings?.registrationFee || 0);
    setPrivateNote(settings?.privateNote || "");
  }, [settings]);

  const loadCats = async () => {
    const r = await getAllVisitCategories(0, 200, "name", 1, "");
    const flat = (r?.visitCategories || []).filter((c) => c.billingType === "flat" && c.status !== "inactive");
    setFlatCats(flat);
    const map = {};
    flat.forEach((c) => { map[c._id] = c.fee ?? 0; });
    setFees(map);
  };
  useEffect(() => { loadCats(); /* eslint-disable-next-line */ }, []);

  const saveNiche = async () => {
    setSavingNiche(true);
    try {
      const res = await settingsApi.updateNiche({ hospitalType: type, consultationFee, registrationFee, privateNote });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Hospital type updated.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    } finally {
      setSavingNiche(false);
    }
  };

  const saveFees = async () => {
    setSavingFees(true);
    try {
      const changed = flatCats.filter((c) => (Number(fees[c._id]) || 0) !== (Number(c.fee) || 0));
      for (const c of changed) {
        await updateVisitCategory(c._id, { name: c.name, code: c.code, fee: Number(fees[c._id]) || 0, billingType: c.billingType, status: c.status });
      }
      showGlobalToast({ severity: "success", summary: "Fees updated", detail: changed.length ? `${changed.length} fee(s) saved.` : "No changes.", life: 2500 });
      await loadCats();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save fees.", life: 3500 });
    } finally {
      setSavingFees(false);
    }
  };

  const feesDirty = flatCats.some((c) => (Number(fees[c._id]) || 0) !== (Number(c.fee) || 0));

  return (
    <div className="w-full max-w-5xl mx-auto space-y-4">
      <div className="mb-1">
        <div className="flex items-center gap-2">
          <i className="pi pi-building" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
          <span className="text-2xl font-bold">Hospital Setup</span>
        </div>
        <div className="text-sm text-gray-500 mt-1">Hospital type &amp; core fees. {isSuperAdmin ? "You control the hospital type and fees." : "You can update fees; the hospital type is set by the Super Admin."}</div>
      </div>

      {/* Hospital type / niche */}
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3">
          <i className="pi pi-flag" style={{ color: "#2563eb" }} />
          <span className="font-semibold">Hospital Type</span>
          {!isSuperAdmin ? <span className="text-xs text-gray-400 ml-auto">Super Admin only</span> : null}
        </div>

        {isSuperAdmin ? (
          <div className="space-y-3">
            <SelectButton value={type} options={TYPE_OPTIONS} onChange={(e) => e.value && setType(e.value)} allowEmpty={false} />
            {type === "private" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Consultation Fee (private)</label>
                  <InputNumber value={consultationFee} onValueChange={(e) => setConsultationFee(e.value ?? 0)} min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Registration Fee (private)</label>
                  <InputNumber value={registrationFee} onValueChange={(e) => setRegistrationFee(e.value ?? 0)} min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
                </div>
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label className="text-sm text-gray-500">Private hospital note (optional)</label>
                  <InputTextarea value={privateNote} onChange={(e) => setPrivateNote(e.target.value)} rows={2} autoResize placeholder="e.g. Fees inclusive of first follow-up within 3 days." />
                </div>
              </div>
            )}
            <Button label="Save Hospital Type" icon="pi pi-check" onClick={saveNiche} loading={savingNiche} />
          </div>
        ) : (
          <div className="space-y-2">
            <Tag value={(settings?.hospitalType || "government") === "private" ? "Private Hospital" : "Government Hospital"}
              severity={(settings?.hospitalType || "government") === "private" ? "warning" : "info"} icon="pi pi-flag" />
            {(settings?.hospitalType === "private") && (
              <div className="text-sm text-gray-600">
                Consultation: <b>{pkr(settings?.consultationFee)}</b> · Registration: <b>{pkr(settings?.registrationFee)}</b>
                {settings?.privateNote ? <div className="text-xs text-gray-400 mt-1">{settings.privateNote}</div> : null}
              </div>
            )}
            <Message severity="info" text="The hospital type is set by the Super Admin." className="justify-start" />
          </div>
        )}
      </div>

      {/* Fee configuration */}
      <div className="card p-5">
        <div className="flex items-center gap-2 mb-3">
          <i className="pi pi-money-bill" style={{ color: "#2563eb" }} />
          <span className="font-semibold">OPD Fees</span>
          <span className="text-xs text-gray-400 ml-auto">{canEditFees ? "Editable by MS & Super Admin" : "Read-only"}</span>
        </div>

        {flatCats.length === 0 ? (
          <div className="text-gray-400 text-sm">No flat-fee categories found. Add them under Configuration → Visit Categories.</div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {flatCats.map((c) => (
                <div key={c._id} className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">{c.name}</label>
                  <InputNumber
                    value={fees[c._id] ?? 0}
                    onValueChange={(e) => setFees((prev) => ({ ...prev, [c._id]: e.value ?? 0 }))}
                    min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
                    minFractionDigits={0} maxFractionDigits={0} disabled={!canEditFees}
                  />
                </div>
              ))}
            </div>
            {canEditFees && (
              <Button label="Save Fees" icon="pi pi-check" className="mt-4" onClick={saveFees} loading={savingFees} disabled={!feesDirty} />
            )}
            <p className="text-xs text-gray-400 mt-2">These fees are used at the collection desk and on receipts. Lab fees are per-test (Configuration → Lab Tests); Health Card is non-cash.</p>
          </>
        )}
      </div>
    </div>
  );
};
