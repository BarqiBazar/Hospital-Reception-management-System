import { useState, useEffect, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { BrandedLoader } from "@/components";
import { pkr, toISODate, Tile, SectionHeader, QuickActions, barDataH, barOptsH } from "./dashboardKit";

/**
 * Shared role home (Accountant / Super Admin): primary actions, today's KPIs, and a breakdown chart +
 * table in the standard 2:1 equal-height grid. `dimension` selects the breakdown (byOpd | byReceptionist).
 */
export const OverviewWorkspace = ({ quickActions = [], dimension = "byCategory", breakdownTitle = "Today" }) => {
  const { getFeeReport } = useFeeReport();
  const [report, setReport] = useState(null);

  useEffect(() => {
    (async () => { setReport(await getFeeReport(toISODate(new Date()), toISODate(new Date()))); })();
    // eslint-disable-next-line
  }, []);

  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const dim = report?.[dimension] || [];
  const dimTotal = dim.reduce((s, d) => s + (Number(d.total) || 0), 0);

  const shareBody = (r) => {
    const pct = dimTotal ? Math.round((r.total / dimTotal) * 100) : 0;
    return (
      <div className="flex items-center gap-2" style={{ minWidth: 110 }}>
        <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#2563eb" }} /></div>
        <span className="text-xs text-gray-500 w-8 text-right">{pct}%</span>
      </div>
    );
  };

  return (
    <div className="w-full space-y-4">
      <QuickActions actions={quickActions} />

      {!report ? (
        <div className="card p-6"><BrandedLoader label="Loading today's summary…" /></div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            <Tile label="Revenue (collected)" value={pkr(t.revenue)} tone="#16a34a" icon="pi pi-wallet" />
            <Tile label="Cash" value={pkr(t.cash)} tone="#2563eb" icon="pi pi-money-bill" />
            <Tile label="Digital" value={pkr(t.digital)} tone="#06b6d4" icon="pi pi-credit-card" />
            <Tile label="Health Card" value={pkr(t.program)} tone="#f59e0b" icon="pi pi-id-card" />
            <Tile label="Visits" value={t.visits} tone="#a855f7" icon="pi pi-users" />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title={breakdownTitle} hint={dim.length ? `${dim.length} entries` : ""} />
              <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
                {dim.length
                  ? <div style={{ height: Math.max(220, dim.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(dim)} options={barOptsH} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No collections yet today.</div>}
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-list" title="Breakdown" hint={dimTotal ? pkr(dimTotal) : ""} />
              <div className="flex-1">
                <DataTable value={dim} size="small" stripedRows emptyMessage="No collections yet today">
                  <Column field="name" header="Name" />
                  <Column field="count" header="Visits" style={{ width: "5rem" }} />
                  <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} />
                  <Column header="Share" body={shareBody} />
                </DataTable>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
