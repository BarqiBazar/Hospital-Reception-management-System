import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { useLedger } from "@/features/reports/hooks/useLedger";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { BrandedLoader } from "@/components";
import {
  pkr, compact, toISODate, Tile, SectionHeader, QuickActions,
  barDataH, barOptsH, lineData, lineOpts, doughnutData, doughnutOpts, Delta, LegendRow,
} from "./dashboardKit";

/** A breakdown row: horizontal bar (2/3) + a table with visits, total and share (1/3). */
const BreakdownRow = ({ icon = "pi pi-chart-bar", title, rows = [], nameHeader = "Name", empty = "No collections yet today." }) => {
  const total = rows.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const shareBody = (r) => {
    const pct = total ? Math.round((r.total / total) * 100) : 0;
    return (
      <div className="flex items-center gap-2" style={{ minWidth: 96 }}>
        <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#2563eb" }} /></div>
        <span className="text-xs text-gray-500 w-8 text-right">{pct}%</span>
      </div>
    );
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
      <div className="card p-4 xl:col-span-2 flex flex-col">
        <SectionHeader icon={icon} title={title} hint={rows.length ? `${rows.length} · ${pkr(total)}` : ""} />
        <div className="flex-1 flex items-center" style={{ minHeight: 230 }}>
          {rows.length
            ? <div style={{ height: Math.max(210, rows.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(rows)} options={barOptsH} style={{ height: "100%" }} /></div>
            : <div className="w-full text-center text-gray-400 text-sm">{empty}</div>}
        </div>
      </div>
      <div className="card p-4 xl:col-span-1 flex flex-col">
        <SectionHeader icon="pi pi-list" title="Breakdown" hint={total ? pkr(total) : ""} />
        <div className="flex-1">
          <DataTable value={rows} size="small" stripedRows emptyMessage={empty}>
            <Column field="name" header={nameHeader} />
            <Column field="count" header="Visits" style={{ width: "5rem" }} />
            <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} />
            <Column header="Share" body={shareBody} />
          </DataTable>
        </div>
      </div>
    </div>
  );
};

/**
 * Shared role home (Accountant): primary actions, today's KPIs with a day-over-day delta, a 7-day
 * revenue trend, the payment mix, and TWO breakdowns — by OPD desk (visits are shown so free desks
 * like Emergency are visible) and by receptionist.
 */
export const OverviewWorkspace = ({ quickActions = [], dimension = "byReceptionist", breakdownTitle = "Today" }) => {
  const { getFeeReport } = useFeeReport();
  const { getSummary } = useLedger();
  const navigate = useNavigate();
  const [report, setReport] = useState(null);
  const [trend, setTrend] = useState(null);
  const [dues, setDues] = useState({ totalOutstanding: 0, owingCount: 0 });
  const [ready, setReady] = useState(false);

  const loadAll = async () => {
    const today = new Date();
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(today); d.setDate(today.getDate() - (6 - i)); return d; });
    const [rep, ...daily] = await Promise.all([
      getFeeReport(toISODate(today), toISODate(today)),
      ...days.map((d) => getFeeReport(toISODate(d), toISODate(d)).catch(() => null)),
    ]);
    setReport(rep);
    setTrend({
      labels: days.map((d) => d.toLocaleDateString("en-PK", { weekday: "short", day: "2-digit" })),
      revenue: daily.map((r) => r?.totals?.revenue || 0),
      visits: daily.map((r) => r?.totals?.visits || 0),
    });
    setReady(true);
  };
  const loadDues = async () => { const s = await getSummary(); setDues({ totalOutstanding: s?.totalOutstanding || 0, owingCount: s?.owingCount || 0 }); };
  useEffect(() => { loadAll(); loadDues(); /* eslint-disable-next-line */ }, []);
  useLiveRefresh(["transactions", "expenses", "closings", "ledger"], () => { loadAll(); loadDues(); });

  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const avg = t.visits ? t.revenue / t.visits : 0;
  const yesterdayRev = trend?.revenue?.[5] ?? 0;
  const collected = (Number(t.cash) || 0) + (Number(t.digital) || 0);

  return (
    <div className="w-full space-y-4">
      <QuickActions actions={quickActions} />

      {!ready ? (
        <div className="card p-6"><BrandedLoader label="Loading today's summary…" /></div>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 auto-rows-fr">
            <Tile label="Revenue (collected)" value={pkr(t.revenue)} tone="#16a34a" icon="pi pi-wallet" hint={<Delta current={t.revenue} previous={yesterdayRev} />} />
            <Tile label="Cash" value={pkr(t.cash)} tone="#2563eb" icon="pi pi-money-bill" hint={`${collected ? Math.round((t.cash / collected) * 100) : 0}% of collected`} />
            <Tile label="Digital / Bank" value={pkr(t.digital)} tone="#06b6d4" icon="pi pi-credit-card" hint={`${collected ? Math.round((t.digital / collected) * 100) : 0}% of collected`} />
            <Tile label="Health Card" value={pkr(t.program)} tone="#f59e0b" icon="pi pi-id-card" hint="program-paid" />
            <Tile label="Visits" value={t.visits} tone="#a855f7" icon="pi pi-users" />
            <Tile label="Employee dues" value={pkr(dues.totalOutstanding)} tone="#dc2626" icon="pi pi-book" hint={dues.owingCount ? `${dues.owingCount} owing · open ledger` : "all clear"} onClick={() => navigate("/ledger")} />
          </div>

          {/* Trend + payment mix */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-line" title="Revenue — last 7 days" hint={trend ? `${compact(trend.revenue.reduce((a, b) => a + b, 0))} total` : ""} />
              <div className="flex-1" style={{ minHeight: 230 }}>
                <Chart type="line" data={lineData(trend.labels, trend.revenue)} options={lineOpts} style={{ height: "100%" }} />
              </div>
              <div className="flex justify-between text-[11px] text-gray-400 mt-2">
                <span>Peak {pkr(Math.max(...trend.revenue))}</span>
                <span>{trend.visits.reduce((a, b) => a + b, 0)} visits over 7 days</span>
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-chart-pie" title="Payment mix" hint="today" />
              <div className="relative mx-auto" style={{ height: 170, width: 170 }}>
                <Chart type="doughnut" data={doughnutData(["Cash", "Digital", "Health Card"], [t.cash, t.digital, t.program], ["#2563eb", "#06b6d4", "#f59e0b"])} options={doughnutOpts(true)} style={{ height: "100%" }} />
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="text-lg font-extrabold">{pkr(t.revenue)}</div>
                  <div className="text-[11px] text-gray-400">collected</div>
                </div>
              </div>
              <div className="space-y-1.5 mt-3">
                <LegendRow color="#2563eb" label="Cash" value={t.cash} total={t.revenue + t.program} />
                <LegendRow color="#06b6d4" label="Digital / Bank" value={t.digital} total={t.revenue + t.program} />
                <LegendRow color="#f59e0b" label="Health Card" value={t.program} total={t.revenue + t.program} />
              </div>
            </div>
          </div>

          {/* By OPD desk (free desks show their visit count) */}
          <BreakdownRow icon="pi pi-building" title="Today's revenue by OPD Desk" rows={report?.byDesk || []} nameHeader="OPD Desk" />

          {/* By receptionist (accountant reconciliation) */}
          <BreakdownRow icon="pi pi-users" title={breakdownTitle} rows={report?.[dimension] || []} nameHeader="Receptionist" />
        </>
      )}
    </div>
  );
};
