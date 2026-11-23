import { useState, useEffect, useMemo, useRef } from "react";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";

import { ReportShell, FilterField } from "../shared/ReportShell";
import { ReportSheet, sheetStyles } from "../shared/ReportSheet";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { feeReportApi } from "../api/feeReportApi";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const ymd = (d) => { const p = (x) => `${x}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const MODES = [
  { label: "Daily", value: "daily" },
  { label: "Weekly", value: "weekly" },
  { label: "Monthly", value: "monthly" },
  { label: "Custom", value: "custom" },
];

const Kpi = ({ label, value, accent, bg }) => (
  <div className="rounded-lg p-2.5" style={{ background: bg || "#f8fafc" }}>
    <div className="text-[10px] uppercase tracking-wide text-gray-500">{label}</div>
    <div className="text-base font-bold" style={{ color: accent || "#0f172a", fontVariantNumeric: "tabular-nums" }}>{value}</div>
  </div>
);

/**
 * DEPARTMENT REPORTS — a top-level operational report per department (OPD desk), for every
 * configured department, over Daily / Weekly / Monthly / Custom windows.
 *
 * Departments come from the hospital's own OPD configuration (never hardcoded); the numbers come
 * from `GET /reports/departments`, which aggregates the fee ledger DB-side per department: visits,
 * unique patients, revenue → refunds → net, scheme (card) receivables, free services, and how much
 * of the period's work is handed over vs pending. Prints on the official A4 government-form frame
 * (Print / Download PDF via the shared page dialog).
 */
export const DepartmentReports = () => {
  const printRef = useRef(null);
  const [printOpen, setPrintOpen] = useState(false);

  const [mode, setMode] = useState("daily");
  const [anchor, setAnchor] = useState(new Date());
  const [range, setRange] = useState([new Date(), new Date()]);
  const [dept, setDept] = useState("all"); // sentinel — "" renders as a blank Dropdown in PrimeReact

  const [opds, setOpds] = useState([]);
  const { getAllOpds } = useOpd();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  useLiveRefresh(["transactions"], () => setTick((t) => t + 1));
  useEffect(() => { (async () => { const o = await getAllOpds(0, 100, "name", 1, ""); setOpds((o?.opds || []).filter((x) => x.status !== "inactive")); })(); /* eslint-disable-next-line */ }, []);

  const win = useMemo(() => {
    const f = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
    if (mode === "weekly") {
      const start = new Date(anchor); start.setDate(start.getDate() - 6);
      return { start, end: anchor, label: `${f(start)} – ${f(anchor)}` };
    }
    if (mode === "monthly") {
      const y = anchor.getFullYear(), m = anchor.getMonth();
      const start = new Date(y, m, 1), end = new Date(y, m + 1, 0);
      return { start, end, label: start.toLocaleDateString("en-PK", { month: "long", year: "numeric" }) };
    }
    if (mode === "custom") {
      const start = range?.[0] || new Date();
      const end = range?.[1] || start;
      return { start, end, label: `${f(start)} – ${f(end)}` };
    }
    return { start: anchor, end: anchor, label: f(anchor) };
  }, [mode, anchor, range]);

  const startKey = ymd(win.start);
  const endKey = ymd(win.end);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const r = await feeReportApi.getDepartmentReport(startKey, endKey, dept !== "all" ? { opd: dept } : {});
        if (alive) setReport(r || null);
      } catch {
        if (alive) setReport(null);
      } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [startKey, endKey, dept, tick]);

  const rows = report?.departments || [];
  const totals = report?.totals || { visits: 0, patients: 0, revenue: 0, refunds: 0, net: 0, programme: 0, freeVisits: 0, cardVisits: 0, handedOver: 0, pending: 0 };

  const deptOptions = [
    { label: "All departments", value: "all" },
    ...opds.map((o) => ({ label: o.name, value: o._id })),
  ];

  // ---- printable A4 document (official frame)
  const doc = (compact) => {
    const st = sheetStyles(compact);
    return (
      <ReportSheet
        compact={compact}
        title="DEPARTMENT REPORT"
        badge={dept !== "all" ? (opds.find((o) => o._id === dept)?.name || "Department") : "All Departments"}
        meta={[
          { label: "Period", value: win.label },
          { label: "Departments", value: `${rows.length}` },
          { label: "Total visits", value: num(totals.visits) },
          { label: "Patients", value: num(totals.patients) },
        ]}
      >
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              {["Department", "Visits", "Patients", "Revenue", "Refunds", "Net", "Card pays", "Free", "Handed over", "Pending"].map((h) => (
                <th key={h} style={st.th}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.key}>
                <td style={st.td}>{d.name}</td>
                <td style={st.td}>{num(d.visits)}</td>
                <td style={st.td}>{num(d.patients)}</td>
                <td style={st.td}>{pkr(d.revenue)}</td>
                <td style={st.td}>{d.refunds ? pkr(d.refunds) : "—"}</td>
                <td style={st.td}>{pkr(d.net)}</td>
                <td style={st.td}>{d.programme ? pkr(d.programme) : "—"}</td>
                <td style={st.td}>{num(d.freeVisits)}</td>
                <td style={st.td}>{num(d.handedOver)}</td>
                <td style={st.td}>{num(d.pending)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ ...st.td, fontWeight: 700 }}>TOTAL</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{num(totals.visits)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{num(totals.patients)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{pkr(totals.revenue)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{totals.refunds ? pkr(totals.refunds) : "—"}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{pkr(totals.net)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{totals.programme ? pkr(totals.programme) : "—"}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{num(totals.freeVisits)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{num(totals.handedOver)}</td>
              <td style={{ ...st.td, fontWeight: 700 }}>{num(totals.pending)}</td>
            </tr>
          </tbody>
        </table>
      </ReportSheet>
    );
  };

  const filters = (
    <>
      <FilterField label="Period">
        <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)} options={MODES} allowEmpty={false} className="p-buttonset-sm" />
      </FilterField>
      {mode === "custom" ? (
        <FilterField label="Date range">
          <Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" className="w-full" />
        </FilterField>
      ) : (
        <FilterField label={mode === "monthly" ? "Month" : mode === "weekly" ? "Week ending" : "Date"}>
          <Calendar value={anchor} onChange={(e) => e.value && setAnchor(e.value)}
            view={mode === "monthly" ? "month" : "date"} dateFormat={mode === "monthly" ? "MM yy" : "dd M yy"}
            readOnlyInput className="w-full" />
        </FilterField>
      )}
      <FilterField label="Department" hint="From the hospital's own OPD configuration.">
        <Dropdown value={dept} options={deptOptions} onChange={(e) => setDept(e.value ?? "all")} className="w-full" />
      </FilterField>
    </>
  );

  const actions = (
    <Button label="Print / PDF" icon="pi pi-print" size="small" outlined onClick={() => setPrintOpen(true)} disabled={loading || !rows.length} />
  );

  return (
    <>
      <ReportShell
        icon="pi pi-building" accent="#0e7490"
        title="Department Reports" subtitle={`Per-department activity & money · ${win.label}`}
        filters={filters} actions={actions}
        report={doc(true)} reportLabel="printable report"
      >
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-3">
          <Kpi label="Visits" value={num(totals.visits)} />
          <Kpi label="Patients" value={num(totals.patients)} />
          <Kpi label="Revenue" value={pkr(totals.revenue)} accent="#15803d" bg="#f0fdf4" />
          <Kpi label="Refunds" value={totals.refunds ? `−${pkr(totals.refunds)}` : pkr(0)} accent="#b45309" bg="#fffbeb" />
          <Kpi label="Net" value={pkr(totals.net)} accent="#0e7490" bg="#ecfeff" />
        </div>

        <DataTable value={rows} loading={loading} size="small" stripedRows rowHover
          emptyMessage="No visits in this period." paginator={rows.length > 12} rows={12}>
          <Column field="name" header="Department" body={(d) => <span className="font-medium">{d.name}</span>} />
          <Column field="visits" header="Visits" body={(d) => num(d.visits)} sortable />
          <Column field="patients" header="Patients" body={(d) => num(d.patients)} sortable />
          <Column field="revenue" header="Revenue" body={(d) => <span className="font-semibold">{pkr(d.revenue)}</span>} sortable />
          <Column field="refunds" header="Refunds" body={(d) => d.refunds ? <span style={{ color: "#b45309" }}>−{pkr(d.refunds)}</span> : <span className="text-gray-300">—</span>} />
          <Column field="net" header="Net" body={(d) => pkr(d.net)} sortable />
          <Column field="programme" header="Card pays" body={(d) => d.programme ? <span style={{ color: "#0369a1" }}>{pkr(d.programme)}</span> : <span className="text-gray-300">—</span>} />
          <Column field="freeVisits" header="Free" body={(d) => num(d.freeVisits)} />
          <Column header="Handover" body={(d) => (
            <div className="flex items-center gap-1.5">
              <Tag severity="success" value={num(d.handedOver)} />
              {d.pending > 0 && <Tag severity="warning" value={`${num(d.pending)} pending`} />}
            </div>
          )} />
          <Column header="Case mix" body={(d) => (
            <span className="text-xs text-gray-500">
              {(d.byCategory || []).slice(0, 3).map((c) => `${c.name} ${c.count}`).join(" · ") || "—"}
            </span>
          )} />
        </DataTable>
      </ReportShell>

      {/* Hidden full-size printable copy + the shared printer/paper/PDF dialog. */}
      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={printRef}>{doc(false)}</div>
      </div>
      <PagePrintDialog
        visible={printOpen} onHide={() => setPrintOpen(false)}
        html={printRef.current?.innerHTML} defaultPageSize="A4"
        title="Department Report"
        filename={`Department-Report-${startKey}${startKey !== endKey ? `_${endKey}` : ""}.pdf`}
      />
    </>
  );
};

export default DepartmentReports;
