import { useState, useEffect, useMemo } from "react";
import { Calendar } from "primereact/calendar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Chart } from "primereact/chart";
import { useFeeReport } from "../hooks/useFeeReport";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { BrandedLoader } from "@/components";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { pkr, toISODate, Tile, SectionHeader, barDataH, barOptsH } from "@/features/workspace/components/dashboardKit";

export const RevenueDashboard = () => {
  const { getFeeReport, isLoading } = useFeeReport();
  const [range, setRange] = useState([new Date(), new Date()]);
  const [report, setReport] = useState(null);

  const load = async (r = range) => {
    const start = r?.[0] || new Date();
    const end = r?.[1] || start;
    setReport(null);
    setReport(await getFeeReport(toISODate(start), toISODate(end)));
  };

  useEffect(() => { load([new Date(), new Date()]); /* eslint-disable-next-line */ }, []);

  // Live refresh: re-pull the current range whenever a fee is recorded on any desk.
  useLiveRefresh(["transactions", "expenses"], () => load());

  const preset = (kind) => {
    const now = new Date();
    let start = new Date();
    if (kind === "today") start = now;
    else if (kind === "7d") { start = new Date(); start.setDate(now.getDate() - 6); }
    else if (kind === "month") start = new Date(now.getFullYear(), now.getMonth(), 1);
    const r = [start, now];
    setRange(r);
    load(r);
  };

  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const byOpd = report?.byOpd || [];
  const byCategory = report?.byCategory || [];
  const byReceptionist = report?.byReceptionist || [];

  const mixData = useMemo(() => ({
    labels: ["Cash", "Digital / Bank", "Health Card"],
    datasets: [{ data: [t.cash, t.digital, t.program], backgroundColor: ["#2563eb", "#06b6d4", "#f59e0b"], borderWidth: 0, hoverOffset: 6 }],
  }), [t.cash, t.digital, t.program]);
  const mixOpts = {
    cutout: "62%", maintainAspectRatio: false,
    plugins: { legend: { position: "bottom", labels: { usePointStyle: true, padding: 16 } }, tooltip: { callbacks: { label: (c) => `${c.label}: ${pkr(c.raw)}` } } },
  };

  const recTotal = byReceptionist.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const shareBody = (r) => {
    const pct = recTotal ? Math.round((r.total / recTotal) * 100) : 0;
    return (
      <div className="flex items-center gap-2" style={{ minWidth: 110 }}>
        <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#2563eb" }} /></div>
        <span className="text-xs text-gray-500 w-8 text-right">{pct}%</span>
      </div>
    );
  };

  const chartBox = (rows, empty) => (
    <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
      {rows.length
        ? <div style={{ height: Math.max(220, rows.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(rows)} options={barOptsH} style={{ height: "100%" }} /></div>
        : <div className="w-full text-center text-gray-400 text-sm">{empty}</div>}
    </div>
  );

  return (
    <div className="w-full space-y-4">
      {/* Header + date filter */}
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <i className="pi pi-chart-line" style={{ color: "#2563eb", fontSize: "1.2rem" }} />
          <span className="text-xl font-bold">Revenue Dashboard</span>
        </div>
        <div className="ml-auto">
          <DateRangeFilter onApply={(s, e) => load([s, e])} loading={isLoading} />
        </div>
      </div>

      {!report ? (
        <div className="card p-6"><BrandedLoader label="Loading revenue…" /></div>
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            <Tile label="Revenue (collected)" value={pkr(t.revenue)} sub="cash + digital" tone="#16a34a" icon="pi pi-wallet" />
            <Tile label="Cash" value={pkr(t.cash)} tone="#2563eb" icon="pi pi-money-bill" />
            <Tile label="Digital / Bank" value={pkr(t.digital)} tone="#06b6d4" icon="pi pi-credit-card" />
            <Tile label="Health Card" value={pkr(t.program)} tone="#f59e0b" icon="pi pi-id-card" />
            <Tile label="Visits" value={t.visits} tone="#a855f7" icon="pi pi-users" />
          </div>

          {/* Row 1 — Revenue by OPD (2/3) + Payment mix (1/3) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-building" title="Revenue by OPD" hint={byOpd.length ? `${byOpd.length} OPDs` : ""} />
              {chartBox(byOpd, "No OPD revenue in this range.")}
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-chart-pie" title="Payment Mix" hint={pkr(t.revenue + t.program)} />
              <div className="flex-1 flex items-center justify-center" style={{ minHeight: 240 }}>
                {(t.cash + t.digital + t.program) > 0
                  ? <div style={{ height: 240, width: "100%" }}><Chart type="doughnut" data={mixData} options={mixOpts} style={{ height: "100%" }} /></div>
                  : <div className="text-gray-400 text-sm">No collections in this range.</div>}
              </div>
            </div>
          </div>

          {/* Row 2 — Revenue by Category (2/3) + Top receptionists (1/3) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-tags" title="Revenue by Category" />
              {chartBox(byCategory, "No category revenue in this range.")}
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-users" title="Top Receptionists" hint={byReceptionist.length ? `${byReceptionist.length}` : ""} />
              <div className="flex-1">
                <DataTable value={byReceptionist} size="small" stripedRows emptyMessage="No receptionist activity">
                  <Column field="name" header="Receptionist" />
                  <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} style={{ width: "8rem" }} />
                  <Column header="Share" body={shareBody} />
                </DataTable>
              </div>
            </div>
          </div>

          {/* Full-width receptionist detail */}
          <div className="card p-4">
            <SectionHeader icon="pi pi-list" title="Receptionist Breakdown (detail)" hint={`${t.visits} visits`} />
            <DataTable value={byReceptionist} size="small" stripedRows showGridlines emptyMessage="No data">
              <Column field="name" header="Receptionist" />
              <Column field="count" header="Visits" />
              <Column header="Cash" body={(r) => pkr(r.cash)} />
              <Column header="Digital" body={(r) => pkr(r.digital)} />
              <Column header="Health Card" body={(r) => pkr(r.program)} />
              <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} />
            </DataTable>
          </div>
        </>
      )}
    </div>
  );
};
