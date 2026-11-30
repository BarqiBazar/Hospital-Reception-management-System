import { useState, useEffect, useMemo, useContext, useRef } from "react";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { SelectButton } from "primereact/selectbutton";
import { InputSwitch } from "primereact/inputswitch";

import { usePatient } from "@/features/patients/hooks/usePatient";
import { PatientForm } from "@/features/patients/components/PatientForm";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useDoctor } from "@/features/doctors/hooks/useDoctor";
import { useProcedure } from "@/features/procedures/hooks/useProcedure";
import { useFeeCollection } from "../hooks/useFeeCollection";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { useDebounce } from "@/hooks/useDebounce";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { newRequestId } from "@/utils/idempotency";
import { idAliases } from "@/utils/patientId";
import { isValidCnic } from "@/utils/cnic";
import { ReceiptModal } from "./ReceiptModal";
import { DoctorPickerModal } from "./DoctorPickerModal";

const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const CAT_ICON = { general: "pi pi-user", emergency: "pi pi-bolt" };

// Payment methods — Health Card is a PAYMENT METHOD available on ANY service (the program pays,
// tracked as non-cash for reimbursement), not a service type of its own.
const PAYMENT_OPTIONS = [
  { label: "Cash", value: "cash" }, { label: "Bank", value: "bank_transfer" },
  { label: "Wallet", value: "digital_wallet" }, { label: "Health Card", value: "health_card" },
];
// Paper-slip model: the desk collects the fixed General OPD fee and prints the Out-Door Patient Ticket.
// Lab / Procedure / Health-Card are retired for now (revisited in a later phase).
const TYPES = [
  { key: "opd", label: "General OPD", icon: "pi pi-user", perm: "feecollection", tone: "#2563eb" },
];

const Step = ({ n, title, hint }) => (
  <div className="flex items-center gap-2 mb-3">
    <span className="flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold text-white shrink-0" style={{ background: "#2563eb" }}>{n}</span>
    <span className="font-semibold">{title}</span>
    {hint ? <span className="text-xs text-gray-400 ml-auto">{hint}</span> : null}
  </div>
);

/**
 * Collection desk — real-world flow: pick the SERVICE (OPD Consultation / Laboratory /
 * Procedure-Surgery), enter its details, choose HOW it is paid (cash / bank / wallet / health card),
 * then collect & print. Health Card works for any service; choosing it reveals the card fields.
 */
