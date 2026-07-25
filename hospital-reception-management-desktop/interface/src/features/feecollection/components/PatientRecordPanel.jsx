import { useState } from "react";

/**
 * PatientRecordPanel — a compact "who is this patient + what have they visited for" card, shown in a
 * dialog the moment a returning patient is loaded (by scanning the QR on their ticket or picking them
 * from search). Profile + quick stats + a collapsible list of past visits (shown by default).
 *
 * History is fetched once per selection from the indexed byPatient endpoint (cheap), so this never runs
 * on every keystroke.
 */
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const initials = (n) => (n || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export const PatientRecordPanel = ({ patient, history, loading, bare = false }) => {
  const [showVisits, setShowVisits] = useState(true); // past visits shown by default, but hideable
  if (!patient) return null;
  const visits = (Array.isArray(history) ? history : []).filter((v) => v && v.status !== "delete" && v.status !== "void");
  const totalVisits = visits.length;
  const lastVisit = visits[0]?.createdAt;                                  // history comes newest-first
  const totalPaid = visits.reduce((s, v) => s + (Number(v.paidAmount ?? v.grandTotal) || 0), 0);
  const meta = [
    patient.fatherHusbandName ? `S/O ${patient.fatherHusbandName}` : "",
    patient.patientType || "",
    patient.phone || "",
    patient.cnic ? `CNIC ${patient.cnic}` : "",
    patient.location?.district || "",
  ].filter(Boolean);

  return (
    <div className={`overflow-hidden ${bare ? "" : "rounded-xl border bg-white"}`} style={bare ? {} : { borderColor: "#dbeafe" }}>
      {/* Identity header */}
      <div className="p-3 flex items-center gap-3" style={{ background: "linear-gradient(135deg,#eff6ff,#ffffff)" }}>
        <span className="flex items-center justify-center h-11 w-11 rounded-full text-white font-bold shrink-0"
          style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(patient.name)}</span>
        <div className="min-w-0">
          <div className="font-bold leading-tight truncate">{patient.name}</div>
          <div className="text-xs text-gray-500 truncate">
            {[patient.patient_id, patient.gender, patient.age != null ? `${patient.age} yrs` : ""].filter(Boolean).join(" · ")}
          </div>
        </div>
        <span className="ml-auto text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0" style={{ background: "#dbeafe", color: "#1e40af" }}>Returning</span>
      </div>

      {meta.length ? (
        <div className="px-3 pb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
          {meta.map((m, i) => <span key={i}>{m}</span>)}
        </div>
      ) : null}

      {/* Quick stats */}
      <div className="grid grid-cols-3 border-t text-center" style={{ borderColor: "#eef2f7" }}>
        <div className="py-2"><div className="text-sm font-bold">{loading ? "…" : totalVisits}</div><div className="text-[10px] text-gray-400 uppercase tracking-wide">Visits</div></div>
        <div className="py-2 border-l border-r" style={{ borderColor: "#eef2f7" }}><div className="text-sm font-bold">{loading ? "…" : fmtDate(lastVisit)}</div><div className="text-[10px] text-gray-400 uppercase tracking-wide">Last visit</div></div>
        <div className="py-2"><div className="text-sm font-bold">{loading ? "…" : pkr(totalPaid)}</div><div className="text-[10px] text-gray-400 uppercase tracking-wide">Paid</div></div>
      </div>

      {/* Past visits (collapsible, open by default) */}
      <div className="border-t" style={{ borderColor: "#eef2f7" }}>
        <button type="button" onClick={() => setShowVisits((v) => !v)}
          className="w-full px-3 py-1.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1.5 hover:bg-gray-50">
          <i className="pi pi-history" /> Past visits {visits.length ? `(${visits.length})` : ""}
          <i className={`pi ${showVisits ? "pi-chevron-up" : "pi-chevron-down"} ml-auto text-[10px]`} />
        </button>
        {showVisits && (
          <div className="overflow-y-auto" style={{ maxHeight: "20rem" }}>
            {loading ? (
              <div className="p-3 text-xs text-gray-400">Loading history…</div>
            ) : visits.length === 0 ? (
              <div className="p-3 text-xs text-gray-400">No earlier visits on record.</div>
            ) : visits.slice(0, 60).map((v) => {
              const cat = v.category?.name || v.opd?.name || "Visit";
              const amt = Number(v.grandTotal ?? v.fee?.total) || 0;
              const who = v.doctor?.name ? `Dr. ${v.doctor.name}` : (v.emergencyLevel ? `Triage ${v.emergencyLevel}` : "");
              return (
                <div key={v._id} className="px-3 py-2 flex items-center gap-2 border-t" style={{ borderColor: "#f1f5f9" }}>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">{cat}{who ? <span className="text-gray-400 font-normal"> · {who}</span> : null}</div>
                    <div className="text-[11px] text-gray-400">{fmtDate(v.createdAt)}{v.receiptNumber ? ` · ${v.receiptNumber}` : ""}</div>
                  </div>
                  <div className="text-xs font-semibold shrink-0" style={{ color: amt > 0 ? "#111827" : "#16a34a" }}>{amt > 0 ? pkr(amt) : "Free"}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default PatientRecordPanel;
