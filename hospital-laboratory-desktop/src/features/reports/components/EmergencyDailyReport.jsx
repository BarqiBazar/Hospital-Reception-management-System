import { useState, useEffect, useRef, useContext, useMemo } from "react";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { ProgressLoader } from "@/components/common/ProgressLoader";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { useSettings } from "@/hooks/useSettings";
import { printThermalDoc } from "@/utils/printDocument";
import { emergencyReportEscpos } from "../escposReports";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { ReportShell, FilterField } from "../shared/ReportShell";
import { ReportSheet } from "../shared/ReportSheet";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { foldIdQuery, idSearchText } from "@/utils/patientId";

const LEVELS = ["P1", "P2", "P3", "P4", "P5"];
const LEVEL_OPTS = LEVELS.map((l) => ({ label: l, value: l }));
const OUTCOME_OPTS = [
  { label: "Sent home", value: "sent_home" },
  { label: "Admitted", value: "admitted" },
  { label: "Referred", value: "referred" },
  { label: "Expired", value: "expired" },
];
const STATUS_FILTER = [{ label: "All statuses", value: "all" }, { label: "No status yet", value: "none" }, ...OUTCOME_OPTS];
const LEVEL_FILTER = [{ label: "All levels", value: "all" }, { label: "No level", value: "none" }, ...LEVEL_OPTS];
const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const startOfMonth = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); };

