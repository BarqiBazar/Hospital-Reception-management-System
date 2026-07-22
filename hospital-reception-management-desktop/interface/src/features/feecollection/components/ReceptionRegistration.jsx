import { useState, useEffect, useContext, useRef } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { SelectButton } from "primereact/selectbutton";
import { InputSwitch } from "primereact/inputswitch";
import { Dialog } from "primereact/dialog";

import { feeCollectionApi } from "../api/feeCollectionApi";
import { useSettings } from "@/hooks/useSettings";
import { usePatient } from "@/features/patients/hooks/usePatient";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useFeeCollection } from "../hooks/useFeeCollection";
import { useDebounce } from "@/hooks/useDebounce";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { ReceiptModal } from "./ReceiptModal";
import { OutDoorTicket } from "./OutDoorTicket";
import { PatientHistorySheet } from "./PatientHistorySheet";

const SEX_OPTIONS = [{ label: "Male", value: "male" }, { label: "Female", value: "female" }, { label: "Other", value: "other" }];
const AGE_MODES = [{ label: "Age", value: "age" }, { label: "D.O.B", value: "dob" }];
const LEVELS = ["P1", "P2", "P3", "P4", "P5"].map((v) => ({ label: v, value: v }));
const ARRIVAL_MODES = ["Walk-in", "Ambulance", "Referred", "Police"].map((v) => ({ label: v, value: v }));
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Sudhanoti (Pallandri)", "Haveli (Forward Kahuta)", "Hattian Bala", "Neelum", "Kotli", "Mirpur", "Bhimber"];
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

// PK mobile: 11 digits starting 03, shown as 03XX-XXXXXXX.
const formatPkPhone = (raw) => {
  const d = (raw || "").replace(/\D/g, "").slice(0, 11);
  return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
};
const isValidPkPhone = (p) => /^03\d{2}-?\d{7}$/.test((p || "").trim());

const emptyForm = {
  name: "", father: "", gender: "", age: null, dob: null, phone: "", district: "Bagh",
  patientType: "", cardNumber: "", cardHolderName: "", cardHolderRelation: "",
  specialtyName: "", doctorName: "", level: "",
  // Emergency extras
  unknown: false, arrival: null, arrivalMode: "", broughtName: "", broughtRelation: "",
  mlc: false, mlcStation: "", mlcRef: "",
};

const ageFromDob = (dob) => {
  if (!dob) return null;
  const d = new Date(dob), now = new Date();
  let a = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a -= 1;
  return a >= 0 && a < 200 ? a : null;
};

// Per-desk config (paper-slip model). deskType comes from the logged-in receptionist's OPD Desk.
const DESKS = {
  general: { code: "general", title: "General OPD", opdName: "General OPD" },
  emergency: { code: "emergency", title: "Emergency OPD", opdName: "Emergency OPD" },
  specialist: { code: "specialist", title: "Specialist OPD", opdName: "Specialist OPD" },
};

/**
 * Reception — Patient Registration, adapted to the receptionist's desk:
 *  • General   — fixed OPD fee → Out-Door Patient Ticket
 *  • Specialist— pick specialty (fee auto) + type doctor name → Out-Door Patient Ticket
 *  • Emergency — free, triage level P1–P5 → Patient History Sheet
 */
