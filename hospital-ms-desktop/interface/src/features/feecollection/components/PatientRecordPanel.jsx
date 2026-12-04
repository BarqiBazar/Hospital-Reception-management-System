import { useState, useEffect, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { claimApi } from "@/features/healthcard/api/claimApi";
import { referredByLine, referredByTitle } from "@/features/lm/utils/referredBy";
import { outstandingOf, receivedOf } from "@/utils/balance";

/**
 * PatientRecordPanel — "who is this patient, and what have they been here for".
 *
 * TWO SIZES, ONE COMPONENT:
 *  • compact (`bare`)  — the strip beside the registration form. Identity, three numbers, a short list.
 *  • `expanded`        — the full record dialog: the same identity, plus what their visits ADD UP TO
 *                        (spend by desk, how often they come, what they are owed) and a paginated
 *                        table instead of a scrolling stub.
 *
 * The expanded view exists because a list of "General OPD · Rs 20" repeated six times answers nothing.
 * The questions a receptionist or MS actually has are "is this a regular?", "what do they come for?",
 * and "does the hospital owe them anything?" — so those are computed rather than left to be counted
 * off the screen.
 *
 * History is fetched once per selection by the parent (indexed byPatient endpoint), so nothing here
 * runs per keystroke. The claims lookup is made only when the expanded view is actually opened.
 */
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const initials = (n) => (n || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(a) - new Date(b)) / 86400000));

const Stat = ({ label, value, ink = "#111827", hint }) => (
  <div className="py-2 px-2 text-center min-w-0">
    <div className="text-sm font-bold truncate" style={{ color: ink }}>{value}</div>
    <div className="text-[10px] text-gray-400 uppercase tracking-wide truncate">{label}</div>
    {/* Reserved even when empty, so the row of stats stays level. */}
    <div className="text-[10px] text-gray-400 truncate">{hint || " "}</div>
  </div>
);