export const UnifiedCollectionForm = ({ initialType = null }) => {
  const { isAdmin, userPermissions, staffRole, department, allowedOpds, defaultCategory } = useAuth();
  const { settings } = useSettings();
  const opdFee = Number(settings?.opdFee ?? 0); // fixed General OPD fee (Super Admin sets it)
  const { getAllPatients } = usePatient();
  const { getAllOpds } = useOpd();
  const { getAllDoctors } = useDoctor();
  const { getAllProcedures } = useProcedure();
  const { collectFee, markReceived, isLoading } = useFeeCollection();
  const { getFeeReport } = useFeeReport();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const allowedTypes = useMemo(() => TYPES.filter((t) => isAdmin || userPermissions?.[t.perm]?.create), [isAdmin, userPermissions]);

  const [type, setType] = useState(null);
  const [patients, setPatients] = useState([]);
  // Visit categories were a separate catalogue that nothing charges against any more; the desk's
  // category is derived from the OPD it is collected at.
  const categories = [];
  const [opds, setOpds] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [tests, setTests] = useState([]);
  const [procedures, setProcedures] = useState([]);

  const [patientId, setPatientId] = useState(null);
  const [opdId, setOpdId] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [categoryId, setCategoryId] = useState(null);
  const [doctorId, setDoctorId] = useState(null);
  const [discount, setDiscount] = useState(0);
  const [selectedTestIds, setSelectedTestIds] = useState([]);
  // Procedure
  const [procedureId, setProcedureId] = useState(null);
  const [useCustomProc, setUseCustomProc] = useState(false);
  const [customProcName, setCustomProcName] = useState("");
  const [customProcFee, setCustomProcFee] = useState(0);
  // Health-card payment fields
  const [cardNumber, setCardNumber] = useState("");
  const [beneficiary, setBeneficiary] = useState("");

  const [patientSearch, setPatientSearch] = useState("");
  const debouncedSearch = useDebounce(patientSearch, 400);
  const [showRegister, setShowRegister] = useState(false);
  const [showDoctorPicker, setShowDoctorPicker] = useState(false);
  const [doctorLoad, setDoctorLoad] = useState({});
  const [saved, setSaved] = useState(null);
  const [doneBusy, setDoneBusy] = useState(false);

  const isHealthCard = paymentMethod === "health_card";

  useEffect(() => {
    if (type || !allowedTypes.length) return;
    const preferred = allowedTypes.find((t) => t.key === initialType);
    setType(preferred ? preferred.key : allowedTypes[0].key);
  }, [allowedTypes, type, initialType]);

  useEffect(() => {
    (async () => {
      // This form only offers General OPD (see TYPES) — the lab and health-card flows moved to the
      // reception desk long ago, so their catalogues are no longer fetched.
      const [o, d, pr] = await Promise.all([
        getAllOpds(0, 200, "name", 1, ""),
        getAllDoctors(0, 200, "name", 1, ""),
        getAllProcedures(0, 500, "name", 1, ""),
      ]);
      setOpds((o?.opds || []).filter((x) => x.status !== "inactive"));
      setDoctors((d?.doctors || []).filter((x) => x.status !== "inactive"));
      setProcedures((pr?.procedures || []).filter((x) => x.status !== "inactive"));
      const iso = toISODate(new Date());
      const rep = await getFeeReport(iso, iso);
      const map = {};
      (rep?.byDoctor || []).forEach((x) => { map[x.key] = x.count; });
      setDoctorLoad(map);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => { const r = await getAllPatients(0, 50, "patient_id", -1, debouncedSearch || ""); setPatients(r?.patients || []); })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  // OPD desk scoping — mirror server/utils/opdScope.js. Receptionists are limited to their assigned
  // OPD(s); everyone else (Super Admin, MS, Accountant) sees all. null = unrestricted.
  const allowedOpdIds = useMemo(() => {
    if (isAdmin || staffRole === "admin" || staffRole === "accountant") return null;
    const ids = (allowedOpds || []).map((o) => o?.id).filter(Boolean);
    if (ids.length) return ids;
    if (department?.id) return [department.id]; // legacy single-OPD assignment
    return null; // receptionist with no OPD assigned → unrestricted
  }, [isAdmin, staffRole, allowedOpds, department]);

  const visibleOpds = useMemo(
    () => (allowedOpdIds ? opds.filter((o) => allowedOpdIds.includes(o._id)) : opds),
    [opds, allowedOpdIds]
  );
  const opdLocked = !!allowedOpdIds && visibleOpds.length <= 1; // exactly one desk → fixed, not chooseable

  // Pre-select the home OPD (or the only allowed desk); keep the selection within the allowed set.
  // OPD consultations derive their OPD from the chosen fee card instead (see derivedOpd below), so
  // this only pre-fills the lab / procedure desks.
  useEffect(() => {
    if (type === "opd") return;
    if (!visibleOpds.length) return;
    if (opdId && visibleOpds.some((o) => o._id === opdId)) return; // already valid
    if (department?.id && visibleOpds.some((o) => o._id === department.id)) { setOpdId(department.id); return; }
    if (allowedOpdIds) setOpdId(visibleOpds[0]._id); // restricted: default into an allowed desk
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, department, visibleOpds, allowedOpdIds]);

  const labCategory = categories.find((c) => c.code === "laboratory") || { _id: null, name: "Laboratory", code: "laboratory", billingType: "lab" };

  // General OPD is a single fixed fee — the department is the general-kind OPD, chosen automatically and
  // shown read-only (no fee cards, no second OPD pick).
  const generalOpd = useMemo(() => visibleOpds.find((o) => o.kind === "general") || visibleOpds[0], [visibleOpds]);
  const derivedOpd = useMemo(() => {
    if (type !== "opd") return { list: visibleOpds, auto: null, unified: false };
    return generalOpd ? { list: [generalOpd], auto: generalOpd._id, unified: true } : { list: visibleOpds, auto: null, unified: false };
  }, [type, generalOpd, visibleOpds]);

  // Apply the auto-selected OPD department for consultations.
  useEffect(() => {
    if (type === "opd" && derivedOpd.auto && opdId !== derivedOpd.auto) setOpdId(derivedOpd.auto);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, derivedOpd.auto]);
  const selectedTests = useMemo(() => tests.filter((t) => selectedTestIds.includes(t._id)), [tests, selectedTestIds]);
  const selectedProc = procedures.find((p) => p._id === procedureId);
  const selectedPatient = patients.find((p) => p._id === patientId);
  const selectedDoctor = doctors.find((d) => d._id === doctorId);

  // General OPD is a single FIXED fee (paper-slip model) — no fee-card selection.
  const base =
    type === "opd" ? opdFee
    : type === "lab" ? selectedTests.reduce((s, t) => s + (Number(t.price) || 0), 0)
    : (useCustomProc ? Number(customProcFee) || 0 : (selectedProc?.price || 0));
  const total = Math.max(0, base - (Number(discount) || 0));

  const serviceReady =
    type === "opd" ? true // fixed fee — just needs a patient
    : type === "lab" ? selectedTests.length > 0
    : (useCustomProc ? (customProcName.trim().length > 0 && Number(customProcFee) > 0) : !!procedureId);
  // Every visit is a registered patient with a CNIC (the server refuses anything else).
  const patientReady = !!selectedPatient && isValidCnic(selectedPatient.cnic);
  const canSave = !isLoading && patientReady && serviceReady && (!isHealthCard || cardNumber.trim().length > 0);

  const patientOptions = patients.map((p) => ({ label: `${p.name}${p.patient_id ? ` — ${p.patient_id}` : ""}${p.phone ? ` — ${p.phone}` : ""}`, value: p._id, idSearch: idAliases(p.patient_id) }));
  const procedureOptions = procedures.map((p) => ({ label: `${p.name}${p.category ? ` (${p.category})` : ""} — ${pkr(p.price)}`, value: p._id }));

  const buildPayload = () => {
    const opd = opds.find((o) => o._id === opdId);
    const opdObj = opd ? { id: opd._id, name: opd.name } : null;
    const doc = doctors.find((d) => d._id === doctorId);
    const doctorObj = doc ? { id: doc._id, name: doc.name, specialization: doc.specialization } : null;
    // Payer: Health Card = program-paid (non-cash), else the patient pays by the chosen method.
    const payer = isHealthCard
      ? { paymentMethod: "health_card", paymentStatus: "health_card", healthCard: { number: cardNumber.trim(), beneficiary: beneficiary.trim() } }
      : { paymentMethod, paymentStatus: "paid" };

    if (type === "opd") {
      return {
        patient_id: patientId,
        // General OPD is a single fixed-fee category (paper-slip model) — no visit-category record.
        category: { id: null, name: "General OPD", code: "general", billingType: "flat" },
        opd: opdObj, doctor: doctorObj,
        fee: { base, tests: [], discount: Number(discount) || 0, total },
        ...payer,
      };
    }
    if (type === "lab") {
      return {
        patient_id: patientId,
        category: { id: labCategory._id, name: labCategory.name, code: "laboratory", billingType: "lab" },
        opd: opdObj, doctor: null,
        fee: { base: 0, tests: selectedTests.map((t) => ({ name: t.name, price: Number(t.price) || 0 })), discount: Number(discount) || 0, total },
        ...payer,
      };
    }
    // procedure / surgery
    const procName = useCustomProc ? customProcName.trim() : (selectedProc?.name || "Procedure");
    return {
      patient_id: patientId,
      category: { id: useCustomProc ? null : (selectedProc?._id || null), name: procName, code: "procedure", billingType: "procedure" },
      opd: opdObj, doctor: doctorObj,
      fee: { base, tests: [], discount: Number(discount) || 0, total },
      ...payer,
    };
  };

  // Duplicate-charge protection (same scheme as ReceptionRegistration): a synchronous lock — the
  // `canSave` guard is React state and lags a render behind a double-click — plus an idempotency key
  // the server records at most one fee for. Key rotates only after a confirmed save / cleared form.
  const submitLockRef = useRef(false);
  const requestIdRef = useRef(newRequestId());
  const handleSave = async () => {
    if (!canSave || submitLockRef.current) return;
    submitLockRef.current = true;
    try {
      const res = await collectFee({ ...buildPayload(), clientRequestId: requestIdRef.current });
      requestIdRef.current = newRequestId();
      showGlobalToast({ severity: "success", summary: "Collected", detail: res?.message || "Saved", life: 2500 });
      setSaved(res?.transaction || null);
    } catch (error) {
      const data = error?.response?.data;
      if (data?.code === "DUPLICATE_SUSPECTED" && data?.transaction) {
        // Already recorded moments ago — show the existing receipt instead of a dead-end error.
        setSaved(data.transaction);
        showGlobalToast({
          severity: "warn", summary: "Already recorded",
          detail: `This fee was already saved${data.transaction.receiptNumber ? ` (${data.transaction.receiptNumber})` : ""}. Reprint the receipt — do not charge again.`,
          life: 6000,
        });
        return;
      }
      showGlobalToast({ severity: "error", summary: "Error", detail: data?.message || "Failed to collect", life: 3500 });
    } finally {
      submitLockRef.current = false;
    }
  };

  const resetForm = () => {
    setPatientId(null); setCategoryId(defaultCategory?.id || null); setDoctorId(null); setDiscount(0);
    setSelectedTestIds([]); setProcedureId(null); setUseCustomProc(false); setCustomProcName(""); setCustomProcFee(0);
    setCardNumber(""); setBeneficiary(""); setPaymentMethod("cash");
    requestIdRef.current = newRequestId();
  };
  const closeAndReset = () => { setSaved(null); resetForm(); };

  const handleDone = async () => {
    if (!saved?._id) { closeAndReset(); return; }
    setDoneBusy(true);
    try { await markReceived(saved._id); showGlobalToast({ severity: "success", summary: "Recorded", detail: "Collection marked as received.", life: 2500 }); }
    finally { setDoneBusy(false); closeAndReset(); }
  };

  const onPatientRegistered = (created) => {
    setShowRegister(false);
    const p = created?.patient;
    if (p?._id) { setPatients((prev) => [p, ...prev]); setPatientId(p._id); if (isHealthCard && !beneficiary) setBeneficiary(p.name || ""); }
  };

  const activeType = TYPES.find((t) => t.key === type);
  const resultTitle = type === "opd" ? "OPD Fee Recorded" : type === "lab" ? "Lab Fee Recorded" : "Procedure Fee Recorded";
  const stepN = (n) => (allowedTypes.length > 1 ? n : n - 1);

  return (
    <div className="w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2">
          <i className="pi pi-money-bill" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
          <span className="text-2xl font-bold">Fee Collection</span>
        </div>
        <div className="text-sm text-gray-500 mt-1">Pick the service, add the details, choose how it's paid, then collect &amp; print.</div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* ===== LEFT — form ===== */}
        <div className="lg:col-span-2 space-y-4">
          {/* Service */}
          {allowedTypes.length > 1 && (
            <div className="card p-4">
              <Step n={1} title="What is the fee for?" />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {allowedTypes.map((tp) => {
                  const active = type === tp.key;
                  return (
                    <button key={tp.key} type="button" onClick={() => setType(tp.key)}
                      className="rounded-xl border p-3 flex items-center gap-3 transition-all hover:-translate-y-0.5"
                      style={{ borderColor: active ? tp.tone : "#e2e8f0", background: active ? `${tp.tone}12` : "#fff", boxShadow: active ? "0 6px 16px rgba(37,99,235,0.14)" : "none" }}>
                      <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: active ? tp.tone : "#f1f5f9", color: active ? "#fff" : "#64748b" }}>
                        <i className={tp.icon} />
                      </span>
                      <span className="font-semibold text-sm">{tp.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Patient */}
          <div className="card p-4">
            <Step n={stepN(2)} title="Patient" hint={selectedPatient ? selectedPatient.name : "Choose a patient"} />
            <div className="flex gap-2">
              <Dropdown value={patientId} options={patientOptions} onChange={(e) => setPatientId(e.value)} filter filterBy="label,idSearch" onFilter={(e) => setPatientSearch(e.filter)} placeholder="Search patient by name / phone / ref" className="flex-1" />
              <Button label="New" icon="pi pi-user-plus" type="button" outlined onClick={() => setShowRegister(true)} />
            </div>
            {patients.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2 items-center">
                <span className="text-xs text-gray-400">Recent:</span>
                {patients.slice(0, 8).map((p) => (
                  <button key={p._id} type="button" onClick={() => setPatientId(p._id)}
                    className="text-xs px-2.5 py-1 rounded-full border transition-colors"
                    style={{ borderColor: patientId === p._id ? "#2563eb" : "#e2e8f0", background: patientId === p._id ? "#eff6ff" : "#fff", color: patientId === p._id ? "#2563eb" : "#475569" }}>
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Service details */}
          <div className="card p-4">
            <Step n={stepN(3)} title={activeType?.label || "Details"} />
            {type === "opd" && (
              <div className="rounded-xl border p-4 flex items-center justify-between" style={{ borderColor: "#2563eb", background: "#eff6ff" }}>
                <div className="flex items-center gap-3">
                  <span className="flex items-center justify-center h-10 w-10 rounded-lg" style={{ background: "#2563eb", color: "#fff" }}><i className="pi pi-user" /></span>
                  <div>
                    <div className="font-semibold" style={{ color: "#1e40af" }}>General OPD</div>
                    <div className="text-xs text-gray-500">Fixed fee — set in Hospital Setup</div>
                  </div>
                </div>
                <div className="text-2xl font-bold" style={{ color: "#2563eb" }}>{pkr(opdFee)}</div>
              </div>
            )}
            {type === "lab" && (
              <div className="space-y-3">
                <MultiSelect value={selectedTestIds} options={tests.map((t) => ({ label: `${t.name} — ${pkr(t.price)}`, value: t._id }))} onChange={(e) => setSelectedTestIds(e.value)} filter display="chip" placeholder="Select one or more tests" className="w-full" emptyMessage="No tests — add them under Configuration → Lab Tests" />
                {selectedTests.length > 0 && (
                  <table className="w-full text-sm">
                    <tbody>{selectedTests.map((t) => (<tr key={t._id} className="border-b"><td className="py-1">{t.name}</td><td className="py-1 text-end">{pkr(t.price)}</td></tr>))}</tbody>
                  </table>
                )}
              </div>
            )}
            {type === "procedure" && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-500">Pick from list</span>
                  <InputSwitch checked={useCustomProc} onChange={(e) => setUseCustomProc(e.value)} />
                  <span className="text-sm text-gray-500">Custom procedure</span>
                </div>
                {!useCustomProc ? (
                  <Dropdown value={procedureId} options={procedureOptions} onChange={(e) => setProcedureId(e.value)} filter
                    placeholder="Select a procedure / surgery" className="w-full"
                    emptyMessage="No procedures — add them under Configuration → Procedures, or use Custom" />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1">
                      <label className="text-sm text-gray-500">Procedure / surgery name *</label>
                      <InputText value={customProcName} onChange={(e) => setCustomProcName(e.target.value)} placeholder="e.g. Wound dressing, Minor surgery" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-sm text-gray-500">Fee *</label>
                      <InputNumber value={customProcFee} onValueChange={(e) => setCustomProcFee(e.value ?? 0)} min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Details: OPD, doctor, discount, payment */}
          <div className="card p-4">
            <Step n={stepN(4)} title="Payment & details" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {type === "opd" && derivedOpd.unified ? (
                // Unified: the OPD is taken from the chosen fee card — shown read-only, not asked again.
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">OPD / Department</label>
                  <div className="rounded-lg px-3 py-2 bg-gray-50 flex items-center gap-2" style={{ border: "1px solid #e5e7eb", minHeight: "2.6rem" }}>
                    <i className="pi pi-check-circle" style={{ color: "#2563eb" }} />
                    <span className="text-sm font-medium">{visibleOpds.find((o) => o._id === opdId)?.name || derivedOpd.list[0]?.name || "—"}</span>
                    <span className="text-xs text-gray-400 ml-auto">from selected category</span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">OPD / Department</label>
                  <Dropdown
                    value={opdId}
                    options={(type === "opd" ? derivedOpd.list : visibleOpds).map((o) => ({ label: o.name, value: o._id }))}
                    onChange={(e) => setOpdId(e.value)}
                    placeholder="Select OPD"
                    showClear={!allowedOpdIds}
                    disabled={type !== "opd" && opdLocked}
                  />
                  {allowedOpdIds && (
                    <span className="text-xs text-gray-400">
                      {opdLocked ? "Assigned to your OPD desk." : "Limited to your assigned OPD desks."}
                    </span>
                  )}
                </div>
              )}
              {(type === "opd" || type === "procedure") && (
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Doctor</label>
                  <button type="button" onClick={() => setShowDoctorPicker(true)}
                    className="w-full text-left rounded-lg px-3 py-2 flex items-center justify-between transition-colors hover:bg-blue-50"
                    style={{ border: "1px solid #d1d5db", minHeight: "2.6rem" }}>
                    {selectedDoctor ? (
                      <span className="min-w-0">
                        <span className="block text-sm font-medium truncate">{selectedDoctor.name}</span>
                        <span className="block text-[11px] text-gray-400 truncate">{selectedDoctor.specialization || "General"}</span>
                      </span>
                    ) : (<span className="text-gray-400 text-sm">Choose a doctor…</span>)}
                    <i className="pi pi-users text-gray-400 ml-2" />
                  </button>
                </div>
              )}
              <div className="flex flex-col gap-1">
                <label className="text-sm text-gray-500">Discount (PKR)</label>
                <InputNumber value={discount} onValueChange={(e) => setDiscount(e.value ?? 0)} min={0} max={base} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
              </div>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <label className="text-sm text-gray-500">How is it paid?</label>
                <SelectButton value={paymentMethod} options={PAYMENT_OPTIONS} onChange={(e) => e.value && setPaymentMethod(e.value)} allowEmpty={false} />
              </div>

              {/* Health-card fields appear for ANY service when Health Card is the payment method */}
              {isHealthCard && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="text-sm text-gray-500">Health Card Number *</label>
                    <InputText value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} placeholder="Card / beneficiary number" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-sm text-gray-500">Beneficiary Name</label>
                    <InputText value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} placeholder="Defaults to patient name" />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ===== RIGHT — checkout summary ===== */}
        <div className="lg:col-span-1">
          <div className="card overflow-hidden lg:sticky lg:top-24">
            <div className="px-5 py-3 font-semibold flex items-center gap-2 text-white" style={{ background: "linear-gradient(135deg, #2563eb, #1e40af)" }}>
              <i className="pi pi-receipt" /> Summary
            </div>
            <div className="p-5 space-y-3">
              <div className="text-sm space-y-2">
                <div className="flex justify-between gap-2"><span className="text-gray-500">Service</span><span className="font-medium">{activeType?.label}</span></div>
                <div className="flex justify-between gap-2"><span className="text-gray-500">Patient</span><span className="font-medium text-right truncate">{selectedPatient?.name || "—"}</span></div>
                {type === "opd" && <div className="flex justify-between gap-2"><span className="text-gray-500">Service</span><span className="font-medium text-right truncate">General OPD</span></div>}
                {type === "lab" && <div className="flex justify-between"><span className="text-gray-500">Tests</span><span className="font-medium">{selectedTests.length}</span></div>}
                {type === "procedure" && <div className="flex justify-between gap-2"><span className="text-gray-500">Procedure</span><span className="font-medium text-right truncate">{useCustomProc ? (customProcName || "—") : (selectedProc?.name || "—")}</span></div>}
                <div className="flex justify-between"><span className="text-gray-500">Fee</span><span className="font-medium">{pkr(base)}</span></div>
                {discount ? <div className="flex justify-between text-amber-600"><span>Discount</span><span>- {pkr(discount)}</span></div> : null}
                <div className="flex justify-between"><span className="text-gray-500">Payment</span><span className="font-medium capitalize">{isHealthCard ? "Health Card" : (paymentMethod || "cash").replace("_", " ")}</span></div>
              </div>
              <div className="rounded-xl px-4 py-3" style={{ background: isHealthCard ? "#fff7ed" : "#f0fdf4", border: `1px solid ${isHealthCard ? "#fed7aa" : "#bbf7d0"}` }}>
                <div className="text-xs text-gray-500 uppercase tracking-wider">{isHealthCard ? "Program covers" : "Total Payable"}</div>
                <div className="text-3xl font-extrabold" style={{ color: isHealthCard ? "#b45309" : "#166534" }}>{pkr(total)}</div>
              </div>
              <Button label="Collect & Print" icon="pi pi-check" className="w-full" onClick={handleSave} loading={isLoading} disabled={!canSave} size="large" />
              {!canSave && !isLoading ? (
                <div className="text-xs text-gray-400 text-center flex items-center justify-center gap-1"><i className="pi pi-info-circle" />
                  {!selectedPatient
                    ? "Choose a patient."
                    : !patientReady
                      ? "This patient has no CNIC. Add it under Patients → Edit."
                      : !serviceReady
                        ? (type === "opd" ? "Select a category." : type === "lab" ? "Select at least one test." : "Pick or enter a procedure.")
                        : "Enter the health card number."}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <ReceiptModal visible={!!saved} transaction={saved} title={resultTitle} onClose={closeAndReset} onNew={closeAndReset} onDone={handleDone} doneBusy={doneBusy} />
      <DoctorPickerModal visible={showDoctorPicker} onHide={() => setShowDoctorPicker(false)} doctors={doctors} loadMap={doctorLoad} selectedId={doctorId} onSelect={(d) => setDoctorId(d?._id || null)} />
      <Dialog visible={showRegister} style={{ width: "48rem" }} breakpoints={{ "960px": "90vw" }} header="Register New Patient" modal onHide={() => setShowRegister(false)} draggable={false}>
        <PatientForm mode="create" onSuccess={onPatientRegistered} onCancel={() => setShowRegister(false)} />
      </Dialog>
    </div>
  );
};
