import { useState, useEffect, useRef, useContext } from "react";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { SelectButton } from "primereact/selectbutton";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { useSettings } from "@/hooks/useSettings";
import { printElement } from "@/utils/printReceipt";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const LEVELS = ["P1", "P2", "P3", "P4", "P5"];
const LEVEL_OPTS = LEVELS.map((l) => ({ label: l, value: l }));
const OUTCOME_OPTS = [
  { label: "Sent home", value: "sent_home" },
  { label: "Admitted", value: "admitted" },
  { label: "Referred", value: "referred" },
  { label: "Expired", value: "expired" },
];
const OUTCOME_SEVERITY = { sent_home: "success", admitted: "info", referred: "warning", expired: "danger" };
const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/** DAILY PROGRESS REPORT — Free Emergency Medical Services (P1–P5 × outcomes), printable to the govt form. */
const startOfMonth = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); };

export const EmergencyDailyReport = () => {
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [mode, setMode] = useState("day"); // "day" | "range"
  const [date, setDate] = useState(new Date());
  const [rangeFrom, setRangeFrom] = useState(startOfMonth());
  const [rangeTo, setRangeTo] = useState(new Date());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const sheetRef = useRef(null);

  const load = async () => {
    setLoading(true);
    try {
      const r = mode === "range"
        ? await feeCollectionApi.getByRange(toISODate(rangeFrom), toISODate(rangeTo))
        : await feeCollectionApi.getByDate(toISODate(date));
      setRows((r?.transactions || []).filter((t) => t.category?.code === "emergency"));
    } catch { setRows([]); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [mode, date, rangeFrom, rangeTo]);

  // Per-level rows for the govt form. A synthetic "No level" bucket keeps unclassified patients visible
  // on-screen so the totals reconcile with the real patient count.
  const rollup = (list) => {
    const c = (o) => list.filter((r) => r.outcome === o).length;
    return { count: list.length, sent_home: c("sent_home"), admitted: c("admitted"), referred: c("referred"), expired: c("expired") };
  };
  const agg = LEVELS.map((lvl) => ({ level: lvl, ...rollup(rows.filter((r) => (r.emergencyLevel || "") === lvl)) }));
  const noLevel = { level: "—", ...rollup(rows.filter((r) => !r.emergencyLevel)) };
  // Totals over ALL emergency patients (not just leveled ones).
  const totals = rollup(rows);
  const recorded = rows.filter((r) => r.outcome).length;
  const unleveled = noLevel.count;

  // Optimistic: reflect the change immediately, persist in the background, revert + report on failure.
  const changeOutcome = async (id, outcome) => {
    const prev = rows;
    setRows((rs) => rs.map((r) => (r._id === id ? { ...r, outcome: outcome || null } : r)));
    setSavingId(id);
    try {
      await feeCollectionApi.setOutcome(id, outcome || "");
    } catch (e) {
      setRows(prev);
      showGlobalToast({ severity: "error", summary: "Could not save outcome", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally {
      setSavingId(null);
    }
  };

  const changeLevel = async (id, level) => {
    const prev = rows;
    setRows((rs) => rs.map((r) => (r._id === id ? { ...r, emergencyLevel: level || null } : r)));
    setSavingId(id);
    try {
      await feeCollectionApi.setLevel(id, level || "");
    } catch (e) {
      setRows(prev);
      showGlobalToast({ severity: "error", summary: "Could not save level", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally {
      setSavingId(null);
    }
  };
  const print = () => printElement(sheetRef.current, "Daily Progress Report — Emergency");

  const fmtLong = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "long", year: "numeric" });
  const dateStr = mode === "range" ? `${fmtLong(rangeFrom)} – ${fmtLong(rangeTo)}` : fmtLong(date);

  // ---- Printable official sheet (inline-styled, kept off-screen just for printing)
  const th = { border: "1px solid #000", padding: "5px 6px", fontSize: 11, fontWeight: 700, background: "#f2f2f2" };
  const td = { border: "1px solid #000", padding: "5px 6px", fontSize: 12, textAlign: "center", fontVariantNumeric: "tabular-nums" };

  const KpiTile = ({ label, value, tone }) => (
    <div className="rounded-lg p-2 text-center" style={{ background: tone.bg }}>
      <div className="text-lg font-bold leading-none" style={{ color: tone.fg }}>{value}</div>
      <div className="text-[11px] font-medium mt-1" style={{ color: tone.fg }}>{label}</div>
    </div>
  );

  return (
    <div className="w-full flex flex-col gap-3 xl:h-[calc(100vh-8rem)]">
      {/* Action bar */}
      <div className="card p-3 flex flex-wrap items-center gap-3 shrink-0">
        <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: "#b4413c", color: "#fff" }}>
          <i className="pi pi-bolt" />
        </span>
        <div>
          <div className="font-bold leading-tight">Emergency Report</div>
          <div className="text-xs text-gray-500">Free Emergency Medical Services · P1–P5 outcomes</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <SelectButton
            value={mode}
            onChange={(e) => e.value && setMode(e.value)}
            options={[{ label: "Day", value: "day" }, { label: "Range", value: "range" }]}
            allowEmpty={false}
          />
          {mode === "day" ? (
            <Calendar value={date} onChange={(e) => e.value && setDate(e.value)} dateFormat="dd/mm/yy" showIcon maxDate={new Date()} readOnlyInput className="w-40" />
          ) : (
            <div className="flex items-center gap-1">
              <Calendar value={rangeFrom} onChange={(e) => e.value && setRangeFrom(e.value)} dateFormat="dd/mm/yy" showIcon maxDate={rangeTo} readOnlyInput className="w-36" placeholder="From" />
              <span className="text-gray-400">–</span>
              <Calendar value={rangeTo} onChange={(e) => e.value && setRangeTo(e.value)} dateFormat="dd/mm/yy" showIcon minDate={rangeFrom} maxDate={new Date()} readOnlyInput className="w-36" placeholder="To" />
            </div>
          )}
          <Button icon="pi pi-refresh" outlined onClick={load} tooltip="Refresh" tooltipOptions={{ position: "bottom" }} />
          <Button label="Print" icon="pi pi-print" onClick={print} />
        </div>
      </div>

      {/* Two-column workspace — only the patient list scrolls */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
        {/* LEFT — record outcomes (scrolls) */}
        <div className="xl:col-span-2 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 mb-2">
            <div>
              <h3 className="font-semibold">Record outcomes</h3>
              <p className="text-xs text-gray-500">Set what happened to each emergency patient. {unleveled > 0 && <span className="text-amber-600">{unleveled} without a P-level.</span>}</p>
            </div>
            <span className="text-xs text-gray-400">{recorded}/{rows.length} recorded</span>
          </div>
          <div className="flex-1 min-h-0 space-y-2 overflow-visible xl:overflow-y-auto xl:pr-1">
            {rows.length === 0 ? (
              <div className="card p-8 text-center text-gray-400">{loading ? "Loading…" : "No emergency patients on this date."}</div>
            ) : (
              rows.map((r, i) => (
                <div key={r._id} className="card p-3 flex items-center gap-3">
                  <span className="flex items-center justify-center h-8 w-8 rounded-lg text-sm font-bold shrink-0" style={{ background: "#fdeceb", color: "#b4413c" }}>
                    {r.tokenNumber ?? i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">
                      {r.patient_name || "Walk-in"}
                      {r.patient_ref ? <span className="text-gray-400 font-normal"> · {r.patient_ref}</span> : null}
                    </div>
                    <div className="text-xs text-gray-500 flex items-center gap-2 mt-1">
                      <Dropdown value={r.emergencyLevel || null} options={LEVEL_OPTS} onChange={(e) => changeLevel(r._id, e.value)}
                        placeholder="Level" showClear className="p-inputtext-sm"
                        style={{ minWidth: "6.5rem" }} />
                      <span>{r.createdAt ? new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {savingId === r._id && <i className="pi pi-spin pi-spinner text-gray-400" />}
                    <Dropdown value={r.outcome || null} options={OUTCOME_OPTS} onChange={(e) => changeOutcome(r._id, e.value)}
                      placeholder="Set outcome" showClear className="w-44" />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* RIGHT — summary + breakdown (no scroll) */}
        <div className="min-h-0 xl:overflow-y-auto">
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold">Summary</div>
              <span className="text-xs text-gray-500">{dateStr}</span>
            </div>

            {/* KPI tiles */}
            <div className="grid grid-cols-3 gap-2">
              <KpiTile label="Patients" value={totals.count} tone={{ bg: "#f1f5f9", fg: "#334155" }} />
              <KpiTile label="Admitted" value={totals.admitted} tone={{ bg: "#e0f2fe", fg: "#0369a1" }} />
              <KpiTile label="Sent home" value={totals.sent_home} tone={{ bg: "#dcfce7", fg: "#15803d" }} />
              <KpiTile label="Referred" value={totals.referred} tone={{ bg: "#fef3c7", fg: "#b45309" }} />
              <KpiTile label="Expired" value={totals.expired} tone={{ bg: "#fee2e2", fg: "#b91c1c" }} />
              <KpiTile label="Recorded" value={`${recorded}/${totals.count}`} tone={{ bg: "#ede9fe", fg: "#6d28d9" }} />
            </div>

            {/* P1–P5 breakdown */}
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">P1–P5 Breakdown</div>
              <table className="w-full text-sm" style={{ fontVariantNumeric: "tabular-nums" }}>
                <thead>
                  <tr className="text-gray-500 text-xs" style={{ borderBottom: "1px solid #e5e7eb" }}>
                    <th className="text-left py-1">Lvl</th><th className="py-1">N</th><th className="py-1">Home</th><th className="py-1">Adm</th><th className="py-1">Ref</th><th className="py-1">Exp</th>
                  </tr>
                </thead>
                <tbody>
                  {agg.map((r) => (
                    <tr key={r.level} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td className="text-left py-1 font-semibold">{r.level}</td>
                      <td className="text-center py-1">{r.count || "—"}</td>
                      <td className="text-center py-1">{r.sent_home || "—"}</td>
                      <td className="text-center py-1">{r.admitted || "—"}</td>
                      <td className="text-center py-1">{r.referred || "—"}</td>
                      <td className="text-center py-1">{r.expired || "—"}</td>
                    </tr>
                  ))}
                  {noLevel.count > 0 && (
                    <tr style={{ borderBottom: "1px solid #f1f5f9", background: "#fff7ed" }}>
                      <td className="text-left py-1 font-semibold text-amber-700">No level</td>
                      <td className="text-center py-1">{noLevel.count}</td>
                      <td className="text-center py-1">{noLevel.sent_home || "—"}</td>
                      <td className="text-center py-1">{noLevel.admitted || "—"}</td>
                      <td className="text-center py-1">{noLevel.referred || "—"}</td>
                      <td className="text-center py-1">{noLevel.expired || "—"}</td>
                    </tr>
                  )}
                  <tr className="font-bold" style={{ borderTop: "2px solid #e5e7eb" }}>
                    <td className="text-left py-1">Total</td>
                    <td className="text-center py-1">{totals.count || "—"}</td>
                    <td className="text-center py-1">{totals.sent_home || "—"}</td>
                    <td className="text-center py-1">{totals.admitted || "—"}</td>
                    <td className="text-center py-1">{totals.referred || "—"}</td>
                    <td className="text-center py-1">{totals.expired || "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="rounded-lg p-2 text-xs" style={{ background: "#fdf2f2", color: "#7f1d1d" }}>
              Emergency patients — all services & tests are <b>free</b>.
            </div>

            <Button label="Print official form" icon="pi pi-print" className="w-full" onClick={print} disabled={!rows.length} />
          </div>
        </div>
      </div>

      {/* Hidden printable official sheet (fed to the printer as-is) */}
      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={sheetRef} style={{ fontFamily: "'Segoe UI',Arial,sans-serif", color: "#000", width: "720px" }}>
          <div style={{ textAlign: "center", marginBottom: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 800 }}>DAILY PROGRESS REPORT REGARDING FREE EMERGENCY MEDICAL SERVICES</div>
            <div style={{ fontSize: 11, fontWeight: 600 }}>AIMS, CMHs, DHQ HOSPITALS IN AJK</div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }}>
            <div><b>Name of Hospital:</b> {settings?.clinicName || "DHQ Hospital, Bagh"}</div>
            <div><b>{mode === "range" ? "Period" : "Date"}:</b> {dateStr}</div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={th}>S#</th>
                <th style={{ ...th, textAlign: "left" }}>Level of Emergency</th>
                <th style={th}>Number of Patients</th>
                <th style={th}>Sent home</th>
                <th style={th}>Admitted</th>
                <th style={th}>Referred</th>
                <th style={th}>Expired</th>
              </tr>
            </thead>
            <tbody>
              {agg.map((r, i) => (
                <tr key={r.level}>
                  <td style={td}>{i + 1}</td>
                  <td style={{ ...td, textAlign: "left", fontWeight: 700 }}>{r.level}</td>
                  <td style={td}>{r.count || ""}</td>
                  <td style={td}>{r.sent_home || ""}</td>
                  <td style={td}>{r.admitted || ""}</td>
                  <td style={td}>{r.referred || ""}</td>
                  <td style={td}>{r.expired || ""}</td>
                </tr>
              ))}
              <tr>
                <td style={{ ...td, fontWeight: 800 }} colSpan={2}>Total</td>
                <td style={{ ...td, fontWeight: 800 }}>{totals.count || ""}</td>
                <td style={{ ...td, fontWeight: 800 }}>{totals.sent_home || ""}</td>
                <td style={{ ...td, fontWeight: 800 }}>{totals.admitted || ""}</td>
                <td style={{ ...td, fontWeight: 800 }}>{totals.referred || ""}</td>
                <td style={{ ...td, fontWeight: 800 }}>{totals.expired || ""}</td>
              </tr>
            </tbody>
          </table>
          <div style={{ fontSize: 11, marginTop: 8 }}><b>Remarks:</b> Emergency patients — tests free.</div>
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 26, fontSize: 12 }}>
            <div>Signature: ____________________</div>
            <div>Name: ____________________</div>
            <div>Designation: ____________________</div>
          </div>
        </div>
      </div>
    </div>
  );
};
