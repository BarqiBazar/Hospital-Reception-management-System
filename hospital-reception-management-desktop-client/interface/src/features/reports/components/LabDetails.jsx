import { useState, useEffect, useMemo, useRef } from "react";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { InputText } from "primereact/inputtext";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";

import { ReportShell, FilterField } from "../shared/ReportShell";
import { ReportSheet, sheetStyles } from "../shared/ReportSheet";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { feeReportApi } from "../api/feeReportApi";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { useSettings } from "@/hooks/useSettings";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { outstandingOf, receivedOf } from "@/utils/balance";
import { useDebounce } from "@/hooks/useDebounce";
import { foldIdQuery, idSearchText } from "@/utils/patientId";

const ymd = (d) => { const p = (x) => `${x}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);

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
 * LAB DETAILS — the laboratory's own management view, out of Patient Flow and into a top-level
 * section: per-TEST activity (counts + amounts from the server-priced test lines), lab money totals
 * (collected / scheme-billed / refunds → net), and the window's individual lab visits with a patient
 * search. The test list comes from the hospital's own catalogue (settings → labTests) — never
 * hardcoded. Prints the per-test report on the official A4 frame.
 */
export const LabDetails = () => {
  const { settings } = useSettings();
  const printRef = useRef(null);
  const [printOpen, setPrintOpen] = useState(false);

  const [mode, setMode] = useState("daily");
  const [anchor, setAnchor] = useState(new Date());
  const [range, setRange] = useState([new Date(), new Date()]);
  const [test, setTest] = useState("all"); // sentinel — "" renders as a blank Dropdown in PrimeReact
  const [patientSearch, setPatientSearch] = useState("");
  const debouncedSearch = useDebounce(patientSearch, 400);

  const [report, setReport] = useState(null);
  const [visits, setVisits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  useLiveRefresh(["transactions"], () => setTick((t) => t + 1));

  const win = useMemo(() => {
    const f = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
    if (mode === "weekly") { const s = new Date(anchor); s.setDate(s.getDate() - 6); return { start: ymd(s), end: ymd(anchor), label: `${f(s)} – ${f(anchor)}` }; }
    if (mode === "monthly") { const y = anchor.getFullYear(), m = anchor.getMonth(); return { start: ymd(new Date(y, m, 1)), end: ymd(new Date(y, m + 1, 0)), label: anchor.toLocaleDateString("en-PK", { month: "long", year: "numeric" }) }; }
    if (mode === "custom") { const s = range?.[0] || new Date(), e = range?.[1] || s; return { start: ymd(s), end: ymd(e), label: `${f(s)} – ${f(e)}` }; }
    return { start: ymd(anchor), end: ymd(anchor), label: f(anchor) };
  }, [mode, anchor, range]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [rep, txns] = await Promise.all([
          feeReportApi.getLabReport(win.start, win.end, test !== "all" ? { test } : {}),
          feeCollectionApi.getByRange(win.start, win.end, "laboratory"),
        ]);
        if (!alive) return;
        setReport(rep || null);
        setVisits((txns?.transactions || [])
          .filter((t) => t.status !== "void" && t.status !== "delete")
          .sort((a, b) => `${b.createdAt}`.localeCompare(`${a.createdAt}`)));
      } catch { if (alive) { setReport(null); setVisits([]); } }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [win.start, win.end, test, tick]);

  const testOptions = useMemo(() => [
    { label: "All tests", value: "all" },
    ...(settings?.labTests || []).map((t) => ({ label: t.name, value: t.name })),
  ], [settings?.labTests]);

  const totals = report?.totals || { labVisits: 0, testsPerformed: 0, revenue: 0, programme: 0, refunds: 0, net: 0, patients: 0 };
  const byTest = report?.byTest || [];

  // Visit list narrowed by the patient search (and the selected test), in memory over the window.
  const visibleVisits = useMemo(() => {
    let list = visits;
    if (test !== "all") list = list.filter((t) => (t.fee?.tests || []).some((x) => x?.name === test));
    const q = foldIdQuery(debouncedSearch); // lower-cased, with a typed patient ID in its stored form
    if (q) {
      list = list.filter((t) =>
        `${t.patient_name || ""}`.toLowerCase().includes(q) ||
        idSearchText(t.patient_ref).includes(q) ||
        `${t.patient_phone || ""}`.includes(q) ||
        `${t.receiptNumber || ""}`.toLowerCase().includes(q));
    }
    return list;
  }, [visits, test, debouncedSearch]);

  const doc = (compact) => {
    const st = sheetStyles(compact);
    return (
      <ReportSheet
        compact={compact}
        title="LABORATORY REPORT"
        badge={test !== "all" ? test : "All Tests"}
        meta={[
          { label: "Period", value: win.label },
          { label: "Lab visits", value: num(totals.labVisits) },
          { label: "Tests performed", value: num(totals.testsPerformed) },
          { label: "Collected", value: pkr(totals.revenue) },
          { label: "Card pays", value: pkr(totals.programme) },
          ...(Number(totals.outstanding) > 0 ? [{ label: "Still owed by patients", value: pkr(totals.outstanding) }] : []),
          { label: "Net (after refunds)", value: pkr(totals.net) },
        ]}
      >
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>{["Test", "Times performed", "Amount (list price)"].map((h) => <th key={h} style={st.th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {byTest.map((r) => (
              <tr key={r.name}>
                <td style={st.td}>{r.name}</td>
                <td style={st.numTd}>{num(r.count)}</td>
                <td style={st.numTd}>{pkr(r.amount)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ ...st.td, fontWeight: 700 }}>TOTAL</td>
              <td style={{ ...st.numTd, fontWeight: 700 }}>{num(totals.testsPerformed)}</td>
              <td style={{ ...st.numTd, fontWeight: 700 }}>{pkr(byTest.reduce((s, r) => s + r.amount, 0))}</td>
            </tr>
          </tbody>
        </table>
      </ReportSheet>
    );
  };

  const filters = (
    <>
      <FilterField label="Period">
        <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)} options={MODES} allowEmpty={false} />
      </FilterField>
      {mode === "custom" ? (
        <FilterField label="Date range"><Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" className="w-full" /></FilterField>
      ) : (
        <FilterField label={mode === "monthly" ? "Month" : mode === "weekly" ? "Week ending" : "Date"}>
          <Calendar value={anchor} onChange={(e) => e.value && setAnchor(e.value)}
            view={mode === "monthly" ? "month" : "date"} dateFormat={mode === "monthly" ? "MM yy" : "dd M yy"} readOnlyInput className="w-full" />
        </FilterField>
      )}
      <FilterField label="Test type" hint="From the hospital's own lab-test catalogue.">
        <Dropdown value={test} options={testOptions} onChange={(e) => setTest(e.value ?? "all")} filter className="w-full" />
      </FilterField>
      <FilterField label="Find patient">
        <IconField iconPosition="left">
          <InputIcon className="pi pi-search" />
          <InputText value={patientSearch} onChange={(e) => setPatientSearch(e.target.value)} placeholder="Name, ID, phone, receipt" className="w-full" />
        </IconField>
      </FilterField>
    </>
  );

  return (
    <>
      <ReportShell
        icon="pi pi-chart-scatter" accent="#059669"
        title="Lab Details" subtitle={`Laboratory activity & money · ${win.label}`}
        filters={filters}
        actions={<Button label="Print / PDF" icon="pi pi-print" size="small" outlined onClick={() => setPrintOpen(true)} disabled={loading || !byTest.length} />}
        report={doc(true)} reportLabel="printable report"
      >
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 mb-3">
          <Kpi label="Lab visits" value={num(totals.labVisits)} />
          <Kpi label="Patients" value={num(totals.patients)} />
          <Kpi label="Tests" value={num(totals.testsPerformed)} />
          <Kpi label="Collected" value={pkr(totals.revenue)} accent="#15803d" bg="#f0fdf4" />
          <Kpi label="Card pays" value={pkr(totals.programme)} accent="#0369a1" bg="#eff6ff" />
          <Kpi label="Net" value={pkr(totals.net)} accent="#059669" bg="#ecfdf5" />
        </div>

        <div className="grid md:grid-cols-2 gap-3">
          <div>
            <div className="text-sm font-semibold mb-1.5">By test type</div>
            <DataTable value={byTest} loading={loading} size="small" stripedRows rowHover
              emptyMessage="No lab activity in this period." paginator={byTest.length > 10} rows={10}>
              <Column field="name" header="Test" body={(r) => <span className="font-medium">{r.name}</span>} />
              <Column field="count" header="Performed" body={(r) => num(r.count)} sortable />
              <Column field="amount" header="Amount" body={(r) => pkr(r.amount)} sortable />
            </DataTable>
          </div>
          <div>
            <div className="text-sm font-semibold mb-1.5">Lab visits {debouncedSearch ? `· matching “${debouncedSearch}”` : ""}</div>
            <DataTable value={visibleVisits} loading={loading} size="small" stripedRows rowHover
              emptyMessage="No lab visits match." paginator={visibleVisits.length > 10} rows={10}>
              <Column header="Receipt" body={(t) => t.receiptNumber || "—"} />
              <Column header="Patient" body={(t) => (
                <div className="flex flex-col">
                  <span className="font-medium">{t.patient_name || "Walk-in"}</span>
                  <span className="text-xs text-gray-400">{t.patient_ref || ""}</span>
                </div>
              )} />
              <Column header="Tests" body={(t) => <span className="text-xs">{(t.fee?.tests || []).map((x) => x.name).join(", ") || "—"}</span>} />
              <Column header="Paid" body={(t) => {
                const due = outstandingOf(t);
                if (due > 0) return <span className="flex items-center gap-1">{receivedOf(t) > 0 ? pkr(receivedOf(t)) : null}<Tag severity="warning" value={`Due ${pkr(due)}`} /></span>;
                return receivedOf(t) ? pkr(receivedOf(t)) : (t.paymentStatus === "health_card" ? <Tag severity="info" value="Card" /> : <span className="text-gray-300">—</span>);
              }} />
              <Column header="Date" body={(t) => t.createdAt ? new Date(t.createdAt).toLocaleDateString("en-PK", { day: "2-digit", month: "short" }) : "—"} />
            </DataTable>
          </div>
        </div>
      </ReportShell>

      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={printRef}>{doc(false)}</div>
      </div>
      <PagePrintDialog
        visible={printOpen} onHide={() => setPrintOpen(false)}
        html={printRef.current?.innerHTML} defaultPageSize="A4"
        title="Laboratory Report" filename={`Lab-Report-${win.start}${win.end !== win.start ? `_${win.end}` : ""}.pdf`}
      />
    </>
  );
};

export default LabDetails;
