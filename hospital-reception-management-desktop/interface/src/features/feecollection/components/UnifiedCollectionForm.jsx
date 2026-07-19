import { useState, useEffect, useMemo, useContext } from "react";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { SelectButton } from "primereact/selectbutton";

import { usePatient } from "@/features/patients/hooks/usePatient";
import { PatientForm } from "@/features/patients/components/PatientForm";
import { useVisitCategory } from "@/features/visitcategories/hooks/useVisitCategory";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useDoctor } from "@/features/doctors/hooks/useDoctor";
import { useLabTest } from "@/features/labtests/hooks/useLabTest";
import { useFeeCollection } from "../hooks/useFeeCollection";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { useAuth } from "@/hooks/useAuth";
import { useDebounce } from "@/hooks/useDebounce";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { ReceiptModal } from "./ReceiptModal";
import { DoctorPickerModal } from "./DoctorPickerModal";

const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const CAT_ICON = { general: "pi pi-user", emergency: "pi pi-bolt", laboratory: "pi pi-list", health_card: "pi pi-id-card" };
const PAYMENT_OPTIONS = [
  { label: "Cash", value: "cash" }, { label: "Bank", value: "bank_transfer" }, { label: "Wallet", value: "digital_wallet" },
];
const TYPES = [
  { key: "opd", label: "OPD Fee", icon: "pi pi-money-bill", perm: "feecollection", tone: "#2563eb" },
  { key: "lab", label: "Laboratory", icon: "pi pi-list", perm: "labcollection", tone: "#0891b2" },
  { key: "health", label: "Health Card", icon: "pi pi-id-card", perm: "healthcard", tone: "#f59e0b" },
];

const Step = ({ n, title, hint }) => (
  <div className="flex items-center gap-2 mb-3">
    <span className="flex items-center justify-center h-6 w-6 rounded-full text-xs font-bold text-white shrink-0" style={{ background: "#2563eb" }}>{n}</span>
    <span className="font-semibold">{title}</span>
    {hint ? <span className="text-xs text-gray-400 ml-auto">{hint}</span> : null}
  </div>
);

/**
 * Unified collection desk — ONE full-width form (no tabs). The reception picks the collection type
 * (OPD Fee / Laboratory / Health Card, limited to their Collection Access), fills in, and collects.
 * Printing opens a modal (ReceiptModal); marking Done records the collection as received.
 */
