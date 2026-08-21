import { useState, useEffect, useMemo, useRef } from "react";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { useSettings } from "@/hooks/useSettings";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { printThermalDoc } from "@/utils/printDocument";
import { financialReportEscpos } from "../escposReports";
import { feeReportApi } from "../api/feeReportApi";
import { expenseApi } from "../../expenses/api/expenseApi";
import { ReportShell, FilterField } from "../shared/ReportShell";
import { ReportDocument } from "./ReportDocument";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { ProgressLoader } from "@/components/common/ProgressLoader";

const REPORT_STAGES = [
  { at: 0, text: "Reading collections & expenses…" },
  { at: 30, text: "Building daily summaries…" },
  { at: 60, text: "Aggregating by category, desk & receptionist…" },
  { at: 88, text: "Finalizing the report…" },
];

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const ymd = (d) => { const p = (x) => `${x}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const MODES = [
  { label: "Daily", value: "daily" },
  { label: "Monthly", value: "monthly" },
  { label: "Yearly", value: "yearly" },
  { label: "Custom", value: "custom" },
];

const Kpi = ({ label, value, accent, bg }) => (
  <div className="rounded-lg p-2.5" style={{ background: bg || "#f8fafc" }}>
    <div className="text-[10px] uppercase tracking-wide text-gray-500">{label}</div>
    <div className="text-base font-bold" style={{ color: accent || "#0f172a", fontVariantNumeric: "tabular-nums" }}>{value}</div>
  </div>
);

/**
 * Accountant Financial Report — Daily / Monthly / Yearly / Custom. Uses the shared ReportShell:
 * filters on the LEFT, the printable report on the RIGHT. Prints in the official slip theme.
 */
export const FinancialReport = () => {
  const { settings } = useSettings();
  const printRef = useRef(null);
  const [formDialogOpen, setFormDialogOpen] = useState(false);

  const [mode, setMode] = useState("daily");
  const [anchor, setAnchor] = useState(new Date());
  const [year, setYear] = useState(new Date().getFullYear());
  const [range, setRange] = useState([new Date(), new Date()]);

  const [report, setReport] = useState(null);
  const [expensesTotal, setExpensesTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [preparedBy, setPreparedBy] = useState("");
  const [tick, setTick] = useState(0);

  useLiveRefresh(["transactions", "expenses"], () => setTick((t) => t + 1));
  useEffect(() => { (async () => { try { const u = await window.electronAPI?.getUserData?.(); setPreparedBy(u?.name || ""); } catch { /* ignore */ } })(); }, []);

  const years = useMemo(() => {
    const y = new Date().getFullYear();
    return Array.from({ length: 7 }, (_, i) => ({ label: `${y - i}`, value: y - i }));
  }, []);

  const win = useMemo(() => {
    if (mode === "monthly") {
      const y = anchor.getFullYear(), m = anchor.getMonth();
      const start = new Date(y, m, 1), end = new Date(y, m + 1, 0);
      return { start, end, type: "monthly", label: start.toLocaleDateString("en-PK", { month: "long", year: "numeric" }) };
    }
    if (mode === "yearly") {
      const start = new Date(year, 0, 1), end = new Date(year, 11, 31);
      return { start, end, type: "yearly", label: `${year}` };
    }
    if (mode === "custom") {
      const start = range?.[0] || new Date();
      const end = range?.[1] || start;
      const f = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
      return { start, end, type: "custom", label: `${f(start)} – ${f(end)}` };
    }
    return { start: anchor, end: anchor, type: "daily", label: anchor.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) };
  }, [mode, anchor, year, range]);

  const startKey = ymd(win.start);
  const endKey = ymd(win.end);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [rep, exp] = await Promise.all([
          feeReportApi.getFeeReport(startKey, endKey),
          expenseApi.getAll(null, startKey, endKey).catch(() => ({ totalExpenses: 0 })),
        ]);
        if (!alive) return;
        setReport(rep || null);
        setExpensesTotal(Number(exp?.totalExpenses) || 0);
      } catch {
        if (alive) { setReport(null); setExpensesTotal(0); }
      } finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [startKey, endKey, tick]);

  const totals = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const refundsTotal = Number(totals.refunds) || 0;
  // Net now accounts for money handed BACK as well as money spent: collected − refunds − expenses.
  const net = (Number(totals.revenue) || 0) - refundsTotal - (Number(expensesTotal) || 0);

  // Only show the heavy progress loader when a load actually drags (>300ms) — fast/cached loads never flash it.
  const [slowLoad, setSlowLoad] = useState(false);
  useEffect(() => {
    if (!loading) { setSlowLoad(false); return; }
    const id = setTimeout(() => setSlowLoad(true), 300);
    return () => clearTimeout(id);
  }, [loading]);
  const expectedMs = mode === "yearly" ? 6000 : mode === "custom" ? 3000 : mode === "monthly" ? 1500 : 800;
  // Raw ESC/POS first — the report goes to the thermal receipt printer, which cannot render the A4
  // sheet. Falls back to the page for a desk with a graphical driver.
  const onPrint = () => printThermalDoc({
    build: () => financialReportEscpos({
      window: report?.window || {},
      totals,
      byDesk: report?.byDesk || [],
      byPaymentMethod: report?.byPaymentMethod || [],
      byReceptionist: report?.byReceptionist || [],
      expenses: report?.totalExpenses,
      refunds: refundsTotal,
      netSales: net,
    }, settings),
    htmlEl: printRef.current,
    label: "Financial Report",
  });

  // ----- LEFT: filters -----
  const filters = (
    <>
      <FilterField label="Period">
        <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)} options={MODES} allowEmpty={false}
          pt={{ root: { className: "grid grid-cols-2 gap-1" }, button: { className: "justify-center text-sm py-1.5" } }} />
      </FilterField>
      <FilterField label={mode === "custom" ? "Date range" : "Date"}>
        {mode === "daily" && <Calendar value={anchor} onChange={(e) => e.value && setAnchor(e.value)} dateFormat="dd M yy" showIcon maxDate={new Date()} className="w-full" />}
        {mode === "monthly" && <Calendar value={anchor} onChange={(e) => e.value && setAnchor(e.value)} view="month" dateFormat="M yy" showIcon maxDate={new Date()} className="w-full" />}
        {mode === "yearly" && <Dropdown value={year} onChange={(e) => setYear(e.value)} options={years} className="w-full" />}
        {mode === "custom" && <Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" showIcon placeholder="Pick a range" maxDate={new Date()} className="w-full" />}
      </FilterField>
      <div className="rounded-lg p-2 text-xs flex items-center gap-1.5" style={{ background: "#eff6ff", color: "#1e40af" }}>
        <i className="pi pi-calendar" /><strong>{win.label}</strong>
        {loading && <i className="pi pi-spin pi-spinner ml-auto" />}
      </div>

      {/* Summary boxes — live in the filter rail so the right side is just the report */}
      <div className="border-t pt-3">
        <div className="text-xs font-semibold text-gray-500 mb-2 uppercase tracking-wide">Summary</div>
        <div className="grid grid-cols-2 gap-2">
          <Kpi label="Collected" value={pkr(totals.revenue)} accent="#15803d" bg="#f0fdf4" />
          <Kpi label="Cash" value={pkr(totals.cash)} />
          <Kpi label="Bank / Digital" value={pkr(totals.digital)} />
          <Kpi label="Health Card" value={pkr(totals.program)} />
          <Kpi label="Visits" value={num(totals.visits)} />
          <Kpi label="Refunds" value={refundsTotal ? `−${pkr(refundsTotal)}` : pkr(0)} accent="#b45309" bg="#fffbeb" />
          <Kpi label="Expenses" value={pkr(expensesTotal)} accent="#b45309" bg="#fffbeb" />
          <div className="col-span-2">
            <Kpi label="Net (Revenue − Refunds − Expenses)" value={pkr(net)} accent={net < 0 ? "#dc2626" : "#15803d"} bg={net < 0 ? "#fef2f2" : "#f0fdf4"} />
          </div>
        </div>
      </div>

      <Button label="Print report" icon="pi pi-print" onClick={onPrint} disabled={!report} loading={loading} className="w-full" />
      <Button label="A4/A5 form" icon="pi pi-file-pdf" text onClick={() => setFormDialogOpen(true)} disabled={!report} className="w-full"
        tooltip="Print or save at real paper size, with a printer picker" tooltipOptions={{ position: "top" }} />
    </>
  );

  // ----- RIGHT: only the report, and only it scrolls -----
  return (
    <ReportShell icon="pi pi-file-export" title="Financial Report"
      subtitle="Collections, expenses & net — printable in the official slip format." filters={filters}>
      <div className="rounded-xl border overflow-hidden" style={{ borderColor: "#e5e7eb", background: "#eef2f6" }}>
        <div className="overflow-y-auto" style={{ maxHeight: "calc(100vh - 10.5rem)" }}>
          {loading && slowLoad ? (
            <div className="flex items-center justify-center" style={{ minHeight: "60vh" }}>
              <ProgressLoader title={`Preparing the ${win.label} report…`} stages={REPORT_STAGES} expectedMs={expectedMs} done={!loading} />
            </div>
          ) : (
            <div className="mx-auto my-4 bg-white shadow-md" style={{ width: "210mm", maxWidth: "100%", padding: "14mm 12mm", boxSizing: "border-box", borderRadius: 6 }}>
              <ReportDocument report={report} expensesTotal={expensesTotal} settings={settings}
                periodType={win.type} periodLabel={win.label} generatedBy={preparedBy} compact />
            </div>
          )}
        </div>
      </div>

      {/* Hidden full-size copy for printing */}
      <div style={{ position: "absolute", left: "-99999px", top: 0, width: "190mm" }} aria-hidden>
        <div ref={printRef}>
          <ReportDocument report={report} expensesTotal={expensesTotal} settings={settings}
            periodType={win.type} periodLabel={win.label} generatedBy={preparedBy} />
        </div>
      </div>

      <PagePrintDialog visible={formDialogOpen} onHide={() => setFormDialogOpen(false)} defaultPageSize="A4"
        html={printRef.current?.innerHTML} filename={`Financial-Report-${(settings?.clinicName || "Hospital").replace(/[^\w-]+/g, "-")}-${startKey}_to_${endKey}.pdf`}
        title="Financial Report" />
    </ReportShell>
  );
};
