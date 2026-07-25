import { useState, useEffect, useContext, useRef } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { SelectButton } from "primereact/selectbutton";
import { InputSwitch } from "primereact/inputswitch";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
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
import { LabTicket } from "./LabTicket";
import { PatientRecordPanel } from "./PatientRecordPanel";
import { patientApi } from "@/features/patients/api/patientApi";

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
  name: "", father: "", cnic: "", gender: "", age: null, dob: null, phone: "", district: "Bagh",
  patientType: "", cardNumber: "", cardHolderName: "", cardHolderRelation: "",
  specialtyName: "", doctorName: "", level: "", tests: [],
  // Emergency extras (arrival time is the token's save time — no manual picker)
  unknown: false, arrivalMode: "", broughtName: "", broughtRelation: "",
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
  laboratory: { code: "laboratory", title: "Laboratory", opdName: "Laboratory" },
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
  const isLaboratory = deskType === "laboratory";
  // Specialist & Laboratory work on patients ALREADY registered (at General OPD): select by ID/search,
  // no new registration form.
  const searchOnly = isSpecialist || isLaboratory;

  const { settings } = useSettings();
  const opdFee = Number(settings?.opdFee ?? 0);
  const patientTypes = settings?.patientTypes || [];
  const specialtyTypes = settings?.specialtyTypes || [];
  const labTests = settings?.labTests || [];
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
  const [scanCode, setScanCode] = useState("");   // USB QR-scanner buffer (holds the scanned patient ID)
  const [scanning, setScanning] = useState(false); // looking up a scanned patient (drives the spinner)
  const [history, setHistory] = useState(null);   // loaded patient's past visits (null = nobody loaded)
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showRecord, setShowRecord] = useState(false); // the patient-record dialog
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 400);
  const [results, setResults] = useState([]);
  const [saved, setSaved] = useState(null);
  const [doneBusy, setDoneBusy] = useState(false);
  const [phoneMatches, setPhoneMatches] = useState(null); // patients found on the same phone (dialog)
  const [showPreview, setShowPreview] = useState(true);    // slip receipt shown by default
  const [testSearch, setTestSearch] = useState("");        // search within the lab-tests box
  const [specSearch, setSpecSearch] = useState("");        // search within the specialty box
  const nameRef = useRef(null);
  const formRef = useRef(null);
  const submitRef = useRef(null);
  const scanRef = useRef(null);
  const focusName = () => setTimeout(() => nameRef.current?.focus?.(), 50);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => { focusName(); }, []); // start typing the patient name immediately

  // F2 jumps focus to the QR scan box, so a receptionist can scan a returning patient's ticket
  // without reaching for the mouse.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "F2") { e.preventDefault(); scanRef.current?.focus?.(); scanRef.current?.select?.(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
  // Unknown / unidentified emergency patient — fills the name so the ticket can still print.
  const toggleUnknown = (on) => {
    if (on) set({ unknown: true, name: form.name.trim() || "Unknown / Unidentified" });
    else set({ unknown: false, name: form.name === "Unknown / Unidentified" ? "" : form.name });
  };

  const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
  const emergencyOpd = opds.find((o) => o.kind === "emergency") || generalOpd;
  const specialistOpd = opds.find((o) => /special/i.test(o.name)) || opds.find((o) => o.kind === "other") || generalOpd;
  const labOpd = opds.find((o) => /lab/i.test(o.name)) || opds.find((o) => o.kind === "laboratory") || generalOpd;
  const deskOpd = isEmergency ? emergencyOpd : isSpecialist ? specialistOpd : isLaboratory ? labOpd : generalOpd;

  const selectedType = patientTypes.find((t) => t.name === form.patientType);
  const needsCard = !!selectedType?.requiresCard;
  const selectedSpecialty = specialtyTypes.find((x) => x.name === form.specialtyName);
  // Laboratory: the selected tests (with prices) and their sum.
  const selectedTests = labTests.filter((t) => (form.tests || []).includes(t.name)).map((t) => ({ name: t.name, price: Number(t.price) || 0 }));
  const testsTotal = selectedTests.reduce((s, t) => s + t.price, 0);
  const labFiltered = labTests.filter((t) => !testSearch.trim() || (t.name || "").toLowerCase().includes(testSearch.trim().toLowerCase()));
  const toggleTest = (name) => set({ tests: (form.tests || []).includes(name) ? form.tests.filter((x) => x !== name) : [...(form.tests || []), name] });
  const specFiltered = specialtyTypes.filter((x) => !specSearch.trim() || (x.name || "").toLowerCase().includes(specSearch.trim().toLowerCase()));
  // Add the one-time registration fee only for a NEW patient at a private hospital.
  const regFee = isPrivate && !existing ? registrationFee : 0;
  const generalBase = isPrivate ? consultationFee : opdFee;
  const fee = isEmergency ? 0
    : isSpecialist ? Number(selectedSpecialty?.fee || 0)
      : isLaboratory ? testsTotal
        : (generalBase + regFee);
  const shownAge = ageMode === "dob" ? ageFromDob(form.dob) : form.age;

  const phoneOk = !form.phone.trim() || isValidPkPhone(form.phone);
  // What's still missing to submit — also drives the hint under the button so a disabled button is
  // never a mystery. Emergency is FREE and often for an unidentified patient, so it needs only a name
  // (or the Unknown toggle) + a triage level — NOT a patient type or card.
  const missing = [];
  if (searchOnly) {
    if (!existing) missing.push("select the patient");
  } else {
    if (!form.name.trim()) missing.push("patient name");
    if (!isEmergency && !form.patientType) missing.push("patient type");
    if (!isEmergency && needsCard && !form.cardNumber.trim()) missing.push(`${form.patientType || "card"} number`);
  }
  if (isSpecialist && !form.specialtyName) missing.push("a specialty");
  if (isLaboratory && selectedTests.length === 0) missing.push("at least one test");
  if (isEmergency && !form.level) missing.push("triage level");
  if (!phoneOk) missing.push("a valid phone (or clear it)");
  const canSubmit = !patientBusy && !feeBusy && missing.length === 0;
  // Tells the user exactly what's blocking submission when the button is disabled.
  const missingHint = (!canSubmit && !patientBusy && !feeBusy && missing.length) ? (
    <div className="text-xs mt-2 flex items-start gap-1.5" style={{ color: "#b45309" }}>
      <i className="pi pi-info-circle" style={{ marginTop: 2 }} />
      <span>To register, add: {missing.join(", ")}.</span>
    </div>
  ) : null;

  // Pull a returning patient's past visits (once per selection) for the side Patient Record panel.
  const loadHistory = async (p) => {
    if (!p?.patient_id) { setHistory(null); return; }
    setHistoryLoading(true);
    try { const r = await feeCollectionApi.getByPatient(p.patient_id); setHistory(r?.transactions || []); }
    catch { setHistory([]); }
    finally { setHistoryLoading(false); }
  };

  const pickExisting = (p) => {
    if (!p) { setExisting(null); setForm((f) => ({ ...emptyForm, specialtyName: f.specialtyName, doctorName: f.doctorName, level: f.level })); setAgeMode("age"); setHistory(null); setShowRecord(false); return; }
    setExisting(p);
    setForm((f) => ({
      ...f,
      name: p.name || "", father: p.fatherHusbandName || "", cnic: p.cnic || "", gender: p.gender || "",
      age: p.age ?? null, dob: p.dob ? new Date(p.dob) : null, phone: p.phone || "",
      district: p.location?.district || "", patientType: p.patientType || "", cardNumber: p.cardNumber || "",
      cardHolderName: p.cardHolderName || "", cardHolderRelation: p.cardHolderRelation || "",
    }));
    setAgeMode(p.dob ? "dob" : "age");
    loadHistory(p); // the concise side box + the "Show record" dialog read from this
  };

  // USB QR/barcode scanner types the patient ID (e.g. P-000123) then Enter. Resolve them in ONE indexed
  // hit (by-ref) and load them like a manual pick; a spinner shows the lookup is running.
  const scanPatient = async (raw) => {
    const code = `${raw || ""}`.trim().replace(/\s+/g, "").toUpperCase();
    if (!code) return;
    setScanning(true);
    try {
      // Fast path: exact lookup by the printed ID.
      let hit = null;
      try { hit = await patientApi.getByRef(code); } catch { hit = null; }
      // Fallback: fuzzy search (partial code / older ticket).
      if (!hit?._id) {
        const r = await getAllPatients(0, 10, "patient_id", -1, code);
        const list = r?.patients || [];
        hit = list.find((p) => `${p.patient_id || ""}`.toUpperCase() === code) || (list.length === 1 ? list[0] : null);
      }
      setScanCode("");
      if (hit?._id) {
        pickExisting(hit);
        showGlobalToast({ severity: "success", summary: "Patient loaded", detail: `${hit.name} · ${hit.patient_id}`, life: 2000 });
      } else {
        setSearch(code); // let staff verify / pick manually
        showGlobalToast({ severity: "warn", summary: "Not found", detail: `No patient matches “${code}”.`, life: 3500 });
      }
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Lookup failed", detail: e?.response?.data?.message || "Could not look up the patient.", life: 3500 });
    } finally {
      setScanning(false);
      setTimeout(() => scanRef.current?.focus?.(), 30); // keep focus ready for the next scan
    }
  };

  const buildCategory = () => ({
    id: null, code: desk.code, billingType: isLaboratory ? "tests" : "flat",
    name: isSpecialist ? (form.specialtyName || "Specialist OPD") : desk.opdName,
  });

  const buildPatientPayload = () => {
    const age = ageMode === "dob" && form.dob ? ageFromDob(form.dob) : form.age;
    const dob = form.dob ? new Date(form.dob).toISOString().slice(0, 10) : "";
    return {
      patientName: form.name.trim(), patientPhone: form.phone.trim(), fatherHusbandName: form.father.trim(),
      cnic: form.cnic.trim(),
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
      fee: { base: isLaboratory ? 0 : fee, tests: isLaboratory ? selectedTests : [], discount: 0, total: fee },
      paymentMethod: "cash", paymentStatus: isEmergency ? "free" : "paid",
      emergencyLevel: isEmergency ? form.level : undefined,
      ...(isEmergency ? {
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

  const resetAll = () => { setSaved(null); setForm(emptyForm); setExisting(null); setSearch(""); setAgeMode("age"); setHistory(null); setShowRecord(false); focusName(); };
  const handleDone = async () => {
    if (!saved?._id) { resetAll(); return; }
    setDoneBusy(true);
    try { await markReceived(saved._id); showGlobalToast({ severity: "success", summary: "Recorded", detail: "Registration recorded.", life: 2500 }); }
    finally { setDoneBusy(false); resetAll(); }
  };

  const patientOptions = results.map((p) => ({ label: `${p.name}${p.patient_id ? ` — ${p.patient_id}` : ""}${p.phone ? ` — ${p.phone}` : ""}`, value: p._id, _p: p }));

  const previewTxn = {
    patient_name: form.name, patient_father: form.father, patient_cnic: form.cnic, patient_gender: form.gender,
    patient_age: shownAge, patient_district: form.district, patient_type: form.patientType,
    patient_card: needsCard ? form.cardNumber : "",
    patient_card_holder: needsCard ? form.cardHolderName : "",
    patient_card_relation: needsCard ? form.cardHolderRelation : "",
    patient_ref: existing?.patient_id || "", tokenNumber: null,
    category: buildCategory(), opd: { name: deskOpd?.name || desk.opdName },
    doctor: isSpecialist && form.doctorName ? { name: form.doctorName } : null,
    emergencyLevel: isEmergency ? form.level : null,
    fee: { base: isLaboratory ? 0 : fee, tests: isLaboratory ? selectedTests : [], discount: 0, total: fee },
    ...(isEmergency ? {
      arrivalMode: form.arrivalMode, broughtByName: form.broughtName, broughtByRelation: form.broughtRelation,
      isMLC: form.mlc, mlcStation: form.mlcStation, mlcRef: form.mlcRef,
    } : {}),
    grandTotal: fee, createdAt: new Date().toISOString(),
  };
  const Slip = isEmergency ? PatientHistorySheet : isLaboratory ? LabTicket : OutDoorTicket;
  const submitLabel = (searchOnly ? "Collect & Print " : (existing ? "Update & Print " : "Register & Print "))
    + (isEmergency ? "Sheet" : isLaboratory ? "Lab Receipt" : "Ticket");

  // Amount-to-collect panel (Specialist fee, Laboratory tests total, or Private General consultation + reg).
  const amountValue = isSpecialist ? (form.specialtyName ? pkr(fee) : "Select specialty")
    : isLaboratory ? (selectedTests.length ? pkr(fee) : "Select tests")
      : pkr(fee);
  const amountNode = (isSpecialist || isLaboratory || (isPrivate && !isEmergency)) ? (
    <div className="rounded-lg px-4 py-2.5" style={{ background: "#fff", border: "1px solid #bfdbfe" }}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-gray-600 flex items-center gap-2"><i className="pi pi-money-bill" style={{ color: "#2563eb" }} /> Amount to collect</span>
        <span className="text-2xl font-extrabold" style={{ color: "#2563eb" }}>{amountValue}</span>
      </div>
      {isLaboratory && selectedTests.length > 0 && (
        <div className="text-xs text-gray-500 mt-1 text-right">{selectedTests.length} test(s) selected</div>
      )}
      {!isSpecialist && !isLaboratory && isPrivate && regFee > 0 && (
        <div className="text-xs text-gray-500 mt-1 text-right">Consultation {pkr(consultationFee)} + Registration {pkr(regFee)}</div>
      )}
    </div>
  ) : null;

  const accent = isEmergency ? "#b4413c" : isLaboratory ? "#0891b2" : "#2563eb";
  const label = "text-sm font-semibold text-gray-700";
  // Slightly larger, roomier inputs across the form.
  const bigInput = { padding: "0.62rem 0.8rem", fontSize: "0.95rem" };

  // The side column opens when the slip preview is toggled on OR a patient's record is loaded. With it
  // open the form is 2 columns; otherwise a clean full-width 4-column dense grid.
  const sideOpen = showPreview || !!existing; // the slip receipt, plus the concise patient box when one is loaded
  const gridCls = `grid gap-x-4 gap-y-4 mt-4 ${sideOpen ? "grid-cols-2" : "grid-cols-4 grid-flow-dense"}`;
  const fFull = sideOpen ? "col-span-2" : "col-span-4"; // whole row (Patient Type, MLC, card number)
  const fWide = sideOpen ? "col-span-2" : "col-span-2"; // full when narrow, half when wide (Name, Sex, Age)
  const fHalf = "col-span-1";                               // half when narrow, quarter when wide (District, Phone, …)

  return (
    <div className="w-full max-w-[94rem] mx-auto">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: accent, color: "#fff" }}>
          <i className={`pi ${isEmergency ? "pi-bolt" : isSpecialist ? "pi-user-plus" : isLaboratory ? "pi-flask" : "pi-id-card"}`} style={{ fontSize: "1.25rem" }} />
        </span>
        <div className="leading-tight">
          <div className="text-2xl font-bold">{searchOnly ? "Fee Collection" : "Patient Registration"} — {desk.title}</div>
          <div className="text-xs text-gray-500">{isEmergency ? "Free · Patient History Sheet" : isLaboratory ? "Laboratory Test Slip" : "Out-Door Patient Ticket"} · <b>Enter</b> / <b>↓</b> next field, <b>↑</b> back</div>
        </div>
        <Button className="ml-auto" size="small" outlined
          icon={showPreview ? "pi pi-eye-slash" : "pi pi-eye"}
          label={showPreview ? "Hide preview" : "Show preview"}
          onClick={() => setShowPreview((v) => !v)} />
      </div>

      {/* QR scan bar — a USB scanner "types" the patient ID printed on their ticket + Enter, which
          instantly loads that patient here. Kept OUTSIDE the form so its Enter isn't hijacked by the
          field-to-field navigation. */}
      <div className="mb-4 rounded-lg border p-2.5 flex items-center gap-2" style={{ borderColor: "#bfdbfe", background: "#f0f9ff" }}>
        <i className={`pi ${scanning ? "pi-spin pi-spinner" : "pi-qrcode"}`} style={{ color: accent, fontSize: "1.15rem" }} />
        <InputText ref={scanRef} value={scanCode}
          onChange={(e) => setScanCode(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); scanPatient(e.currentTarget.value); } }}
          placeholder={scanning ? "Looking up patient…" : "Scan the QR on a patient's ticket to load them  ·  or press F2, then scan"}
          className="flex-1" />
        {scanning
          ? <span className="text-xs font-medium text-blue-600 flex items-center gap-1.5 pr-1 shrink-0"><i className="pi pi-spin pi-spinner" /> Looking up…</span>
          : scanCode ? <Button label="Find" icon="pi pi-search" size="small" onClick={() => scanPatient(scanCode)} /> : null}
      </div>

      <div className={`grid grid-cols-1 gap-6 items-start ${sideOpen ? "xl:grid-cols-[1.4fr_1fr]" : ""}`}>
        {/* ===== LEFT — the form (full width when the preview is hidden) ===== */}
        <div ref={formRef} onKeyDown={handleKey}>
          <div className="card p-6">
            {/* Patient search — a fixed scrollable box with a top search bar for the search-only desks;
                a compact dropdown for the register desks (where a new patient is usually being added). */}
            {searchOnly ? (
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
                <div className="p-2" style={{ borderBottom: "1px solid #eef2f6", background: "#f8fafc" }}>
                  <IconField iconPosition="left" className="w-full block">
                    <InputIcon className="pi pi-search" />
                    <InputText value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient by ID, name or phone" className="w-full" autoFocus />
                  </IconField>
                </div>
                <div className="overflow-y-auto" style={{ maxHeight: "13rem" }}>
                  {results.length === 0 ? (
                    <div className="p-3 text-sm text-gray-400">{search.trim() ? "No registered patient found." : "Type to find a patient registered at the General OPD."}</div>
                  ) : (
                    results.map((p) => (
                      <button key={p._id} type="button" onClick={() => pickExisting(p)}
                        className="w-full text-left px-3 py-2 flex items-center justify-between hover:bg-blue-50"
                        style={{ borderBottom: "1px solid #f1f5f9", background: existing?._id === p._id ? "#eff6ff" : "#fff" }}>
                        <span className="min-w-0">
                          <span className="font-medium">{p.name}</span>
                          <span className="block text-xs text-gray-500 truncate">{[p.patient_id, p.phone, p.fatherHusbandName].filter(Boolean).join(" · ") || "—"}</span>
                        </span>
                        {existing?._id === p._id && <i className="pi pi-check-circle text-blue-600 shrink-0" />}
                      </button>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <i className="pi pi-search text-gray-400 text-sm shrink-0" />
                  <Dropdown value={existing?._id || null} options={patientOptions}
                    onChange={(e) => pickExisting(patientOptions.find((o) => o.value === e.value)?._p || null)}
                    filter onFilter={(e) => setSearch(e.filter)}
                    placeholder="Returning patient? Search by ID or name"
                    className="flex-1" showClear />
                  {existing && <Button label="New" icon="pi pi-user-plus" text size="small" onClick={() => pickExisting(null)} />}
                </div>
                {existing && <div className="mt-1.5 text-xs font-medium flex items-center gap-1.5" style={{ color: "#1e40af" }}><i className="pi pi-pencil" /> Editing existing patient · {existing.patient_id}</div>}
              </>
            )}

            <div className={gridCls}>
              {/* Specialist / Laboratory: the patient is already registered at the General OPD — pick them
                  above; there is no new-patient form here. */}
              {searchOnly && (existing ? (
                <div className="col-span-full rounded-lg border p-3 flex flex-wrap items-center gap-x-4 gap-y-1" style={{ background: "#f0f9ff", borderColor: "#bfdbfe" }}>
                  <span className="font-bold text-base">{existing.name}</span>
                  <span className="text-sm text-gray-500">ID {existing.patient_id}</span>
                  {existing.fatherHusbandName ? <span className="text-sm text-gray-500">S/O {existing.fatherHusbandName}</span> : null}
                  {existing.age != null ? <span className="text-sm text-gray-500">{existing.age} yrs</span> : null}
                  {existing.gender ? <span className="text-sm text-gray-500 capitalize">{existing.gender}</span> : null}
                  {existing.patientType ? <span className="text-sm text-gray-500">{existing.patientType}</span> : null}
                  {existing.cnic ? <span className="text-sm text-gray-500">CNIC {existing.cnic}</span> : null}
                  {existing.phone ? <span className="text-sm text-gray-500">{existing.phone}</span> : null}
                </div>
              ) : (
                <div className="col-span-full rounded-lg border border-dashed p-4 text-center text-sm text-gray-500">
                  <i className="pi pi-search mr-1" /> Search and select the patient above — they were registered at the General OPD.
                </div>
              ))}

              {/* Register desks (General / Emergency): full patient details */}
              {!searchOnly && (<>
              {/* Key fields span the full width for an easy top-to-bottom flow */}
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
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
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>Father / Husband Name</label>
                <InputText value={form.father} onChange={(e) => set({ father: e.target.value })} placeholder="Father / husband name" className="w-full" style={bigInput} />
              </div>
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>CNIC <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.cnic} onChange={(e) => set({ cnic: e.target.value })} keyfilter={/[\d-]/} placeholder="99999-9999999-9" className="w-full" style={bigInput} />
              </div>
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>Sex</label>
                <SelectButton value={form.gender} options={SEX_OPTIONS} onChange={(e) => set({ gender: e.value })}
                  pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5" } }} />
              </div>

              {/* District + Phone — the only side-by-side pair */}
              <div className="flex flex-col gap-1.5">
                <label className={label}>District</label>
                {/* Editable: pick a listed district, or just type any other place if it isn't in the list. */}
                <Dropdown value={form.district} options={DISTRICTS.map((d) => ({ label: d, value: d }))}
                  onChange={(e) => set({ district: e.value })} editable placeholder="Select or type" showClear className="w-full" pt={{ input: { style: bigInput } }} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label}>Phone <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.phone} onChange={(e) => set({ phone: formatPkPhone(e.target.value) })} inputMode="numeric" placeholder="03XX-XXXXXXX" className="w-full"
                  style={{ ...bigInput, ...(form.phone.trim() && !isValidPkPhone(form.phone) ? { borderColor: "#ef4444" } : {}) }} />
                {form.phone.trim() && !isValidPkPhone(form.phone) ? <small className="text-red-500">Enter an 11-digit mobile, e.g. 0300-1234567</small> : null}
              </div>

              <div className={`flex flex-col gap-1.5 ${fWide}`}>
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
              <div className={`flex flex-col gap-1.5 ${fFull}`}>
                <label className={label}>Patient Type {isEmergency ? <span className="text-gray-400 font-normal">(optional)</span> : "*"}</label>
                <SelectButton value={form.patientType} options={patientTypes.map((t) => ({ label: t.name, value: t.name }))}
                  onChange={(e) => e.value && set({ patientType: e.value, cardNumber: "" })}
                  pt={{
                    root: { className: "grid grid-cols-3 gap-2" },
                    button: { className: "justify-center text-center py-3 leading-tight", style: { borderRadius: 8 } },
                  }} />
              </div>
              {needsCard && (
                <>
                  <div className={`flex flex-col gap-1.5 ${fFull}`}>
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
              </>)}
              {isSpecialist && (
                <>
                  <div className={`flex flex-col gap-1.5 ${fWide}`}>
                    <label className={label}>Specialty *</label>
                    {/* Fixed scrollable box: top search + a selectable list of specialties (with fees). */}
                    <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
                      <div className="p-2" style={{ borderBottom: "1px solid #eef2f6", background: "#f8fafc" }}>
                        <IconField iconPosition="left" className="w-full block">
                          <InputIcon className="pi pi-search" />
                          <InputText value={specSearch} onChange={(e) => setSpecSearch(e.target.value)} placeholder="Search specialty…" className="w-full" />
                        </IconField>
                      </div>
                      <div className="overflow-y-auto" style={{ maxHeight: "13rem" }}>
                        {specialtyTypes.length === 0 ? (
                          <div className="p-3 text-sm text-gray-400">No specialties configured — the Super Admin adds them in Hospital Setup.</div>
                        ) : specFiltered.length === 0 ? (
                          <div className="p-3 text-sm text-gray-400">No specialty matches “{specSearch}”.</div>
                        ) : (
                          specFiltered.map((sp) => {
                            const on = form.specialtyName === sp.name;
                            return (
                              <button key={sp.name} type="button" onClick={() => set({ specialtyName: sp.name })}
                                className="w-full text-left px-3 py-2 flex items-center gap-2.5 hover:bg-blue-50"
                                style={{ borderBottom: "1px solid #f1f5f9", background: on ? "#eff6ff" : "#fff" }}>
                                <span className="flex items-center justify-center h-5 w-5 rounded-full shrink-0"
                                  style={{ border: `1.5px solid ${on ? "#2563eb" : "#cbd5e1"}` }}>
                                  {on && <span className="h-2.5 w-2.5 rounded-full" style={{ background: "#2563eb" }} />}
                                </span>
                                <span className="flex-1 min-w-0 truncate">{sp.name}</span>
                                <span className="font-semibold shrink-0">{pkr(sp.fee)}</span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                  <div className={`flex flex-col gap-1.5 ${fWide}`}>
                    <label className={label}>Doctor Name</label>
                    <InputText value={form.doctorName} onChange={(e) => set({ doctorName: e.target.value })} placeholder="Available doctor's name" className="w-full" style={bigInput} />
                  </div>
                </>
              )}
              {isLaboratory && (
                <div className={`flex flex-col gap-1.5 ${fFull}`}>
                  <label className={label}>Tests * <span className="text-gray-400 font-normal">— prices set by the Super Admin</span></label>
                  {/* Fixed scrollable box: top search bar + a checkable, scrollable list of tests. */}
                  <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
                    <div className="p-2 flex items-center gap-2" style={{ borderBottom: "1px solid #eef2f6", background: "#f8fafc" }}>
                      <IconField iconPosition="left" className="flex-1">
                        <InputIcon className="pi pi-search" />
                        <InputText value={testSearch} onChange={(e) => setTestSearch(e.target.value)} placeholder="Search tests…" className="w-full" />
                      </IconField>
                      <span className="text-xs font-semibold text-gray-500 shrink-0 whitespace-nowrap">{selectedTests.length} selected</span>
                    </div>
                    <div className="overflow-y-auto" style={{ maxHeight: "15rem" }}>
                      {labTests.length === 0 ? (
                        <div className="p-3 text-sm text-gray-400">No tests configured — the Super Admin adds them in Hospital Setup.</div>
                      ) : labFiltered.length === 0 ? (
                        <div className="p-3 text-sm text-gray-400">No tests match “{testSearch}”.</div>
                      ) : (
                        labFiltered.map((tst) => {
                          const on = (form.tests || []).includes(tst.name);
                          return (
                            <button key={tst.name} type="button" onClick={() => toggleTest(tst.name)}
                              className="w-full text-left px-3 py-2 flex items-center gap-2.5 hover:bg-blue-50"
                              style={{ borderBottom: "1px solid #f1f5f9", background: on ? "#eff6ff" : "#fff" }}>
                              <span className="flex items-center justify-center h-5 w-5 rounded shrink-0"
                                style={{ border: `1.5px solid ${on ? "#2563eb" : "#cbd5e1"}`, background: on ? "#2563eb" : "#fff" }}>
                                {on && <i className="pi pi-check text-white" style={{ fontSize: "0.7rem" }} />}
                              </span>
                              <span className="flex-1 min-w-0 truncate">{tst.name}</span>
                              <span className="font-semibold shrink-0">{pkr(tst.price)}</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                    {selectedTests.length > 0 && (
                      <div className="flex items-center justify-between px-3 py-2 text-sm font-bold" style={{ borderTop: "1px solid #eef2f6", background: "#f9fafb" }}>
                        <span>Total ({selectedTests.length})</span><span>{pkr(testsTotal)}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {isEmergency && (
                <>
                  {/* Full-width when the preview is shown; they pair up only in the wide hidden mode. */}
                  <div className={`flex flex-col gap-1.5 ${fWide}`}>
                    <label className={label}>Triage Level *</label>
                    <SelectButton value={form.level} options={LEVELS} onChange={(e) => e.value && set({ level: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5 px-1 whitespace-nowrap" } }} />
                  </div>
                  <div className={`flex flex-col gap-1.5 ${fWide}`}>
                    <label className={label}>Mode of Arrival</label>
                    <SelectButton value={form.arrivalMode} options={ARRIVAL_MODES} onChange={(e) => set({ arrivalMode: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5 px-1 text-sm whitespace-nowrap" } }} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Brought By <span className="text-gray-400 font-normal">(optional)</span></label>
                    <InputText value={form.broughtName} onChange={(e) => set({ broughtName: e.target.value })} placeholder="Attendant name" className="w-full" style={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Relation</label>
                    <InputText value={form.broughtRelation} onChange={(e) => set({ broughtRelation: e.target.value })} placeholder="e.g. Brother, Neighbour" className="w-full" style={bigInput} />
                  </div>
                  <div className={`${fFull} flex items-center justify-between rounded-lg border p-3`} style={{ borderColor: form.mlc ? "#fca5a5" : "#e5e7eb", background: form.mlc ? "#fef2f2" : "#fff" }}>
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

            {/* When the preview is hidden, the action lives at the bottom of the (full-width) form */}
            {!showPreview && (
              <div className="mt-5 pt-4 border-t flex flex-col sm:flex-row sm:items-center gap-3">
                {amountNode && <div className="sm:flex-1">{amountNode}</div>}
                <div className={amountNode ? "sm:w-auto sm:min-w-[18rem]" : "sm:max-w-md sm:ml-auto w-full"}>
                  <Button ref={submitRef} label={submitLabel} icon="pi pi-check" size="large" className="w-full"
                    loading={patientBusy || feeBusy} disabled={!canSubmit} onClick={handleSubmit} />
                  {missingHint}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ===== RIGHT — concise "has a record?" box (when a patient is loaded) + the slip receipt ===== */}
        {sideOpen && (
          <div className="xl:sticky xl:top-3 space-y-3">
            {existing && (
              <div className="rounded-xl border bg-white p-3 flex items-center gap-3" style={{ borderColor: "#bfdbfe" }}>
                <span className="flex items-center justify-center h-10 w-10 rounded-full shrink-0" style={{ background: "#dbeafe", color: "#1e40af" }}><i className="pi pi-user" /></span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm truncate">{existing.name} <span className="text-xs font-normal text-gray-400">· {existing.patient_id}</span></div>
                  <div className="text-xs text-gray-500 truncate flex items-center gap-1.5 mt-0.5">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium"
                      style={{ background: (history && history.length ? "#dcfce7" : "#f1f5f9"), color: (history && history.length ? "#15803d" : "#64748b") }}>
                      {historyLoading ? "checking…" : (history && history.length ? "Has record" : "No prior visits")}
                    </span>
                    {history && history.length ? <span>{history.length} visit{history.length === 1 ? "" : "s"}</span> : null}
                  </div>
                </div>
                <Button label="Show record" icon="pi pi-id-card" size="small" onClick={() => setShowRecord(true)} />
              </div>
            )}
            {showPreview && (
              <div>
                <div className="flex items-center gap-2 mb-2 text-sm text-gray-500">
                  <i className="pi pi-eye" /> Live preview
                  <span className="ml-auto text-xs text-gray-400">Serial No. auto-assigned</span>
                </div>
                <div className="rounded-xl" style={{ background: "#eef2f6", padding: "16px" }}>
                  <div className="doc-sheet" style={{ background: "#fff", boxShadow: "0 8px 30px rgba(15,23,42,0.14)", borderRadius: 8, padding: "20px 24px" }}>
                    <Slip transaction={previewTxn} preview compact />
                  </div>
                  {amountNode && <div className="mt-3">{amountNode}</div>}
                  <Button ref={submitRef} label={submitLabel} icon="pi pi-check" size="large" className="w-full mt-3"
                    loading={patientBusy || feeBusy} disabled={!canSubmit} onClick={handleSubmit} />
                  {missingHint}
                </div>
                <div className="text-center text-xs text-gray-400 mt-2">The printed copy is full-size with a large area for the doctor.</div>
              </div>
            )}
          </div>
        )}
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

      {/* Patient record — opens automatically when a returning patient is loaded; closable + reopenable. */}
      <Dialog visible={showRecord && !!existing} onHide={() => setShowRecord(false)} modal dismissableMask draggable={false}
        style={{ width: "34rem", maxWidth: "96vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-id-card" style={{ color: "#2563eb" }} /> Patient record</span>}>
        <PatientRecordPanel patient={existing} history={history} loading={historyLoading} bare />
      </Dialog>

      <ReceiptModal visible={!!saved} transaction={saved} title={existing ? "Updated" : "Registered"} onClose={resetAll} onNew={resetAll} onDone={handleDone} doneBusy={doneBusy} />
    </div>
  );
};
