import { useEffect, useMemo, useState } from "react";
import { Card } from "primereact/card";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";
import { useReports } from "../../reports/hooks/useReports";
import { useStaff } from "../../staff/hooks/useStaff";
import { ReportShell, FilterField } from "../shared/ReportShell";

import { SalesByCategory, SalesByCustomer, SalesByProduct } from "./components/Breakdowns";
import { KpiStrip } from "./components/KpiStrip";
import { PeakSalesDays, PeakSalesHours } from "./components/Peaks";

const fmtPKT = (iso) => iso ? new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi", year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: true,
}).format(new Date(iso)) : "";
const normalize = (d) => { if (!d) return d; const c = new Date(d); c.setSeconds(0, 0); return c; };

export function SalesSummaryPage() {
  const { isLoading, getSalesSummary } = useReports();
  const { getAllRegisteredUsers } = useStaff();

  const [staffMembers, setStaffMembers] = useState([]);
  const [createdBy, setCreatedBy] = useState(null);
  const [range, setRange] = useState(() => { const t = new Date(); const p = new Date(); p.setDate(t.getDate() - 15); return [p, t]; });
  const [params, setParams] = useState(null);
  const [report, setReport] = useState(null);

  useEffect(() => {
    (async () => {
      const r = await getAllRegisteredUsers();
      setStaffMembers(Array.isArray(r) ? r : []);
      const today = new Date(); const past15 = new Date(); past15.setDate(today.getDate() - 15);
      const p = { startDate: past15.toISOString(), endDate: today.toISOString() };
      setParams(p);
      getSalesSummary(p).then((d) => setReport(d || null));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const staffOptions = useMemo(() => (staffMembers || []).map((s) => ({ label: s.name || s.username || s._id, value: s._id })), [staffMembers]);

  const run = async () => {
    const [rawStart, rawEnd] = Array.isArray(range) ? range : [null, null];
    const p = {
      createdBy: createdBy || undefined,
      startDate: rawStart ? normalize(rawStart).toISOString() : undefined,
      endDate: rawEnd ? normalize(rawEnd).toISOString() : undefined,
    };
    setParams(p);
    setReport(await getSalesSummary(p) || null);
  };
  const clear = () => { setCreatedBy(null); setRange(null); setParams(null); setReport(null); };

  const kpis = report?.keyMetrics;
  const breakdowns = report?.breakdowns || {};
  const perf = report?.performanceIndicators || {};
  const header = report?.header;

  // ----- LEFT: filters -----
  const filters = (
    <>
      <FilterField label="Staff (optional)">
        <Dropdown value={createdBy} options={staffOptions} onChange={(e) => setCreatedBy(e.value)} placeholder="Any staff" className="w-full" showClear filter />
      </FilterField>
      <FilterField label="Date & time range">
        <Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" showTime hourFormat="12" showIcon placeholder="Pick a range" className="w-full" stepMinute={1} readOnlyInput />
      </FilterField>
      {params?.startDate && (
        <div className="rounded-lg p-2 text-[11px]" style={{ background: "#eff6ff", color: "#1e40af" }}>
          <div className="font-semibold">{fmtPKT(params.startDate)}</div>
          <div>→ {fmtPKT(params.endDate)}</div>
        </div>
      )}
      <div className="flex gap-2">
        <Button label="Run" icon="pi pi-chart-bar" onClick={run} loading={isLoading} className="flex-1" />
        <Button icon="pi pi-times" outlined severity="secondary" onClick={clear} disabled={isLoading} tooltip="Clear" tooltipOptions={{ position: "top" }} />
      </div>
    </>
  );

  // ----- REPORT (hidden by default): detailed breakdowns + peaks -----
  const reportPanel = (
    <div className="space-y-3">
      {header && (
        <Card className="p-3">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div><div className="text-gray-500 text-xs">Business</div><div className="font-medium">{header.businessName}</div></div>
            <div><div className="text-gray-500 text-xs">Date range</div><div className="font-medium">{header.dateRange}</div></div>
          </div>
        </Card>
      )}
      {(perf?.peakSalesHours?.length || perf?.peakSalesDays?.length) ? (
        <div className="space-y-3">
          <PeakSalesHours data={perf?.peakSalesHours || []} />
          <PeakSalesDays data={perf?.peakSalesDays || []} />
        </div>
      ) : null}
      <Card className="p-3"><div className="text-sm font-semibold mb-2">Sales by Product/Service</div><SalesByProduct rows={breakdowns?.byProduct || []} /></Card>
      <Card className="p-3"><div className="text-sm font-semibold mb-2">Sales by Category</div><SalesByCategory rows={breakdowns?.byCategory || []} /></Card>
      <Card className="p-3"><div className="text-sm font-semibold mb-2">Sales by Customer Segment</div><SalesByCustomer rows={breakdowns?.byCustomer || []} /></Card>
    </div>
  );

  return (
    <ReportShell icon="pi pi-file" title="Sales Summary"
      subtitle="Revenue KPIs & breakdowns" filters={filters}
      report={reportPanel} reportLabel="details" defaultShowReport={false}>
      {/* WORK: headline KPIs (always visible) */}
      {kpis ? <KpiStrip metrics={kpis} /> : (
        <div className="card p-8 text-center text-gray-400">{isLoading ? "Loading…" : "Run a report to see the summary."}</div>
      )}
    </ReportShell>
  );
}