export const PatientRecordPanel = ({ patient, history, loading, bare = false, expanded = false, onCollect }) => {
  const [showVisits, setShowVisits] = useState(true);
  const [claims, setClaims] = useState(null);

  const visits = useMemo(
    () => (Array.isArray(history) ? history : []).filter((v) => v && v.status !== "delete" && v.status !== "void"),
    [history]);

  /**
   * What the visits ADD UP TO. All of it from the history already in hand — no extra request.
   */
  const stats = useMemo(() => {
    const byDesk = {};
    let paid = 0, free = 0, scheme = 0, owing = 0;
    for (const v of visits) {
      const desk = v.category?.name || v.opd?.name || "Visit";
      const amount = Number(v.grandTotal ?? v.fee?.total) || 0;
      const collected = receivedOf(v);
      owing += outstandingOf(v);
      const programme = Number(v.fee?.programme) || 0;
      byDesk[desk] = byDesk[desk] || { desk, visits: 0, paid: 0 };
      byDesk[desk].visits += 1;
      byDesk[desk].paid += collected;
      paid += collected;
      scheme += programme;
      if (amount <= 0) free += 1;
    }
    const last = visits[0]?.createdAt;                       // history arrives newest-first
    const first = visits[visits.length - 1]?.createdAt;
    const ranked = Object.values(byDesk).sort((a, b) => b.visits - a.visits);
    return {
      total: visits.length, paid, free, scheme, owing, last, first,
      sinceLast: last ? daysBetween(new Date(), last) : null,
      // "Comes about every N days" is the honest form — an average over the span they have been coming.
      everyDays: visits.length > 1 && first ? Math.round(daysBetween(last, first) / (visits.length - 1)) : null,
      byDesk: ranked,
      topDesk: ranked[0]?.desk || "",
    };
  }, [visits]);

  // What the hospital owes this patient — the one thing on this screen they might be here to ask about.
  useEffect(() => {
    if (!expanded || !patient?.patient_id) { setClaims(null); return; }
    let dead = false;
    (async () => {
      try { const r = await claimApi.forPatient(patient.patient_id); if (!dead) setClaims(r); }
      catch { if (!dead) setClaims(null); }
    })();
    return () => { dead = true; };
  }, [expanded, patient?.patient_id]);

  if (!patient) return null;

  const meta = [
    patient.fatherHusbandName ? `S/O ${patient.fatherHusbandName}` : "",
    patient.patientType || "",
    patient.phone || "",
    patient.cnic ? `CNIC ${patient.cnic}` : "",
    patient.location?.district || "",
  ].filter(Boolean);

  const cardStatus = patient.cardStatus === "active" ? { label: "Card active", severity: "success" }
    : patient.cardStatus === "inactive" ? { label: "Card not active", severity: "warning" }
      : null;

  const identity = (
    <>
      <div className="p-3 flex items-center gap-3" style={{ background: "linear-gradient(135deg,#eff6ff,#ffffff)" }}>
        <span className="flex items-center justify-center h-11 w-11 rounded-full text-white font-bold shrink-0"
          style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(patient.name)}</span>
        <div className="min-w-0">
          <div className="font-bold leading-tight truncate">{patient.name}</div>
          <div className="text-xs text-gray-500 truncate">
            {[patient.patient_id, patient.gender, patient.age != null ? `${patient.age} yrs` : ""].filter(Boolean).join(" · ")}
          </div>
        </div>
        <span className="ml-auto flex items-center gap-1.5 shrink-0">
          {cardStatus ? <Tag value={cardStatus.label} severity={cardStatus.severity} rounded className="text-[10px]" /> : null}
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full" style={{ background: "#dbeafe", color: "#1e40af" }}>Returning</span>
        </span>
      </div>
      {meta.length ? (
        <div className="px-3 pb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
          {meta.map((m, i) => <span key={i}>{m}</span>)}
          {patient.cardNumber ? <span className="font-mono">{patient.cardNumber}</span> : null}
        </div>
      ) : null}
    </>
  );

  // ---------------------------------------------------------------- compact (side panel)
  if (!expanded) {
    return (
      <div className={`overflow-hidden ${bare ? "" : "rounded-xl border bg-white"}`} style={bare ? {} : { borderColor: "#dbeafe" }}>
        {identity}
        <div className="grid grid-cols-3 border-t" style={{ borderColor: "#eef2f7" }}>
          <Stat label="Visits" value={loading ? "…" : stats.total} />
          <Stat label="Last visit" value={loading ? "…" : fmtDate(stats.last)} hint={stats.sinceLast != null ? `${stats.sinceLast}d ago` : ""} />
          <Stat label="Paid" value={loading ? "…" : pkr(stats.paid)} />
        </div>
        <div className="border-t" style={{ borderColor: "#eef2f7" }}>
          <button type="button" onClick={() => setShowVisits((v) => !v)}
            className="w-full px-3 py-1.5 text-[11px] font-semibold text-gray-500 uppercase tracking-wide flex items-center gap-1.5 hover:bg-gray-50">
            <i className="pi pi-history" /> Past visits {visits.length ? `(${visits.length})` : ""}
            <i className={`pi ${showVisits ? "pi-chevron-up" : "pi-chevron-down"} ml-auto text-[10px]`} />
          </button>
          {showVisits && (
            <div className="overflow-y-auto" style={{ maxHeight: "20rem" }}>
              {loading ? <div className="p-3 text-xs text-gray-400">Loading history…</div>
                : visits.length === 0 ? <div className="p-3 text-xs text-gray-400">No earlier visits on record.</div>
                  : visits.slice(0, 60).map((v) => {
                    const amt = Number(v.grandTotal ?? v.fee?.total) || 0;
                    const who = v.doctor?.name ? `Dr. ${v.doctor.name}` : (v.emergencyLevel ? `Triage ${v.emergencyLevel}` : "");
                    const referral = referredByLine(v.referredBy);
                    return (
                      <div key={v._id} className="px-3 py-2 flex items-center gap-2 border-t" style={{ borderColor: "#f1f5f9" }}>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium truncate">
                            {v.category?.name || v.opd?.name || "Visit"}
                            {who ? <span className="text-gray-400 font-normal"> · {who}</span> : null}
                          </div>
                          {referral ? <div className="text-[11px] text-gray-500 truncate" title={referredByTitle(v.referredBy)}>{referral}</div> : null}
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
  }

  // ---------------------------------------------------------------- expanded (record dialog)
  const refundDue = Number(claims?.refundDue) || 0;
  const openClaims = (claims?.claims || []).filter((c) => ["pending", "submitted", "refund_due"].includes(c.status));

  return (
    <div className="space-y-3">
      <div className="rounded-xl border overflow-hidden" style={{ borderColor: "#dbeafe" }}>{identity}</div>

      {/* THE MONEY THE PATIENT MIGHT BE HERE TO ASK ABOUT — first, because it is time-critical. */}
      {stats.owing > 0 && (
        <div className="rounded-lg p-3 flex items-center gap-3" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
          <i className="pi pi-wallet text-lg" style={{ color: "#b45309" }} />
          <div className="font-semibold text-sm" style={{ color: "#b45309" }}>This patient has {pkr(stats.owing)} outstanding</div>
        </div>
      )}
      {refundDue > 0 && (
        <div className="rounded-lg p-3 flex items-center gap-3" style={{ background: "#fef2f2", border: "1px solid #fecaca" }}>
          <i className="pi pi-replay text-lg" style={{ color: "#b91c1c" }} />
          <div className="min-w-0">
            <div className="font-semibold text-sm" style={{ color: "#b91c1c" }}>This patient is owed {pkr(refundDue)}</div>
            <div className="text-xs text-gray-600">
              Paid against a card that was not active. The accountant pays it on the Health Card Claims screen.
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 rounded-xl border" style={{ borderColor: "#eef2f7" }}>
        <Stat label="Visits" value={loading ? "…" : stats.total} ink="#2563eb"
          hint={stats.everyDays ? `~every ${stats.everyDays}d` : ""} />
        <Stat label="Last visit" value={loading ? "…" : fmtDate(stats.last)}
          hint={stats.sinceLast != null ? `${stats.sinceLast} days ago` : ""} />
        <Stat label="Total paid" value={loading ? "…" : pkr(stats.paid)} />
        <Stat label="Free visits" value={loading ? "…" : stats.free} ink="#15803d"
          hint={stats.total ? `${Math.round((stats.free / stats.total) * 100)}% of visits` : ""} />
        <Stat label="Billed to scheme" value={loading ? "…" : pkr(stats.scheme)} ink="#0369a1"
          hint={openClaims.length ? `${openClaims.length} open claim(s)` : ""} />
      </div>

      {/* WHAT THEY COME FOR — the ranking a repeated list of identical rows cannot show. */}
      {stats.byDesk.length > 0 && (
        <div>
          <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-1">What they come for</div>
          <div className="flex flex-wrap gap-2">
            {stats.byDesk.map((d) => (
              <span key={d.desk} className="rounded-lg px-2.5 py-1.5 text-xs" style={{ background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                <b>{d.desk}</b>
                <span className="text-gray-500"> · {d.visits} visit{d.visits === 1 ? "" : "s"}</span>
                {d.paid > 0 ? <span className="text-gray-500"> · {pkr(d.paid)}</span> : null}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* The visits themselves — paginated, because a regular patient's history is not a short list. */}
      <div>
        <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
          Past visits {visits.length ? `(${visits.length})` : ""}
        </div>
        <DataTable value={visits} loading={loading} dataKey="_id" size="small" showGridlines stripedRows
          paginator={visits.length > 8} rows={8} rowsPerPageOptions={[8, 15, 30]}
          paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink RowsPerPageDropdown CurrentPageReport"
          currentPageReportTemplate="{first}-{last} of {totalRecords}"
          emptyMessage="No earlier visits on record." removableSort>
          <Column header="Date" style={{ width: "9rem" }} sortable field="createdAt"
            body={(v) => <span className="text-xs">{fmtDate(v.createdAt)}</span>} />
          <Column header="Desk / Service" sortable field="category.name"
            body={(v) => (
              <div className="min-w-0">
                <div className="text-xs font-medium truncate">{v.category?.name || v.opd?.name || "Visit"}</div>
                <div className="text-[11px] text-gray-400 truncate">
                  {[v.doctor?.name ? `Dr. ${v.doctor.name}` : "", v.emergencyLevel ? `Triage ${v.emergencyLevel}` : "",
                    (v.fee?.tests || []).map((t) => t.name).join(", ")].filter(Boolean).join(" · ") || "—"}
                </div>
                {v.referredBy ? <div className="text-[11px] text-gray-500 truncate" title={referredByTitle(v.referredBy)}>{referredByLine(v.referredBy)}</div> : null}
              </div>
            )} />
          <Column header="Receipt" style={{ width: "10rem" }}
            body={(v) => <span className="font-mono text-[11px] text-gray-500">{v.receiptNumber || "—"}</span>} />
          <Column header="Settled by" style={{ width: "9rem" }}
            body={(v) => {
              const programme = Number(v.fee?.programme) || 0;
              const amt = Number(v.grandTotal ?? v.fee?.total) || 0;
              if (programme > 0) return <span className="text-xs" style={{ color: "#0369a1" }}>Card programme</span>;
              if (amt <= 0) return <span className="text-xs" style={{ color: "#15803d" }}>Free</span>;
              return <span className="text-xs text-gray-500 capitalize">{(v.paymentMethod || "cash").replace("_", " ")}</span>;
            }} />
          <Column header="Amount" style={{ width: "7rem", textAlign: "right" }} sortable field="grandTotal"
            body={(v) => {
              const amt = Number(v.grandTotal ?? v.fee?.total) || 0;
              return <b className="text-xs" style={{ color: amt > 0 ? "#111827" : "#16a34a" }}>{amt > 0 ? pkr(amt) : "Free"}</b>;
            }} />
          <Column header="Due" style={{ width: "9rem" }}
            body={(v) => {
              const due = outstandingOf(v);
              if (!due) return <span className="text-gray-300">—</span>;
              return (
                <div className="flex flex-col items-start gap-1">
                  <b className="text-xs" style={{ color: "#b45309" }}>{pkr(due)}</b>
                  {onCollect ? <Button label="Collect" icon="pi pi-wallet" size="small" severity="warning" className="py-1 px-2 text-xs" onClick={() => onCollect(v)} /> : null}
                </div>
              );
            }} />
        </DataTable>
      </div>
    </div>
  );
};

export default PatientRecordPanel;