export const UnifiedCollectionForm = ({ initialType = null }) => {
  const { isAdmin, userPermissions, department, defaultCategory } = useAuth();
  const { getAllPatients } = usePatient();
  const { getAllVisitCategories } = useVisitCategory();
  const { getAllOpds } = useOpd();
  const { getAllDoctors } = useDoctor();
  const { getAllLabTests } = useLabTest();
  const { collectFee, markReceived, isLoading } = useFeeCollection();
  const { getFeeReport } = useFeeReport();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const allowedTypes = useMemo(
    () => TYPES.filter((t) => isAdmin || userPermissions?.[t.perm]?.create),
    [isAdmin, userPermissions]
  );

  const [type, setType] = useState(null);
  const [patients, setPatients] = useState([]);
  const [categories, setCategories] = useState([]);
  const [opds, setOpds] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [tests, setTests] = useState([]);

  const [patientId, setPatientId] = useState("walk-in");
  const [opdId, setOpdId] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  // OPD
  const [categoryId, setCategoryId] = useState(null);
  const [doctorId, setDoctorId] = useState(null);
  const [discount, setDiscount] = useState(0);
  // Lab
  const [selectedTestIds, setSelectedTestIds] = useState([]);
  // Health card
  const [cardNumber, setCardNumber] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [amount, setAmount] = useState(0);

  const [patientSearch, setPatientSearch] = useState("");
  const debouncedSearch = useDebounce(patientSearch, 400);
  const [showRegister, setShowRegister] = useState(false);
  const [showDoctorPicker, setShowDoctorPicker] = useState(false);
  const [doctorLoad, setDoctorLoad] = useState({});
  const [saved, setSaved] = useState(null);
  const [doneBusy, setDoneBusy] = useState(false);

  useEffect(() => {
    if (type || !allowedTypes.length) return;
    const preferred = allowedTypes.find((t) => t.key === initialType);
    setType(preferred ? preferred.key : allowedTypes[0].key);
  }, [allowedTypes, type, initialType]);

  useEffect(() => {
    (async () => {
      const [c, o, d, t] = await Promise.all([
        getAllVisitCategories(0, 200, "name", 1, ""),
        getAllOpds(0, 200, "name", 1, ""),
        getAllDoctors(0, 200, "name", 1, ""),
        getAllLabTests(0, 500, "name", 1, ""),
      ]);
      setCategories((c?.visitCategories || []).filter((x) => x.status !== "inactive"));
      setOpds((o?.opds || []).filter((x) => x.status !== "inactive"));
      setDoctors((d?.doctors || []).filter((x) => x.status !== "inactive"));
      setTests((t?.labTests || []).filter((x) => x.status !== "inactive"));

      // Today's per-doctor patient load (for the doctor picker overview).
      const iso = toISODate(new Date());
      const rep = await getFeeReport(iso, iso);
      const map = {};
      (rep?.byDoctor || []).forEach((x) => { map[x.key] = x.count; });
      setDoctorLoad(map);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    (async () => {
      const r = await getAllPatients(0, 50, "patient_id", -1, debouncedSearch || "");
      setPatients(r?.patients || []);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  // Receptionist defaults: their OPD, and their default fee category (for OPD type).
  useEffect(() => {
    if (department?.id && !opdId && opds.some((o) => o._id === department.id)) setOpdId(department.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department, opds]);
  useEffect(() => {
    if (type === "opd" && defaultCategory?.id && !categoryId && categories.some((c) => c._id === defaultCategory.id)) {
      setCategoryId(defaultCategory.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, defaultCategory, categories]);

  // Category lists specific to the OPD type (exclude lab / health-card categories).
  const opdCategories = categories.filter((c) => c.code !== "laboratory" && c.code !== "health_card");
  const labCategory = categories.find((c) => c.code === "laboratory") || { _id: null, name: "Laboratory", code: "laboratory", billingType: "lab" };
  const hcCategory = categories.find((c) => c.code === "health_card") || { _id: null, name: "Health Card", code: "health_card", billingType: "program" };

  const selectedCat = opdCategories.find((c) => c._id === categoryId);
  const selectedTests = useMemo(() => tests.filter((t) => selectedTestIds.includes(t._id)), [tests, selectedTestIds]);
  const selectedPatient = patients.find((p) => p._id === patientId);
  const selectedDoctor = doctors.find((d) => d._id === doctorId);

  // Fee maths per type
  const base = type === "opd" ? (selectedCat?.fee || 0)
    : type === "lab" ? selectedTests.reduce((s, t) => s + (Number(t.price) || 0), 0)
      : Number(amount) || 0;
  const total = type === "health" ? base : Math.max(0, base - (Number(discount) || 0));

  const canSave =
    !isLoading &&
    (type === "opd" ? !!categoryId : type === "lab" ? selectedTests.length > 0 : cardNumber.trim().length > 0);

  const patientOptions = [
    { label: "Walk-in (no patient record)", value: "walk-in" },
    ...patients.map((p) => ({ label: `${p.name}${p.patient_id ? ` — ${p.patient_id}` : ""}${p.phone ? ` — ${p.phone}` : ""}`, value: p._id })),
  ];

  const buildPayload = () => {
    const opd = opds.find((o) => o._id === opdId);
    const opdObj = opd ? { id: opd._id, name: opd.name } : null;
    if (type === "opd") {
      const doc = doctors.find((d) => d._id === doctorId);
      return {
        patient_id: patientId || "walk-in",
        category: selectedCat ? { id: selectedCat._id, name: selectedCat.name, code: selectedCat.code, billingType: selectedCat.billingType } : null,
        opd: opdObj,
        doctor: doc ? { id: doc._id, name: doc.name, specialization: doc.specialization } : null,
        fee: { base, tests: [], discount: Number(discount) || 0, total },
        paymentMethod, paymentStatus: "paid",
      };
    }
    if (type === "lab") {
      return {
        patient_id: patientId || "walk-in",
        category: { id: labCategory._id, name: labCategory.name, code: "laboratory", billingType: "lab" },
        opd: opdObj, doctor: null,
        fee: { base: 0, tests: selectedTests.map((t) => ({ name: t.name, price: Number(t.price) || 0 })), discount: Number(discount) || 0, total },
        paymentMethod, paymentStatus: "paid",
      };
    }
    return {
      patient_id: patientId || "walk-in",
      category: { id: hcCategory._id, name: hcCategory.name, code: "health_card", billingType: "program" },
      opd: opdObj, doctor: null,
      fee: { base, tests: [], discount: 0, total: base },
      paymentMethod: "health_card", paymentStatus: "health_card",
      healthCard: { number: cardNumber.trim(), beneficiary: beneficiary.trim() },
    };
  };

  const handleSave = async () => {
    if (!canSave) return;
    try {
      const res = await collectFee(buildPayload());
      showGlobalToast({ severity: "success", summary: "Collected", detail: res?.message || "Saved", life: 2500 });
      setSaved(res?.transaction || null);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to collect", life: 3500 });
    }
  };

  const resetForm = () => {
    setPatientId("walk-in"); setCategoryId(defaultCategory?.id || null); setDoctorId(null);
    setDiscount(0); setSelectedTestIds([]); setCardNumber(""); setBeneficiary(""); setAmount(0);
    setPaymentMethod("cash");
  };

  const closeAndReset = () => { setSaved(null); resetForm(); };

  const handleDone = async () => {
    if (!saved?._id) { closeAndReset(); return; }
    setDoneBusy(true);
    try {
      await markReceived(saved._id);
      showGlobalToast({ severity: "success", summary: "Recorded", detail: "Collection marked as received.", life: 2500 });
    } finally {
      setDoneBusy(false);
      closeAndReset();
    }
  };

  const onPatientRegistered = (created) => {
    setShowRegister(false);
    const p = created?.patient;
    if (p?._id) { setPatients((prev) => [p, ...prev]); setPatientId(p._id); if (type === "health" && !beneficiary) setBeneficiary(p.name || ""); }
  };

  const activeType = TYPES.find((t) => t.key === type);
  const resultTitle = type === "opd" ? "OPD Fee Recorded" : type === "lab" ? "Lab Fee Recorded" : "Health Card Visit Recorded";

  return (
    <div className="w-full">
      <div className="mb-4">
        <div className="flex items-center gap-2">
          <i className="pi pi-money-bill" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
          <span className="text-2xl font-bold">Fee Collection</span>
        </div>
        <div className="text-sm text-gray-500 mt-1">Pick the collection type, fill in the details, then collect &amp; print.</div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* ===== LEFT — form ===== */}
        <div className="lg:col-span-2 space-y-4">
          {/* Type selector */}
          {allowedTypes.length > 1 && (
            <div className="card p-4">
              <Step n={1} title="Collection Type" />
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
            <Step n={allowedTypes.length > 1 ? 2 : 1} title="Patient" hint={selectedPatient ? selectedPatient.name : "Walk-in"} />
            <div className="flex gap-2">
              <Dropdown value={patientId} options={patientOptions} onChange={(e) => setPatientId(e.value)} filter onFilter={(e) => setPatientSearch(e.filter)} placeholder="Search patient by name / phone / ref" className="flex-1" />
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

          {/* Type-specific step */}
          <div className="card p-4">
            <Step n={allowedTypes.length > 1 ? 3 : 2} title={activeType?.label || "Details"} />
            {type === "opd" && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {opdCategories.map((c) => {
                  const active = categoryId === c._id;
                  return (
                    <button key={c._id} type="button" onClick={() => setCategoryId(c._id)}
                      className="relative rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5"
                      style={{ borderColor: active ? "#2563eb" : "#e2e8f0", background: active ? "#eff6ff" : "#fff", boxShadow: active ? "0 6px 16px rgba(37,99,235,0.20)" : "none" }}>
                      {active ? <i className="pi pi-check-circle absolute top-2 right-2" style={{ color: "#2563eb" }} /> : null}
                      <span className="flex items-center justify-center h-9 w-9 rounded-lg mb-2" style={{ background: active ? "#2563eb" : "#eff6ff", color: active ? "#fff" : "#2563eb" }}><i className={CAT_ICON[c.code] || "pi pi-tag"} /></span>
                      <div className="font-semibold text-sm leading-tight" style={{ color: active ? "#1e40af" : "#334155" }}>{c.name}</div>
                      <div className="text-lg font-bold" style={{ color: active ? "#2563eb" : "#0f172a" }}>{pkr(c.fee)}</div>
                    </button>
                  );
                })}
              </div>
            )}
            {type === "lab" && (
              <div className="space-y-3">
                <MultiSelect value={selectedTestIds} options={tests.map((t) => ({ label: `${t.name} — ${pkr(t.price)}`, value: t._id }))} onChange={(e) => setSelectedTestIds(e.value)} filter display="chip" placeholder="Select one or more tests" className="w-full" emptyMessage="No tests — add them under Configuration → Lab Tests" />
                {selectedTests.length > 0 && (
                  <table className="w-full text-sm">
                    <tbody>
                      {selectedTests.map((t) => (
                        <tr key={t._id} className="border-b"><td className="py-1">{t.name}</td><td className="py-1 text-end">{pkr(t.price)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
            {type === "health" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Health Card Number *</label>
                  <InputText value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} placeholder="Card / beneficiary number" />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Beneficiary Name</label>
                  <InputText value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} placeholder="Defaults to patient name" />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Amount covered (optional)</label>
                  <InputNumber value={amount} onValueChange={(e) => setAmount(e.value ?? 0)} min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
                </div>
              </div>
            )}
          </div>

          {/* Details */}
          <div className="card p-4">
            <Step n={allowedTypes.length > 1 ? 4 : 3} title="Details" hint="optional" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <label className="text-sm text-gray-500">OPD</label>
                <Dropdown value={opdId} options={opds.map((o) => ({ label: o.name, value: o._id }))} onChange={(e) => setOpdId(e.value)} placeholder="Select OPD" showClear />
              </div>
              {type === "opd" && (
                <div className="flex flex-col gap-1">
                  <label className="text-sm text-gray-500">Doctor</label>
                  <button type="button" onClick={() => setShowDoctorPicker(true)}
                    className="w-full text-left rounded-lg px-3 py-2 flex items-center justify-between transition-colors hover:bg-blue-50"
                    style={{ border: "1px solid #d1d5db", minHeight: "2.6rem" }}>
                    {selectedDoctor ? (
                      <span className="min-w-0">
                        <span className="block text-sm font-medium truncate">{selectedDoctor.name}</span>
                        <span className="block text-[11px] text-gray-400 truncate">{selectedDoctor.specialization || "General"} · queue #{(doctorLoad[selectedDoctor._id] || 0) + 1}</span>
                      </span>
                    ) : (
                      <span className="text-gray-400 text-sm">Choose a doctor…</span>
                    )}
                    <i className="pi pi-users text-gray-400 ml-2" />
                  </button>
                </div>
              )}
              {type !== "health" && (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="text-sm text-gray-500">Discount (PKR)</label>
                    <InputNumber value={discount} onValueChange={(e) => setDiscount(e.value ?? 0)} min={0} max={base} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-sm text-gray-500">Payment Method</label>
                    <SelectButton value={paymentMethod} options={PAYMENT_OPTIONS} onChange={(e) => e.value && setPaymentMethod(e.value)} allowEmpty={false} />
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* ===== RIGHT — sticky checkout summary ===== */}
        <div className="lg:col-span-1">
          <div className="card overflow-hidden lg:sticky lg:top-24">
            <div className="px-5 py-3 font-semibold flex items-center gap-2 text-white" style={{ background: "linear-gradient(135deg, #2563eb, #1e40af)" }}>
              <i className="pi pi-receipt" /> Summary
            </div>
            <div className="p-5 space-y-3">
              <div className="text-sm space-y-2">
                <div className="flex justify-between gap-2"><span className="text-gray-500">Type</span><span className="font-medium">{activeType?.label}</span></div>
                <div className="flex justify-between gap-2"><span className="text-gray-500">Patient</span><span className="font-medium text-right truncate">{selectedPatient?.name || "Walk-in"}</span></div>
                {type === "opd" && <div className="flex justify-between gap-2"><span className="text-gray-500">Category</span><span className="font-medium text-right truncate">{selectedCat?.name || "—"}</span></div>}
                {type === "lab" && <div className="flex justify-between"><span className="text-gray-500">Tests</span><span className="font-medium">{selectedTests.length}</span></div>}
                {type === "health" && <div className="flex justify-between gap-2"><span className="text-gray-500">Card</span><span className="font-medium text-right truncate">{cardNumber || "—"}</span></div>}
                <div className="flex justify-between"><span className="text-gray-500">Fee</span><span className="font-medium">{pkr(base)}</span></div>
                {type !== "health" && discount ? <div className="flex justify-between text-amber-600"><span>Discount</span><span>- {pkr(discount)}</span></div> : null}
                <div className="flex justify-between"><span className="text-gray-500">Payment</span><span className="font-medium capitalize">{type === "health" ? "Health Card" : (paymentMethod || "cash").replace("_", " ")}</span></div>
              </div>
              <div className="rounded-xl px-4 py-3" style={{ background: "#f0fdf4", border: "1px solid #bbf7d0" }}>
                <div className="text-xs text-gray-500 uppercase tracking-wider">{type === "health" ? "Covered" : "Total Payable"}</div>
                <div className="text-3xl font-extrabold" style={{ color: "#166534" }}>{pkr(total)}</div>
              </div>
              <Button label="Collect & Print" icon="pi pi-check" className="w-full" onClick={handleSave} loading={isLoading} disabled={!canSave} size="large" />
              {!canSave && !isLoading ? (
                <div className="text-xs text-gray-400 text-center flex items-center justify-center gap-1"><i className="pi pi-info-circle" />
                  {type === "opd" ? "Select a category." : type === "lab" ? "Select at least one test." : "Enter the health card number."}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {/* Print module (modal) */}
      <ReceiptModal
        visible={!!saved}
        transaction={saved}
        title={resultTitle}
        onClose={closeAndReset}
        onNew={closeAndReset}
        onDone={handleDone}
        doneBusy={doneBusy}
      />

      {/* Doctor picker (overview) */}
      <DoctorPickerModal
        visible={showDoctorPicker}
        onHide={() => setShowDoctorPicker(false)}
        doctors={doctors}
        loadMap={doctorLoad}
        selectedId={doctorId}
        onSelect={(d) => setDoctorId(d?._id || null)}
      />

      {/* Register patient */}
      <Dialog visible={showRegister} style={{ width: "48rem" }} breakpoints={{ "960px": "90vw" }} header="Register New Patient" modal onHide={() => setShowRegister(false)} draggable={false}>
        <PatientForm mode="create" onSuccess={onPatientRegistered} onCancel={() => setShowRegister(false)} />
      </Dialog>
    </div>
  );
};