/** DAILY PROGRESS REPORT — Free Emergency Medical Services (P1–P5 × outcomes), printable to the govt form. */
export const EmergencyDailyReport = () => {
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [mode, setMode] = useState("day");
  const [date, setDate] = useState(new Date());
  const [rangeFrom, setRangeFrom] = useState(startOfMonth());
  const [rangeTo, setRangeTo] = useState(new Date());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState(null);
  const [selected, setSelected] = useState([]); // multi-select for bulk outcome/level
  const [bulkBusy, setBulkBusy] = useState(false);
  const [slowLoad, setSlowLoad] = useState(false); // show the progress loader only on genuinely slow loads
  useEffect(() => { if (!loading) { setSlowLoad(false); return; } const id = setTimeout(() => setSlowLoad(true), 300); return () => clearTimeout(id); }, [loading]);

  // Patient filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [levelFilter, setLevelFilter] = useState("all");
  const sheetRef = useRef(null);
  const [formDialogOpen, setFormDialogOpen] = useState(false);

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

  // Apply the patient filters (search by id/name/phone, outcome status, P-level).
  const visible = useMemo(() => {
    const q = foldIdQuery(search); // lower-cased, with a typed patient ID in its stored form
    const matchStatus = (r) => statusFilter === "all" ? true : statusFilter === "none" ? !r.outcome : r.outcome === statusFilter;
    const matchLevel = (r) => levelFilter === "all" ? true : levelFilter === "none" ? !r.emergencyLevel : (r.emergencyLevel || "") === levelFilter;
    const matchSearch = (r) => !q || `${r.patient_name || ""} ${idSearchText(r.patient_ref)} ${r.patient_phone || ""} ${r.tokenNumber ?? ""}`.toLowerCase().includes(q);
    return rows.filter((r) => matchStatus(r) && matchLevel(r) && matchSearch(r));
  }, [rows, search, statusFilter, levelFilter]);

  const filtersActive = search.trim() || statusFilter !== "all" || levelFilter !== "all";
  const clearFilters = () => { setSearch(""); setStatusFilter("all"); setLevelFilter("all"); };

  const rollup = (list) => {
    const c = (o) => list.filter((r) => r.outcome === o).length;
    return { count: list.length, sent_home: c("sent_home"), admitted: c("admitted"), referred: c("referred"), expired: c("expired") };
  };
  const agg = LEVELS.map((lvl) => ({ level: lvl, ...rollup(visible.filter((r) => (r.emergencyLevel || "") === lvl)) }));
  const noLevel = { level: "—", ...rollup(visible.filter((r) => !r.emergencyLevel)) };
  const totals = rollup(visible);
  const recorded = visible.filter((r) => r.outcome).length;
  const unleveled = noLevel.count;

  const changeOutcome = async (id, outcome) => {
    const prev = rows;
    setRows((rs) => rs.map((r) => (r._id === id ? { ...r, outcome: outcome || null } : r)));
    setSavingId(id);
    try { await feeCollectionApi.setOutcome(id, outcome || ""); }
    catch (e) { setRows(prev); showGlobalToast({ severity: "error", summary: "Could not save outcome", detail: e?.response?.data?.message || "Please try again.", life: 3500 }); }
    finally { setSavingId(null); }
  };
  const changeLevel = async (id, level) => {
    const prev = rows;
    setRows((rs) => rs.map((r) => (r._id === id ? { ...r, emergencyLevel: level || null } : r)));
    setSavingId(id);
    try { await feeCollectionApi.setLevel(id, level || ""); }
    catch (e) { setRows(prev); showGlobalToast({ severity: "error", summary: "Could not save level", detail: e?.response?.data?.message || "Please try again.", life: 3500 }); }
    finally { setSavingId(null); }
  };
  // Bulk apply an outcome or level to every selected patient (efficient, one confirm, optimistic).
  const bulkApply = async (field, value) => {
    const targets = selected;
    if (!targets.length) return;
    const key = field === "outcome" ? "outcome" : "emergencyLevel";
    const ids = new Set(targets.map((t) => t._id));
    const prev = rows;
    setBulkBusy(true);
    setRows((rs) => rs.map((r) => (ids.has(r._id) ? { ...r, [key]: value || null } : r)));
    try {
      for (const t of targets) {
        if (field === "outcome") await feeCollectionApi.setOutcome(t._id, value || "");
        else await feeCollectionApi.setLevel(t._id, value || "");
      }
      setSelected((sel) => sel.map((s) => ({ ...s, [key]: value || null })));
      const label = field === "outcome" ? (OUTCOME_OPTS.find((o) => o.value === value)?.label || "cleared") : (value || "cleared");
      showGlobalToast({ severity: "success", summary: "Updated", detail: `${targets.length} patient(s) → ${label}.`, life: 2500 });
    } catch (e) {
      setRows(prev);
      showGlobalToast({ severity: "error", summary: "Bulk update failed", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally {
      setBulkBusy(false);
    }
  };

  const exportCsv = () => {
    const header = ["Token", "Patient", "Patient ID", "Phone", "Level", "Outcome", "Time"];
    const esc = (c) => `"${`${c ?? ""}`.replace(/"/g, '""')}"`;
    const body = visible.map((r) => [
      r.tokenNumber ?? "", r.patient_name || "Walk-in", r.patient_ref || "", r.patient_phone || "",
      r.emergencyLevel || "", OUTCOME_OPTS.find((o) => o.value === r.outcome)?.label || "",
      r.createdAt ? new Date(r.createdAt).toLocaleString() : "",
    ]);
    const totalRow = ["", "TOTAL", "", "", "", `${recorded}/${totals.count} recorded`, ""];
    const csv = [header, ...body, totalRow].map((row) => row.map(esc).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a");
    a.href = url; a.download = `emergency-report-${mode === "range" ? `${toISODate(rangeFrom)}_to_${toISODate(rangeTo)}` : toISODate(date)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  // Raw ESC/POS first — the report printer is the thermal receipt printer, which cannot render the
  // A4 sheet. Falls back to the page for a desk with a graphical driver.
  const print = async () => {
    const levels = LEVEL_OPTS.map((o) => {
      const inLevel = visible.filter((r) => (r.emergencyLevel || "") === o.value);
      return {
        level: o.value,
        count: inLevel.length,
        sent_home: inLevel.filter((r) => r.outcome === "sent_home").length,
        admitted: inLevel.filter((r) => r.outcome === "admitted").length,
        referred: inLevel.filter((r) => r.outcome === "referred").length,
        expired: inLevel.filter((r) => r.outcome === "expired").length,
      };
    }).filter((l) => l.count);
    await printThermalDoc({
      build: () => emergencyReportEscpos(
        { date: mode === "range" ? `${toISODate(rangeFrom)} to ${toISODate(rangeTo)}` : toISODate(date), levels, total: totals.count }, settings),
      htmlEl: sheetRef.current,
      label: "Daily Progress Report — Emergency",
    });
  };

  const fmtLong = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "long", year: "numeric" });
  const dateStr = mode === "range" ? `${fmtLong(rangeFrom)} – ${fmtLong(rangeTo)}` : fmtLong(date);
  const pdfFilename = () => {
    const stamp = mode === "range" ? `${toISODate(rangeFrom)}_to_${toISODate(rangeTo)}` : toISODate(date);
    const hospital = (settings?.clinicName || "Hospital").replace(/[^\w-]+/g, "-");
    return `Emergency-Report-${hospital}-${stamp}.pdf`;
  };

  const th = { border: "1px solid #000", padding: "5px 6px", fontSize: 11, fontWeight: 700, background: "#f2f2f2" };
  const td = { border: "1px solid #000", padding: "5px 6px", fontSize: 12, textAlign: "center", fontVariantNumeric: "tabular-nums" };

  const KpiTile = ({ label, value, tone }) => (
    <div className="rounded-lg p-2 text-center" style={{ background: tone.bg }}>
      <div className="text-lg font-bold leading-none" style={{ color: tone.fg }}>{value}</div>
      <div className="text-[11px] font-medium mt-1" style={{ color: tone.fg }}>{label}</div>
    </div>
  );

  // ----- LEFT: filters -----
  const filters = (
    <>
      <FilterField label="Date">
        <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)}
          options={[{ label: "Day", value: "day" }, { label: "Range", value: "range" }]} allowEmpty={false}
          pt={{ root: { className: "grid grid-cols-2 gap-1" }, button: { className: "justify-center py-1.5" } }} />
        <div className="mt-2">
          {mode === "day" ? (
            <Calendar value={date} onChange={(e) => e.value && setDate(e.value)} dateFormat="dd/mm/yy" showIcon maxDate={new Date()} readOnlyInput className="w-full" />
          ) : (
            <div className="space-y-2">
              <Calendar value={rangeFrom} onChange={(e) => e.value && setRangeFrom(e.value)} dateFormat="dd/mm/yy" showIcon maxDate={rangeTo} readOnlyInput className="w-full" placeholder="From" />
              <Calendar value={rangeTo} onChange={(e) => e.value && setRangeTo(e.value)} dateFormat="dd/mm/yy" showIcon minDate={rangeFrom} maxDate={new Date()} readOnlyInput className="w-full" placeholder="To" />
            </div>
          )}
        </div>
      </FilterField>

      <FilterField label="Find patient" hint="By name, patient ID, phone or token">
        <IconField iconPosition="left" className="w-full block">
          <InputIcon className="pi pi-search" />
          <InputText value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" className="w-full" />
        </IconField>
      </FilterField>

      <FilterField label="Outcome status">
        <Dropdown value={statusFilter} onChange={(e) => setStatusFilter(e.value)} options={STATUS_FILTER} className="w-full" />
      </FilterField>

      <FilterField label="Triage level">
        <Dropdown value={levelFilter} onChange={(e) => setLevelFilter(e.value)} options={LEVEL_FILTER} className="w-full" />
      </FilterField>

      {/* Summary boxes live in the rail */}
      <div className="border-t pt-3">
        <div className="text-xs font-semibold text-gray-500 mb-2 uppercase tracking-wide">Summary · {dateStr}</div>
        <div className="grid grid-cols-3 gap-2">
          <KpiTile label="Patients" value={totals.count} tone={{ bg: "#f1f5f9", fg: "#334155" }} />
          <KpiTile label="Admitted" value={totals.admitted} tone={{ bg: "#e0f2fe", fg: "#0369a1" }} />
          <KpiTile label="Home" value={totals.sent_home} tone={{ bg: "#dcfce7", fg: "#15803d" }} />
          <KpiTile label="Referred" value={totals.referred} tone={{ bg: "#fef3c7", fg: "#b45309" }} />
          <KpiTile label="Expired" value={totals.expired} tone={{ bg: "#fee2e2", fg: "#b91c1c" }} />
          <KpiTile label="Done" value={`${recorded}/${totals.count}`} tone={{ bg: "#ede9fe", fg: "#6d28d9" }} />
        </div>
        <div className="text-[11px] text-gray-500 mt-2">{filtersActive ? `${visible.length} of ${rows.length}` : `${rows.length}`} patient(s) · all free</div>
      </div>

      <div className="flex gap-2">
        {filtersActive && <Button label="Clear" icon="pi pi-times" outlined size="small" className="flex-1" onClick={clearFilters} />}
        <Button icon="pi pi-refresh" outlined size="small" onClick={load} tooltip="Refresh" tooltipOptions={{ position: "top" }} />
      </div>
    </>
  );

  // ----- The printable official form, now in the shared logo'd report frame -----
  const officialSheet = (compact) => (
    <ReportSheet
      title="FREE EMERGENCY MEDICAL SERVICES"
      subtitle="Daily Progress Report · AIMS, CMHs, DHQ Hospitals in AJK"
      badge="EMERGENCY OPD" settings={settings} compact={compact}
      signatures={["Signature", "Name", "Designation"]}
      meta={[
        { label: mode === "range" ? "Period" : "Date", value: dateStr },
        { label: "Generated", value: new Date().toLocaleString("en-PK", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) },
      ]}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "center", width: 30 }}>S#</th>
            <th style={{ ...th, textAlign: "left" }}>Level of Emergency</th>
            <th style={{ ...th, textAlign: "center" }}>Patients</th>
            <th style={{ ...th, textAlign: "center" }}>Sent home</th>
            <th style={{ ...th, textAlign: "center" }}>Admitted</th>
            <th style={{ ...th, textAlign: "center" }}>Referred</th>
            <th style={{ ...th, textAlign: "center" }}>Expired</th>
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
          {noLevel.count > 0 && (
            <tr>
              <td style={td}>{agg.length + 1}</td>
              <td style={{ ...td, textAlign: "left", fontWeight: 700 }}>No level</td>
              <td style={td}>{noLevel.count || ""}</td>
              <td style={td}>{noLevel.sent_home || ""}</td>
              <td style={td}>{noLevel.admitted || ""}</td>
              <td style={td}>{noLevel.referred || ""}</td>
              <td style={td}>{noLevel.expired || ""}</td>
            </tr>
          )}
          <tr>
            <td style={{ ...td, fontWeight: 800, textAlign: "left" }} colSpan={2}>Total</td>
            <td style={{ ...td, fontWeight: 800 }}>{totals.count || ""}</td>
            <td style={{ ...td, fontWeight: 800 }}>{totals.sent_home || ""}</td>
            <td style={{ ...td, fontWeight: 800 }}>{totals.admitted || ""}</td>
            <td style={{ ...td, fontWeight: 800 }}>{totals.referred || ""}</td>
            <td style={{ ...td, fontWeight: 800 }}>{totals.expired || ""}</td>
          </tr>
        </tbody>
      </table>
      <div style={{ fontSize: 11, marginTop: 8 }}><b>Remarks:</b> Emergency patients — all services &amp; tests are free.{filtersActive ? " (Filtered view.)" : ""}</div>
    </ReportSheet>
  );

  // The report panel (right side, hidden by default) — a scrollable A4 preview of the official form.
  const reportPanel = (
    <div className="rounded-xl border overflow-hidden" style={{ borderColor: "#e5e7eb", background: "#eef2f6" }}>
      <div className="overflow-auto" style={{ maxHeight: "calc(100vh - 10.5rem)" }}>
        <div className="mx-auto my-4 bg-white shadow-md" style={{ width: "210mm", maxWidth: "100%", padding: "14mm 12mm", boxSizing: "border-box", borderRadius: 6 }}>
          {officialSheet(true)}
        </div>
      </div>
    </div>
  );

  return (
    <ReportShell icon="pi pi-bolt" accent="#b4413c" title="Emergency Report"
      subtitle="Free Emergency Medical Services · P1–P5 outcomes" filters={filters}
      report={reportPanel} reportLabel="form" defaultShowReport={false}
      actions={<>
        <Button size="small" text label="Export CSV" icon="pi pi-download" onClick={exportCsv} disabled={!visible.length} />
        <Button size="small" text label="A4/A5 form" icon="pi pi-file-pdf" onClick={() => setFormDialogOpen(true)} disabled={!visible.length}
          tooltip="Print or save the official govt. form at real paper size, with a printer picker" tooltipOptions={{ position: "top" }} />
        <Button size="small" label="Print report" icon="pi pi-print" onClick={print} disabled={!visible.length} />
      </>}>
      {/* WORK: record outcomes (table + bulk actions) + P1–P5 breakdown */}
      <div className="space-y-3">
        {/* Bulk action bar */}
        <div className="card p-3 flex flex-wrap items-center gap-2">
          <div className="min-w-0">
            <h3 className="font-semibold">Record outcomes</h3>
            <p className="text-xs text-gray-500">Tick patients and set them together, or set each inline. {unleveled > 0 && <span className="text-amber-600">{unleveled} without a P-level.</span>}</p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {selected.length > 0 ? (
              <>
                <span className="text-xs font-semibold text-gray-600 mr-1">{selected.length} selected →</span>
                <Button label="Home" size="small" severity="success" outlined loading={bulkBusy} onClick={() => bulkApply("outcome", "sent_home")} />
                <Button label="Admitted" size="small" severity="info" outlined loading={bulkBusy} onClick={() => bulkApply("outcome", "admitted")} />
                <Button label="Referred" size="small" severity="warning" outlined loading={bulkBusy} onClick={() => bulkApply("outcome", "referred")} />
                <Button label="Expired" size="small" severity="danger" outlined loading={bulkBusy} onClick={() => bulkApply("outcome", "expired")} />
                <Dropdown value={null} options={LEVEL_OPTS} onChange={(e) => bulkApply("level", e.value)} placeholder="Set level" className="p-inputtext-sm" style={{ minWidth: "7rem" }} disabled={bulkBusy} />
                <Button icon="pi pi-times" size="small" text tooltip="Clear selection" tooltipOptions={{ position: "top" }} onClick={() => setSelected([])} />
              </>
            ) : (
              <span className="text-xs text-gray-400">{recorded}/{visible.length} recorded</span>
            )}
          </div>
        </div>

        {loading && slowLoad && !visible.length ? (
          <div className="card p-4">
            <ProgressLoader title={`Loading emergency patients — ${dateStr}…`}
              stages={[{ at: 0, text: "Reading emergency visits…" }, { at: 55, text: "Applying filters…" }, { at: 85, text: "Building the P1–P5 breakdown…" }]}
              expectedMs={mode === "range" ? 3000 : 900} done={!loading} />
          </div>
        ) : (
        <div className="card p-0 overflow-hidden">
          <DataTable value={visible} dataKey="_id" size="small" stripedRows rowHover
            selection={selected} onSelectionChange={(e) => setSelected(e.value)}
            paginator={visible.length > 15} rows={15}
            emptyMessage={loading ? "Loading…" : (filtersActive ? "No patients match these filters." : "No emergency patients on this date.")}>
            <Column selectionMode="multiple" headerStyle={{ width: "3rem" }} />
            <Column header="#" body={(r, o) => (
              <span className="flex items-center justify-center h-7 w-7 rounded-lg text-xs font-bold" style={{ background: "#fdeceb", color: "#b4413c" }}>{r.tokenNumber ?? o.rowIndex + 1}</span>
            )} style={{ width: "3.5rem" }} />
            <Column header="Patient" body={(r) => (
              <div className="min-w-0">
                <div className="font-medium truncate">{r.patient_name || "Walk-in"}</div>
                <div className="text-xs text-gray-400 truncate">{[r.patient_ref, r.patient_phone].filter(Boolean).join(" · ")}</div>
              </div>
            )} style={{ minWidth: "13rem" }} />
            <Column header="Time" body={(r) => <span className="text-sm text-gray-500">{r.createdAt ? new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}</span>} style={{ width: "6rem" }} />
            <Column header="Level" body={(r) => (
              <Dropdown value={r.emergencyLevel || null} options={LEVEL_OPTS} onChange={(e) => changeLevel(r._id, e.value)}
                placeholder="Level" showClear className="p-inputtext-sm" style={{ minWidth: "6rem" }} />
            )} style={{ width: "7.5rem" }} />
            <Column header="Outcome" body={(r) => (
              <div className="flex items-center gap-2">
                {savingId === r._id && <i className="pi pi-spin pi-spinner text-gray-400" />}
                <Dropdown value={r.outcome || null} options={OUTCOME_OPTS} onChange={(e) => changeOutcome(r._id, e.value)}
                  placeholder="Set outcome" showClear className="w-40" />
              </div>
            )} style={{ minWidth: "12rem" }} />
          </DataTable>
        </div>
        )}

        {/* P1–P5 breakdown */}
        <div className="card p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">P1–P5 Breakdown{filtersActive ? " (filtered)" : ""}</div>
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
      </div>

      {/* Always-mounted hidden copy for printing (works whether or not the preview is shown) */}
      <div style={{ position: "absolute", left: "-99999px", top: 0, width: "190mm" }} aria-hidden="true">
        <div ref={sheetRef}>{officialSheet(false)}</div>
      </div>

      <PagePrintDialog visible={formDialogOpen} onHide={() => setFormDialogOpen(false)}
        html={sheetRef.current?.innerHTML} filename={pdfFilename()}
        title="Daily Progress Report — Emergency" />
    </ReportShell>
  );
};
