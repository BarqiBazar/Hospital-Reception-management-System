import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { InputSwitch } from "primereact/inputswitch";
import { Calendar } from "primereact/calendar";
import { SelectButton } from "primereact/selectbutton";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { Message } from "primereact/message";
import { Dialog } from "primereact/dialog";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const SectionHeader = ({ icon, title, sub, count, onAdd }) => (
  <div className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: "1px solid #eef2f6" }}>
    <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: "#eff6ff", color: "#2563eb" }}><i className={icon} /></span>
    <div className="min-w-0 flex-1">
      <div className="font-semibold leading-tight">{title}{count != null ? <span className="ml-2 text-xs font-semibold text-gray-400">({count})</span> : null}</div>
      {sub ? <div className="text-xs text-gray-500 truncate">{sub}</div> : null}
    </div>
    {onAdd ? <Button label="Add" icon="pi pi-plus" size="small" outlined onClick={onAdd} /> : null}
  </div>
);

/**
 * Hospital Setup — the Super Admin's fixed fees & types (paper-slip model): fixed General OPD fee,
 * Specialist OPD types + fees, Patient types (+ card flag). Emergency is always free.
 */
// "HH:mm" <-> Date helpers for the time picker.
const timeToDate = (hm) => { const [h, m] = (hm || "18:00").split(":").map(Number); const d = new Date(); d.setHours(h || 0, m || 0, 0, 0); return d; };
const dateToTime = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };
// "HH:mm" (24h, how it's stored) -> friendly "6:00 PM" for display.
const to12h = (hm) => { const [h, m] = `${hm || "18:00"}`.split(":").map(Number); const H = ((h || 0) % 12) || 12; return `${H}:${`${m || 0}`.padStart(2, "0")} ${(h || 0) < 12 ? "AM" : "PM"}`; };