export const ReceptionRegistration = ({ deskType = "general" }) => {
  const desk = DESKS[deskType] || DESKS.general;
  const isEmergency = deskType === "emergency";
  const isSpecialist = deskType === "specialist";

  const { settings } = useSettings();
  const opdFee = Number(settings?.opdFee ?? 0);
  const patientTypes = settings?.patientTypes || [];
  const specialtyTypes = settings?.specialtyTypes || [];
  // Private hospitals charge a consultation fee (+ one-time registration fee for new patients).
  const isPrivate = settings?.hospitalType === "private";
  const consultationFee = Number(settings?.consultationFee ?? 0);
  const registrationFee = Number(settings?.registrationFee ?? 0);

  const { createPatient, updatePatient, getAllPatients, isLoading: patientBusy } = usePatient();
  const { getAllOpds } = useOpd();
  const { collectFee, markReceived, isLoading: feeBusy } = useFeeCollection();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [opds, setOpds] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [ageMode, setAgeMode] = useState("age");
  const [existing, setExisting] = useState(null);
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 400);
  const [results, setResults] = useState([]);
  const [saved, setSaved] = useState(null);
  const [doneBusy, setDoneBusy] = useState(false);
  const [phoneMatches, setPhoneMatches] = useState(null); // patients found on the same phone (dialog)
  const nameRef = useRef(null);
  const formRef = useRef(null);
  const submitRef = useRef(null);
  const focusName = () => setTimeout(() => nameRef.current?.focus?.(), 50);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => { focusName(); }, []); // start typing the patient name immediately

  // Keyboard flow: pressing Enter in a typed field jumps to the next field; after the last it lands on
  // the action button. Dropdowns / date pickers / selectors keep their own keys.
  const focusOrder = () => {
    const root = formRef.current;
    if (!root) return [];
    const nodes = [...root.querySelectorAll("input:not([type=hidden]):not([disabled]), .p-dropdown:not(.p-disabled), .p-selectbutton .p-button:not(.p-disabled)")].filter((el) => el.offsetParent !== null);
    const out = []; const seen = new Set();
    for (const el of nodes) { const sb = el.closest(".p-selectbutton"); if (sb) { if (seen.has(sb)) continue; seen.add(sb); } out.push(el); }
    return out;
  };
  const move = (dir) => {
    const items = focusOrder();
    const a = document.activeElement;
    let idx = items.indexOf(a);
    if (idx === -1) {
      const c = a?.closest?.(".p-selectbutton, .p-dropdown");
      if (c) idx = items.findIndex((x) => x === c || c.contains(x) || x.closest?.(".p-selectbutton, .p-dropdown") === c);
    }
    if (idx === -1) return false;
    const n = idx + dir;
    if (n >= 0 && n < items.length) { items[n].focus(); return true; }
    if (dir > 0) { submitRef.current?.focus?.(); return true; } // past the last field → the action button
    return false;
  };
  // Enter / ↓ = next field, ↑ = previous. Works from any field (text, selector, dropdown). While a
  // dropdown or date panel is open, keys are left to it (↑↓ move options, Enter selects).
  const handleKey = (e) => {
    if (document.querySelector(".p-dropdown-panel, .p-datepicker-panel, .p-multiselect-panel")) return;
    const inDropdown = !!e.target.closest?.(".p-dropdown, .p-calendar");
    if (e.key === "ArrowDown") { if (move(1)) e.preventDefault(); }
    else if (e.key === "ArrowUp") { if (move(-1)) e.preventDefault(); }
    else if (e.key === "Enter") { if (inDropdown) return; if (move(1)) e.preventDefault(); } // Enter opens a dropdown; else advances
  };

  useEffect(() => { (async () => { const o = await getAllOpds(0, 50, "name", 1, ""); setOpds((o?.opds || []).filter((x) => x.status !== "inactive")); })(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { (async () => { const r = await getAllPatients(0, 20, "patient_id", -1, debounced || ""); setResults(r?.patients || []); })(); /* eslint-disable-next-line */ }, [debounced]);
  // Default the patient type to "Civil" (or the first configured type) for a new registration.
  useEffect(() => {
    if (!existing && !form.patientType && patientTypes.length) {
      const def = patientTypes.find((t) => /civil/i.test(t.name)) || patientTypes[0];
      if (def) set({ patientType: def.name });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientTypes, form.patientType, existing]);
  // Emergency: auto-stamp the arrival time on a fresh form (the clerk can still edit it).
  useEffect(() => {
    if (isEmergency && !form.arrival) set({ arrival: new Date() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEmergency, form.arrival]);

  // Unknown / unidentified emergency patient — fills the name so the ticket can still print.
  const toggleUnknown = (on) => {
    if (on) set({ unknown: true, name: form.name.trim() || "Unknown / Unidentified" });
    else set({ unknown: false, name: form.name === "Unknown / Unidentified" ? "" : form.name });
  };

  const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
  const emergencyOpd = opds.find((o) => o.kind === "emergency") || generalOpd;
  const specialistOpd = opds.find((o) => /special/i.test(o.name)) || opds.find((o) => o.kind === "other") || generalOpd;
  const deskOpd = isEmergency ? emergencyOpd : isSpecialist ? specialistOpd : generalOpd;

  const selectedType = patientTypes.find((t) => t.name === form.patientType);
  const needsCard = !!selectedType?.requiresCard;
  const selectedSpecialty = specialtyTypes.find((x) => x.name === form.specialtyName);
  // Add the one-time registration fee only for a NEW patient at a private hospital.
  const regFee = isPrivate && !existing ? registrationFee : 0;
  const generalBase = isPrivate ? consultationFee : opdFee;
  const fee = isEmergency ? 0 : isSpecialist ? Number(selectedSpecialty?.fee || 0) : (generalBase + regFee);
  const shownAge = ageMode === "dob" ? ageFromDob(form.dob) : form.age;

  const phoneOk = !form.phone.trim() || isValidPkPhone(form.phone);
  const canSubmit = !patientBusy && !feeBusy && form.name.trim() && form.patientType && phoneOk
    && (!needsCard || form.cardNumber.trim())
    && (!isSpecialist || form.specialtyName)
    && (!isEmergency || form.level);

  const pickExisting = (p) => {
    if (!p) { setExisting(null); setForm((f) => ({ ...emptyForm, specialtyName: f.specialtyName, doctorName: f.doctorName, level: f.level })); setAgeMode("age"); return; }
    setExisting(p);
    setForm((f) => ({
      ...f,
      name: p.name || "", father: p.fatherHusbandName || "", gender: p.gender || "",
      age: p.age ?? null, dob: p.dob ? new Date(p.dob) : null, phone: p.phone || "",
      district: p.location?.district || "", patientType: p.patientType || "", cardNumber: p.cardNumber || "",
      cardHolderName: p.cardHolderName || "", cardHolderRelation: p.cardHolderRelation || "",
    }));
    setAgeMode(p.dob ? "dob" : "age");
  };

  const buildCategory = () => ({
    id: null, code: desk.code, billingType: "flat",
    name: isSpecialist ? (form.specialtyName || "Specialist OPD") : desk.opdName,
  });

  const buildPatientPayload = () => {
    const age = ageMode === "dob" && form.dob ? ageFromDob(form.dob) : form.age;
    const dob = form.dob ? new Date(form.dob).toISOString().slice(0, 10) : "";
    return {
      patientName: form.name.trim(), patientPhone: form.phone.trim(), fatherHusbandName: form.father.trim(),
      gender: form.gender, age, dob,
      location: form.district ? { district: form.district, tehsil: "", unionCouncil: "", village: "" } : (existing?.location || null),
      patientType: form.patientType, cardNumber: needsCard ? form.cardNumber.trim() : "",
      cardHolderName: needsCard ? form.cardHolderName.trim() : "",
      cardHolderRelation: needsCard ? form.cardHolderRelation.trim() : "",
    };
  };
  const collectFor = async (patientId) => {
    const r = await collectFee({
      patient_id: patientId,
      category: buildCategory(),
      opd: deskOpd ? { id: deskOpd._id, name: deskOpd.name } : null,
      doctor: isSpecialist && form.doctorName.trim() ? { name: form.doctorName.trim() } : null,
      fee: { base: fee, tests: [], discount: 0, total: fee },
      paymentMethod: "cash", paymentStatus: isEmergency ? "free" : "paid",
      emergencyLevel: isEmergency ? form.level : undefined,
      ...(isEmergency ? {
        arrivalAt: form.arrival ? new Date(form.arrival).toISOString() : new Date().toISOString(),
        arrivalMode: form.arrivalMode || "",
        broughtByName: form.broughtName || "",
        broughtByRelation: form.broughtRelation || "",
        isMLC: !!form.mlc,
        mlcStation: form.mlc ? (form.mlcStation || "") : "",
        mlcRef: form.mlc ? (form.mlcRef || "") : "",
        isUnknown: !!form.unknown,
      } : {}),
    });
    setSaved(r?.transaction || null);
  };
  const createThenCollect = async () => { const id = (await createPatient(buildPatientPayload()))?.patient?._id; await collectFor(id); };
  const toastErr = (error) => showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Could not save the patient.", life: 3500 });

  const handleSubmit = async () => {
    if (!canSubmit) return;
    try {
      if (existing) { await updatePatient(existing._id, buildPatientPayload()); await collectFor(existing._id); return; }
      const phone = form.phone.trim();
      if (phone) {
        const digits = phone.replace(/\D/g, "");
        const r = await feeCollectionApi.findByPhone(phone);
        const matches = (r?.patients || []).filter((p) => (p.phone || "").replace(/\D/g, "") === digits);
        if (matches.length) { setPhoneMatches(matches); return; } // ask before creating a duplicate
      }
      await createThenCollect();
    } catch (error) { toastErr(error); }
  };
  const chooseExisting = async (p) => { setPhoneMatches(null); try { await collectFor(p._id); } catch (e) { toastErr(e); } };
  const createNewSamePhone = async () => { setPhoneMatches(null); try { await createThenCollect(); } catch (e) { toastErr(e); } };

  const resetAll = () => { setSaved(null); setForm(emptyForm); setExisting(null); setSearch(""); setAgeMode("age"); focusName(); };
  const handleDone = async () => {
    if (!saved?._id) { resetAll(); return; }
    setDoneBusy(true);
    try { await markReceived(saved._id); showGlobalToast({ severity: "success", summary: "Recorded", detail: "Registration recorded.", life: 2500 }); }
    finally { setDoneBusy(false); resetAll(); }
  };

  const patientOptions = results.map((p) => ({ label: `${p.name}${p.patient_id ? ` — ${p.patient_id}` : ""}${p.phone ? ` — ${p.phone}` : ""}`, value: p._id, _p: p }));

  const previewTxn = {
    patient_name: form.name, patient_father: form.father, patient_gender: form.gender,
    patient_age: shownAge, patient_district: form.district, patient_type: form.patientType,
    patient_card: needsCard ? form.cardNumber : "",
    patient_card_holder: needsCard ? form.cardHolderName : "",
    patient_card_relation: needsCard ? form.cardHolderRelation : "",
    patient_ref: existing?.patient_id || "", tokenNumber: null,
    category: buildCategory(), opd: { name: deskOpd?.name || desk.opdName },
    doctor: isSpecialist && form.doctorName ? { name: form.doctorName } : null,
    emergencyLevel: isEmergency ? form.level : null,
    grandTotal: fee, createdAt: new Date().toISOString(),
  };
  const Slip = isEmergency ? PatientHistorySheet : OutDoorTicket;
  const submitLabel = (existing ? "Update & Print " : "Register & Print ") + (isEmergency ? "Sheet" : "Ticket");

  const accent = isEmergency ? "#b4413c" : "#2563eb";
  const label = "text-sm font-semibold text-gray-700";
  // Slightly larger, roomier inputs across the form.
  const bigInput = { padding: "0.62rem 0.8rem", fontSize: "0.95rem" };

  return (
    <div className="w-full max-w-[84rem] mx-auto">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: accent, color: "#fff" }}>
          <i className={`pi ${isEmergency ? "pi-bolt" : isSpecialist ? "pi-user-plus" : "pi-id-card"}`} style={{ fontSize: "1.25rem" }} />
        </span>
        <div className="leading-tight">
          <div className="text-2xl font-bold">Patient Registration — {desk.title}</div>
          <div className="text-xs text-gray-500">{isEmergency ? "Free · Patient History Sheet" : "Out-Door Patient Ticket"} · <b>Enter</b> / <b>↓</b> next field, <b>↑</b> back</div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* ===== LEFT — the form ===== */}
        <div ref={formRef} onKeyDown={handleKey}>
          <div className="card p-6">
            {/* Returning patient (compact) */}
            <div className="flex items-center gap-2">
              <i className="pi pi-search text-gray-400 text-sm shrink-0" />
              <Dropdown value={existing?._id || null} options={patientOptions}
                onChange={(e) => pickExisting(patientOptions.find((o) => o.value === e.value)?._p || null)}
                filter onFilter={(e) => setSearch(e.filter)} placeholder="Returning patient? Search by ID or name"
                className="flex-1" showClear />
              {existing && <Button label="New" icon="pi pi-user-plus" text size="small" onClick={() => pickExisting(null)} />}
            </div>
            {existing && <div className="mt-1.5 text-xs font-medium flex items-center gap-1.5" style={{ color: "#1e40af" }}><i className="pi pi-pencil" /> Editing existing patient · {existing.patient_id}</div>}

            <div className="grid grid-cols-2 gap-x-4 gap-y-4 mt-4">
              {/* Key fields span the full width for an easy top-to-bottom flow */}
              <div className="flex flex-col gap-1.5 col-span-2">
                <div className="flex items-center justify-between">
                  <label className={label}>Patient Name *</label>
                  {isEmergency && (
                    <label className="flex items-center gap-1.5 text-xs font-medium text-gray-500 cursor-pointer">
                      <InputSwitch checked={form.unknown} onChange={(e) => toggleUnknown(e.value)} /> Unknown / Unidentified
                    </label>
                  )}
                </div>
                <InputText ref={nameRef} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Full name" className="w-full" style={bigInput} disabled={form.unknown} />
              </div>
              <div className="flex flex-col gap-1.5 col-span-2">
                <label className={label}>Father / Husband Name</label>
                <InputText value={form.father} onChange={(e) => set({ father: e.target.value })} placeholder="Father / husband name" className="w-full" style={bigInput} />
              </div>
              <div className="flex flex-col gap-1.5 col-span-2">
                <label className={label}>Sex</label>
                <SelectButton value={form.gender} options={SEX_OPTIONS} onChange={(e) => set({ gender: e.value })}
                  pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5" } }} />
              </div>

              {/* District + Phone — the only side-by-side pair */}
              <div className="flex flex-col gap-1.5">
                <label className={label}>District</label>
                {/* Editable: pick a listed district, or just type any other place if it isn't in the list. */}
                <Dropdown value={form.district} options={DISTRICTS.map((d) => ({ label: d, value: d }))}
                  onChange={(e) => set({ district: e.value })} editable placeholder="Select or type" showClear className="w-full" inputStyle={bigInput} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label}>Phone <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.phone} onChange={(e) => set({ phone: formatPkPhone(e.target.value) })} inputMode="numeric" placeholder="03XX-XXXXXXX" className="w-full"
                  style={{ ...bigInput, ...(form.phone.trim() && !isValidPkPhone(form.phone) ? { borderColor: "#ef4444" } : {}) }} />
                {form.phone.trim() && !isValidPkPhone(form.phone) ? <small className="text-red-500">Enter an 11-digit mobile, e.g. 0300-1234567</small> : null}
              </div>

              <div className="flex flex-col gap-1.5 col-span-2">
                <div className="flex items-center justify-between">
                  <label className={label}>Age</label>
                  <SelectButton value={ageMode} options={AGE_MODES} onChange={(e) => e.value && setAgeMode(e.value)} allowEmpty={false} pt={{ button: { className: "py-1 px-3 text-xs" } }} />
                </div>
                {ageMode === "age" ? (
                  <InputNumber value={form.age} onValueChange={(e) => set({ age: e.value ?? null })} min={0} max={150} placeholder="Years" className="w-full" inputClassName="w-full" inputStyle={bigInput} />
                ) : (
                  <div className="flex items-center gap-2">
                    <Calendar value={form.dob} onChange={(e) => set({ dob: e.value })} dateFormat="dd/mm/yy" showIcon maxDate={new Date()} monthNavigator yearNavigator yearRange="1900:2035" placeholder="Birth date" readOnlyInput className="flex-1" inputStyle={bigInput} />
                    {/* Auto-calculated age, shown in digits the moment a date is picked. */}
                    <span className="shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-2.5 text-base font-extrabold whitespace-nowrap"
                      style={{ background: shownAge != null ? "#eff6ff" : "#f1f5f9", color: shownAge != null ? "#2563eb" : "#94a3b8" }}>
                      <i className="pi pi-calculator" style={{ fontSize: "0.8rem" }} />
                      {shownAge != null ? `${shownAge} yrs` : "-- yrs"}
                    </span>
                  </div>
                )}
              </div>

              {/* Patient Type — roomy 3-column grid of equal cards (2 rows for the default 5–6 types) */}
              <div className="flex flex-col gap-1.5 col-span-2">
                <label className={label}>Patient Type *</label>
                <SelectButton value={form.patientType} options={patientTypes.map((t) => ({ label: t.name, value: t.name }))}
                  onChange={(e) => e.value && set({ patientType: e.value, cardNumber: "" })}
                  pt={{
                    root: { className: "grid grid-cols-3 gap-2" },
                    button: { className: "justify-center text-center py-3 leading-tight", style: { borderRadius: 8 } },
                  }} />
              </div>
              {needsCard && (
                <>
                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className={label}>{form.patientType} Number *</label>
                    <InputText value={form.cardNumber} onChange={(e) => set({ cardNumber: e.target.value })} placeholder="Card number" className="w-full" style={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Holder Name</label>
                    <InputText value={form.cardHolderName} onChange={(e) => set({ cardHolderName: e.target.value })} placeholder="Card holder's name" className="w-full" style={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Relation</label>
                    <InputText value={form.cardHolderRelation} onChange={(e) => set({ cardHolderRelation: e.target.value })} placeholder="e.g. Self, Son, Wife" className="w-full" style={bigInput} />
                  </div>
                </>
              )}
              {isSpecialist && (
                <>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Specialty *</label>
                    <Dropdown value={form.specialtyName} options={specialtyTypes.map((x) => ({ label: x.name, value: x.name }))} onChange={(e) => set({ specialtyName: e.value })} placeholder="Select specialty" className="w-full" filter />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Doctor Name</label>
                    <InputText value={form.doctorName} onChange={(e) => set({ doctorName: e.target.value })} placeholder="Available doctor's name" className="w-full" style={bigInput} />
                  </div>
                </>
              )}
              {isEmergency && (
                <>
                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className={label}>Triage Level *</label>
                    <SelectButton value={form.level} options={LEVELS} onChange={(e) => e.value && set({ level: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5" } }} />
                  </div>
                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className={label}>Arrival Date &amp; Time</label>
                    <Calendar value={form.arrival} onChange={(e) => set({ arrival: e.value })} showTime hourFormat="12" showIcon
                      dateFormat="dd/mm/yy" maxDate={new Date()} className="w-full" inputStyle={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5 col-span-2">
                    <label className={label}>Mode of Arrival</label>
                    <SelectButton value={form.arrivalMode} options={ARRIVAL_MODES} onChange={(e) => set({ arrivalMode: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5" } }} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Brought By <span className="text-gray-400 font-normal">(optional)</span></label>
                    <InputText value={form.broughtName} onChange={(e) => set({ broughtName: e.target.value })} placeholder="Attendant name" className="w-full" style={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Relation</label>
                    <InputText value={form.broughtRelation} onChange={(e) => set({ broughtRelation: e.target.value })} placeholder="e.g. Brother, Neighbour" className="w-full" style={bigInput} />
                  </div>
                  <div className="col-span-2 flex items-center justify-between rounded-lg border p-3" style={{ borderColor: form.mlc ? "#fca5a5" : "#e5e7eb", background: form.mlc ? "#fef2f2" : "#fff" }}>
                    <div>
                      <div className="font-semibold text-sm">Medico-Legal Case (MLC)</div>
                      <div className="text-xs text-gray-500">Police case — capture station &amp; reference #</div>
                    </div>
                    <InputSwitch checked={form.mlc} onChange={(e) => set({ mlc: e.value })} />
                  </div>
                  {form.mlc && (
                    <>
                      <div className="flex flex-col gap-1.5">
                        <label className={label}>Police Station</label>
                        <InputText value={form.mlcStation} onChange={(e) => set({ mlcStation: e.target.value })} placeholder="Police station" className="w-full" style={bigInput} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={label}>Reference #</label>
                        <InputText value={form.mlcRef} onChange={(e) => set({ mlcRef: e.target.value })} placeholder="MLC / FIR reference" className="w-full" style={bigInput} />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* ===== RIGHT — compact live preview with the action at the bottom of the slip ===== */}
        <div className="xl:sticky xl:top-3">
          <div className="flex items-center gap-2 mb-2 text-sm text-gray-500">
            <i className="pi pi-eye" /> Live preview
            <span className="ml-auto text-xs text-gray-400">Serial No. auto-assigned</span>
          </div>
          <div className="rounded-xl" style={{ background: "#eef2f6", padding: "16px" }}>
            <div className="doc-sheet" style={{ background: "#fff", boxShadow: "0 8px 30px rgba(15,23,42,0.14)", borderRadius: 8, padding: "20px 24px" }}>
              <Slip transaction={previewTxn} preview compact />
            </div>

            {/* Amount to collect — Specialist (per-specialty fee) and Private General (consultation +
                registration). Government General OPD's fixed fee stays hidden; Emergency is free. */}
            {(isSpecialist || (isPrivate && !isEmergency)) && (
              <div className="rounded-lg px-4 py-2.5 mt-3" style={{ background: "#fff", border: "1px solid #bfdbfe" }}>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-600 flex items-center gap-2"><i className="pi pi-money-bill" style={{ color: "#2563eb" }} /> Amount to collect</span>
                  <span className="text-2xl font-extrabold" style={{ color: "#2563eb" }}>{isSpecialist ? (form.specialtyName ? pkr(fee) : "Select specialty") : pkr(fee)}</span>
                </div>
                {!isSpecialist && isPrivate && regFee > 0 && (
                  <div className="text-xs text-gray-500 mt-1 text-right">Consultation {pkr(consultationFee)} + Registration {pkr(regFee)}</div>
                )}
              </div>
            )}
            <Button ref={submitRef} label={submitLabel} icon="pi pi-check" size="large" className="w-full mt-3"
              loading={patientBusy || feeBusy} disabled={!canSubmit} onClick={handleSubmit} />
          </div>
          <div className="text-center text-xs text-gray-400 mt-2">The printed copy is full-size with a large area for the doctor.</div>
        </div>
      </div>

      {/* Same-phone prompt — a family can share a number; pick the existing patient or register a new one. */}
      <Dialog visible={!!phoneMatches} onHide={() => setPhoneMatches(null)} modal draggable={false} style={{ width: "34rem", maxWidth: "94vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-phone" style={{ color: "#d97706" }} /> Same phone number found</span>}>
        <p className="text-sm text-gray-600">
          {(phoneMatches || []).length} patient{(phoneMatches || []).length === 1 ? " is" : "s are"} already registered with <b>{form.phone}</b>. Is it the same person?
        </p>
        <div className="space-y-2 mt-3 max-h-[46vh] overflow-auto">
          {(phoneMatches || []).map((p) => (
            <button key={p._id} type="button" onClick={() => chooseExisting(p)}
              className="w-full text-left rounded-lg border p-3 flex items-center justify-between transition-colors hover:bg-blue-50" style={{ borderColor: "#e2e8f0" }}>
              <span className="min-w-0">
                <span className="font-semibold">{p.name}</span> <span className="text-gray-400">· {p.patient_id}</span>
                <span className="block text-xs text-gray-500 truncate">
                  {[p.patientType, p.fatherHusbandName, p.age != null ? `${p.age} yrs` : ""].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
              <span className="text-blue-600 text-sm font-medium flex items-center gap-1 shrink-0">Select <i className="pi pi-arrow-right" /></span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between mt-4 pt-3 border-t">
          <span className="text-sm text-gray-500">Different person?</span>
          <Button label="Register new on this phone" icon="pi pi-user-plus" onClick={createNewSamePhone} loading={patientBusy || feeBusy} />
        </div>
      </Dialog>

      <ReceiptModal visible={!!saved} transaction={saved} title={existing ? "Updated" : "Registered"} onClose={resetAll} onNew={resetAll} onDone={handleDone} doneBusy={doneBusy} />
    </div>
  );
};