export const HospitalSetup = () => {
  const { isAdmin, staffRole } = useAuth();
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const canEditClosing = isAdmin || staffRole === "admin"; // Super Admin or MS

  const [opdFee, setOpdFee] = useState(0);
  const [specialtyTypes, setSpecialtyTypes] = useState([]);
  const [labTests, setLabTests] = useState([]);
  const [patientTypes, setPatientTypes] = useState([]);
  const [saving, setSaving] = useState(false);
  const [closingTime, setClosingTime] = useState("18:00");
  const [savingClose, setSavingClose] = useState(false);
  // Hospital niche (government | private) + private-hospital fees.
  const [hospitalType, setHospitalType] = useState("government");
  const [consultationFee, setConsultationFee] = useState(0);
  const [registrationFee, setRegistrationFee] = useState(0);
  const [labSearch, setLabSearch] = useState("");
  // Add-item dialog state — MUST be declared unconditionally (before any early return) so the hook order
  // never changes when isAdmin flips from false→true after auth loads (React error #310).
  const [addKind, setAddKind] = useState(null);          // "spec" | "lab" | "pt" | null
  const [addForm, setAddForm] = useState({ name: "", amount: 0, card: false });
  const [addBusy, setAddBusy] = useState(false);
  const isPrivate = hospitalType === "private";

  useEffect(() => {
    setOpdFee(Number(settings?.opdFee ?? settings?.hospitalFee ?? 0));
    setSpecialtyTypes(Array.isArray(settings?.specialtyTypes) ? settings.specialtyTypes.map((s) => ({ ...s })) : []);
    setLabTests(Array.isArray(settings?.labTests) ? settings.labTests.map((t) => ({ ...t })) : []);
    setPatientTypes(Array.isArray(settings?.patientTypes) ? settings.patientTypes.map((p) => ({ ...p })) : []);
    setClosingTime(/^([01]\d|2[0-3]):([0-5]\d)$/.test(settings?.closingTime || "") ? settings.closingTime : "18:00");
    setHospitalType(settings?.hospitalType === "private" ? "private" : "government");
    setConsultationFee(Number(settings?.consultationFee ?? 0));
    setRegistrationFee(Number(settings?.registrationFee ?? 0));
  }, [settings]);

  const saveClosingTime = async () => {
    setSavingClose(true);
    try {
      const res = await settingsApi.updateClosing({ closingTime });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: `Day-end closing time set to ${to12h(closingTime)}.`, life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    } finally { setSavingClose(false); }
  };

  // Reusable closing-time editor (shown to Super Admin + MS).
  const closingCard = () => (
    <div className="card p-0 overflow-hidden">
      <SectionHeader icon="pi pi-clock" title="Day-End Closing Time" sub="When the accountant should close the day. Closing earlier needs a reason." />
      <div className="flex flex-wrap items-end gap-3 p-4">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Closing time</label>
          <Calendar value={timeToDate(closingTime)} onChange={(e) => e.value && setClosingTime(dateToTime(e.value))}
            timeOnly hourFormat="12" showIcon icon="pi pi-clock" className="w-40" disabled={!canEditClosing} />
        </div>
        {canEditClosing && <Button label="Save time" icon="pi pi-check" onClick={saveClosingTime} loading={savingClose} />}
        <div className="text-xs text-gray-500 ml-auto">Current: <b>{to12h(closingTime)}</b></div>
      </div>
    </div>
  );

  const save = async () => {
    setSaving(true);
    try {
      // Niche + private fees, then the fee/type config. Both are Super-Admin only.
      const nicheRes = await settingsApi.updateNiche({
        hospitalType,
        consultationFee: Number(consultationFee) || 0,
        registrationFee: Number(registrationFee) || 0,
      });
      const res = await settingsApi.updateFeeConfig({
        opdFee: Number(opdFee) || 0,
        specialtyTypes: specialtyTypes.filter((s) => (s.name || "").trim()),
        labTests: labTests.filter((t) => (t.name || "").trim()),
        patientTypes: patientTypes.filter((p) => (p.name || "").trim()),
      });
      setSettings?.((prev) => ({ ...(prev || {}), ...(nicheRes?.settings || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Hospital setup updated.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    } finally { setSaving(false); }
  };

  if (!isAdmin) {
    return (
      <div className="w-full max-w-3xl mx-auto space-y-3">
        <div className="text-2xl font-bold flex items-center gap-2"><i className="pi pi-building" style={{ color: "#2563eb" }} /> Hospital Setup</div>
        <Message severity="info" text="Fees and patient types are managed by the Super Admin." className="justify-start" />
        <div className="card p-5 space-y-2 text-sm">
          <div>General OPD fee: <b>{pkr(settings?.opdFee)}</b> · Emergency: <b>Free</b></div>
          <div>Specialist types: <b>{(settings?.specialtyTypes || []).map((s) => `${s.name} (${pkr(s.fee)})`).join(", ") || "—"}</b></div>
          <div>Patient types: <b>{(settings?.patientTypes || []).map((p) => p.name).join(", ") || "—"}</b></div>
        </div>
        {/* The MS can set the day-end closing time even though fees are Super-Admin only. */}
        {closingCard()}
      </div>
    );
  }

  const setSpec = (i, patch) => setSpecialtyTypes((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setLab = (i, patch) => setLabTests((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setPT = (i, patch) => setPatientTypes((p) => p.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  // ---- Add-item dialog + immediate persistence (so add/delete are never lost even before "Save Setup") ----
  const ADD_META = {
    spec: { title: "Add specialty", icon: "pi pi-user-plus", nameLabel: "Specialty name", namePh: "e.g. Medical Specialist", amountLabel: "Fee", card: false },
    lab: { title: "Add laboratory test", icon: "pi pi-flask", nameLabel: "Test name", namePh: "e.g. CBC", amountLabel: "Price", card: false },
    pt: { title: "Add patient type", icon: "pi pi-id-card", nameLabel: "Type name", namePh: "e.g. Health Card", amountLabel: "", card: true },
  };

  const persistLists = async (spec, lab, pt) => {
    const res = await settingsApi.updateFeeConfig({
      opdFee: Number(opdFee) || 0,
      specialtyTypes: spec.filter((s) => (s.name || "").trim()),
      labTests: lab.filter((t) => (t.name || "").trim()),
      patientTypes: pt.filter((p) => (p.name || "").trim()),
    });
    setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
  };

  const openAdd = (kind) => { setAddKind(kind); setAddForm({ name: "", amount: 0, card: false }); };
  const submitAdd = async () => {
    const name = addForm.name.trim();
    if (!name) { showGlobalToast({ severity: "warn", summary: "Name required", detail: "Enter a name first.", life: 3000 }); return; }
    setAddBusy(true);
    let spec = specialtyTypes, lab = labTests, pt = patientTypes;
    if (addKind === "spec") { spec = [...specialtyTypes, { name, fee: Number(addForm.amount) || 0 }]; setSpecialtyTypes(spec); }
    else if (addKind === "lab") { lab = [...labTests, { name, price: Number(addForm.amount) || 0 }]; setLabTests(lab); }
    else { pt = [...patientTypes, { name, requiresCard: !!addForm.card }]; setPatientTypes(pt); }
    try {
      await persistLists(spec, lab, pt);
      showGlobalToast({ severity: "success", summary: "Added", detail: `“${name}” added.`, life: 2500 });
      setAddKind(null);
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not add", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setAddBusy(false); }
  };

  const confirmRemove = (kind, index, name) => confirmDialog({
    message: `Remove “${name || "this item"}”? It will no longer be selectable at the desk.`,
    header: "Confirm removal", icon: "pi pi-exclamation-triangle", acceptClassName: "p-button-danger", acceptLabel: "Remove", rejectLabel: "Cancel",
    accept: async () => {
      let spec = specialtyTypes, lab = labTests, pt = patientTypes;
      if (kind === "spec") { spec = specialtyTypes.filter((_, j) => j !== index); setSpecialtyTypes(spec); }
      else if (kind === "lab") { lab = labTests.filter((_, j) => j !== index); setLabTests(lab); }
      else { pt = patientTypes.filter((_, j) => j !== index); setPatientTypes(pt); }
      try { await persistLists(spec, lab, pt); showGlobalToast({ severity: "success", summary: "Removed", detail: `“${name}” removed.`, life: 2000 }); }
      catch (e) { showGlobalToast({ severity: "error", summary: "Could not remove", detail: e?.response?.data?.message || "Please try again.", life: 3500 }); }
    },
  });

  // Per-list summaries.
  const specTotal = specialtyTypes.reduce((s, x) => s + (Number(x.fee) || 0), 0);
  const labTotal = labTests.reduce((s, x) => s + (Number(x.price) || 0), 0);
  const cardTypeCount = patientTypes.filter((p) => p.requiresCard).length;
  // Keep original indices while filtering the (potentially long) lab list.
  const labRows = labTests.map((t, i) => ({ t, i })).filter(({ t }) => !labSearch.trim() || (t.name || "").toLowerCase().includes(labSearch.trim().toLowerCase()));

  return (
    <div className="w-full px-1">
      {/* Header + Save */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: "#2563eb", color: "#fff" }}><i className="pi pi-building" style={{ fontSize: "1.3rem" }} /></span>
          <div>
            <div className="text-2xl font-bold leading-tight">Hospital Setup</div>
            <div className="text-sm text-gray-500">{isPrivate ? "Private hospital — consultation & registration fees." : "Government hospital — fixed fees; Emergency is free."}</div>
          </div>
        </div>
        <Button label="Save Setup" icon="pi pi-check" onClick={save} loading={saving} />
      </div>

      {/* Hospital type (niche) — drives which fees the reception desk collects */}
      <div className="card p-4 mb-5 flex flex-wrap items-center gap-3">
        <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: "#f0fdf4", color: "#16a34a" }}><i className="pi pi-briefcase" /></span>
        <div className="mr-auto">
          <div className="font-semibold leading-tight">Hospital Type</div>
          <div className="text-xs text-gray-500">{isPrivate ? "Reception collects a consultation fee (+ registration fee for new patients)." : "Fixed General OPD fee; Emergency is free."}</div>
        </div>
        <SelectButton
          value={hospitalType}
          onChange={(e) => e.value && setHospitalType(e.value)}
          options={[{ label: "Government / Public", value: "government" }, { label: "Private", value: "private" }]}
          allowEmpty={false}
        />
      </div>

      {/* Top strip — quick settings adapt to the hospital type */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        {isPrivate ? (
          <>
            {/* Consultation fee */}
            <div className="card p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: "#eff6ff", color: "#2563eb" }}><i className="pi pi-money-bill" /></span>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Consultation Fee</div>
              </div>
              <InputNumber value={consultationFee} onValueChange={(e) => setConsultationFee(e.value ?? 0)} min={0}
                mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                className="w-full" inputClassName="w-full text-lg font-bold" />
              <div className="text-xs text-gray-400 mt-1.5">Charged at every OPD visit.</div>
            </div>

            {/* Registration fee */}
            <div className="card p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: "#fef3c7", color: "#b45309" }}><i className="pi pi-id-card" /></span>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Registration Fee</div>
              </div>
              <InputNumber value={registrationFee} onValueChange={(e) => setRegistrationFee(e.value ?? 0)} min={0}
                mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                className="w-full" inputClassName="w-full text-lg font-bold" />
              <div className="text-xs text-gray-400 mt-1.5">One-time, added for new patients only.</div>
            </div>
          </>
        ) : (
          <>
            {/* General OPD fee */}
            <div className="card p-4">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: "#eff6ff", color: "#2563eb" }}><i className="pi pi-money-bill" /></span>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">General OPD Fee</div>
              </div>
              <InputNumber value={opdFee} onValueChange={(e) => setOpdFee(e.value ?? 0)} min={0}
                mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                className="w-full" inputClassName="w-full text-lg font-bold" />
              <div className="text-xs text-gray-400 mt-1.5">Charged once at the reception desk.</div>
            </div>

            {/* Emergency (always free) */}
            <div className="card p-4 flex flex-col">
              <div className="flex items-center gap-2 mb-2">
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: "#fdf2f2", color: "#b4413c" }}><i className="pi pi-bolt" /></span>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Emergency</div>
              </div>
              <div className="text-3xl font-extrabold leading-none" style={{ color: "#b4413c" }}>FREE</div>
              <div className="text-xs text-gray-400 mt-auto pt-2">All services &amp; tests are free.</div>
            </div>
          </>
        )}

        {/* Day-end closing time */}
        <div className="card p-4 flex flex-col">
          <div className="flex items-center gap-2 mb-2">
            <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: "#eef2ff", color: "#4f46e5" }}><i className="pi pi-clock" /></span>
            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Day-End Closing</div>
          </div>
          <div className="flex items-center gap-2">
            <Calendar value={timeToDate(closingTime)} onChange={(e) => e.value && setClosingTime(dateToTime(e.value))}
              timeOnly hourFormat="12" showIcon icon="pi pi-clock" className="flex-1" disabled={!canEditClosing} />
            {canEditClosing && <Button icon="pi pi-check" onClick={saveClosingTime} loading={savingClose} tooltip="Save time" tooltipOptions={{ position: "left" }} />}
          </div>
          <div className="text-xs text-gray-400 mt-1.5">Closing before this needs a reason.</div>
        </div>
      </div>

      {/* Balanced lists — Specialist types · Laboratory tests · Patient types */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-start">
        {/* Specialist types */}
        <div className="card p-0 overflow-hidden flex flex-col" style={{ maxHeight: "34rem" }}>
          <SectionHeader icon="pi pi-user-plus" title="Specialist OPD Types &amp; Fees" count={specialtyTypes.length}
            sub="Each specialty has its own fee, shown at the specialist desk"
            onAdd={() => openAdd("spec")} />
          <div className="overflow-y-auto flex-1">
            {specialtyTypes.length === 0 ? (
              <div className="p-4 text-sm text-gray-400">No specialties yet — add one (e.g. "Medical Specialist" = Rs 300).</div>
            ) : (
              <div className="divide-y">
                {specialtyTypes.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold shrink-0" style={{ background: "#f1f5f9", color: "#64748b" }}>{i + 1}</span>
                    <InputText value={s.name} onChange={(e) => setSpec(i, { name: e.target.value })} placeholder="Specialty name" className="flex-1 min-w-0" />
                    <InputNumber value={s.fee} onValueChange={(e) => setSpec(i, { fee: e.value ?? 0 })} min={0}
                      mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                      className="w-28 shrink-0" inputClassName="text-right font-semibold w-full" />
                    <Button icon="pi pi-trash" rounded text severity="danger" className="shrink-0" tooltip="Remove" tooltipOptions={{ position: "left" }}
                      onClick={() => confirmRemove("spec", i, s.name)} />
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between px-4 py-2.5 text-xs font-semibold" style={{ borderTop: "1px solid #eef2f6", background: "#f8fafc" }}>
            <span className="text-gray-500">{specialtyTypes.length} specialties</span>
            <span className="text-gray-700">Fees total {pkr(specTotal)}</span>
          </div>
        </div>

        {/* Laboratory tests + prices (Laboratory desk) */}
        <div className="card p-0 overflow-hidden flex flex-col" style={{ maxHeight: "34rem" }}>
          <SectionHeader icon="pi pi-flask" title="Laboratory Tests &amp; Prices" count={labTests.length}
            sub="Each test has its own price, picked at the Laboratory desk"
            onAdd={() => openAdd("lab")} />
          {labTests.length > 6 && (
            <div className="px-3 py-2" style={{ borderBottom: "1px solid #eef2f6" }}>
              <IconField iconPosition="left" className="w-full block">
                <InputIcon className="pi pi-search" />
                <InputText value={labSearch} onChange={(e) => setLabSearch(e.target.value)} placeholder="Search tests…" className="w-full" />
              </IconField>
            </div>
          )}
          <div className="overflow-y-auto flex-1">
            {labTests.length === 0 ? (
              <div className="p-4 text-sm text-gray-400">No tests yet — add one (e.g. "CBC" = Rs 400, "Blood Sugar" = Rs 150).</div>
            ) : labRows.length === 0 ? (
              <div className="p-4 text-sm text-gray-400">No tests match “{labSearch}”.</div>
            ) : (
              <div className="divide-y">
                {labRows.map(({ t: tst, i }) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold shrink-0" style={{ background: "#f1f5f9", color: "#64748b" }}>{i + 1}</span>
                    <InputText value={tst.name} onChange={(e) => setLab(i, { name: e.target.value })} placeholder="Test name" className="flex-1 min-w-0" />
                    <InputNumber value={tst.price} onValueChange={(e) => setLab(i, { price: e.value ?? 0 })} min={0}
                      mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                      className="w-28 shrink-0" inputClassName="text-right font-semibold w-full" />
                    <Button icon="pi pi-trash" rounded text severity="danger" className="shrink-0" tooltip="Remove" tooltipOptions={{ position: "left" }}
                      onClick={() => confirmRemove("lab", i, tst.name)} />
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between px-4 py-2.5 text-xs font-semibold" style={{ borderTop: "1px solid #eef2f6", background: "#f8fafc" }}>
            <span className="text-gray-500">{labSearch.trim() ? `${labRows.length} of ${labTests.length}` : `${labTests.length} tests`}</span>
            <span className="text-gray-700">Prices total {pkr(labTotal)}</span>
          </div>
        </div>

        {/* Patient types */}
        <div className="card p-0 overflow-hidden flex flex-col" style={{ maxHeight: "34rem" }}>
          <SectionHeader icon="pi pi-id-card" title="Patient Types" count={patientTypes.length}
            sub="Card types show a card-number + holder box at registration"
            onAdd={() => openAdd("pt")} />
          <div className="overflow-y-auto flex-1">
            {patientTypes.length === 0 ? (
              <div className="p-4 text-sm text-gray-400">No patient types yet — add Civil, Health Card, Service Card…</div>
            ) : (
              <div className="divide-y">
                {patientTypes.map((p, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-2.5">
                    <span className="flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold shrink-0" style={{ background: "#f1f5f9", color: "#64748b" }}>{i + 1}</span>
                    <InputText value={p.name} onChange={(e) => setPT(i, { name: e.target.value })} placeholder="Type name" className="flex-1 min-w-0" />
                    <label className="flex items-center gap-1.5 text-xs font-medium text-gray-500 whitespace-nowrap shrink-0">
                      <InputSwitch checked={!!p.requiresCard} onChange={(e) => setPT(i, { requiresCard: e.value })} />
                      Card #
                    </label>
                    <Button icon="pi pi-trash" rounded text severity="danger" className="shrink-0" tooltip="Remove" tooltipOptions={{ position: "left" }}
                      onClick={() => confirmRemove("pt", i, p.name)} />
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between px-4 py-2.5 text-xs font-semibold" style={{ borderTop: "1px solid #eef2f6", background: "#f8fafc" }}>
            <span className="text-gray-500">{patientTypes.length} types</span>
            <span className="text-gray-700">{cardTypeCount} need a card #</span>
          </div>
        </div>
      </div>

      {/* Delete confirmation (specialty / lab test / patient type) */}
      <ConfirmDialog />

      {/* Add-item dialog — one modal that adapts to what's being added */}
      <Dialog visible={!!addKind} onHide={() => setAddKind(null)} modal style={{ width: "25rem", maxWidth: "95vw" }}
        header={<span className="flex items-center gap-2">{addKind ? <i className={ADD_META[addKind].icon} /> : null} {addKind ? ADD_META[addKind].title : ""}</span>}>
        {addKind && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">{ADD_META[addKind].nameLabel}</label>
              <InputText value={addForm.name} onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={ADD_META[addKind].namePh} className="w-full" autoFocus
                onKeyDown={(e) => { if (e.key === "Enter" && !addBusy) submitAdd(); }} />
            </div>
            {ADD_META[addKind].amountLabel ? (
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">{ADD_META[addKind].amountLabel}</label>
                <InputNumber value={addForm.amount} onValueChange={(e) => setAddForm((f) => ({ ...f, amount: e.value ?? 0 }))} min={0}
                  mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                  className="w-full" inputClassName="w-full" />
              </div>
            ) : null}
            {ADD_META[addKind].card ? (
              <label className="flex items-center gap-2 text-sm text-gray-600">
                <InputSwitch checked={addForm.card} onChange={(e) => setAddForm((f) => ({ ...f, card: e.value }))} />
                Requires a card number (shows a card # &amp; holder box at registration)
              </label>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button label="Cancel" severity="secondary" outlined onClick={() => setAddKind(null)} />
              <Button label="Add" icon="pi pi-check" loading={addBusy} onClick={submitAdd} />
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
