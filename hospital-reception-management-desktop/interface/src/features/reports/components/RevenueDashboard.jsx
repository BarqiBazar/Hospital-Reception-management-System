import { useState, useEffect, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { SelectButton } from "primereact/selectbutton";
import { useFeeReport } from "../hooks/useFeeReport";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { BrandedLoader } from "@/components";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { pkr, compact, toISODate, Tile, SectionHeader, barDataH, barOptsH } from "@/features/workspace/components/dashboardKit";

// ---- trend helpers: bucket the per-day series into day / week / month buckets ----
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parseYmd = (s) => { const [y, m, d] = `${s}`.split("-").map(Number); return new Date(y || 1970, (m || 1) - 1, d || 1); };
const dayLabel = (d) => `${`${d.getDate()}`.padStart(2, "0")} ${MON[d.getMonth()]}`;
const weekStart = (d) => { const x = new Date(d); const off = (x.getDay() + 6) % 7; x.setDate(x.getDate() - off); x.setHours(0, 0, 0, 0); return x; };

const bucketSeries = (series, grain) => {
  if (!Array.isArray(series) || !series.length) return [];
  if (grain === "day") return series.map((p) => { const d = parseYmd(p.date); return { key: p.date, label: dayLabel(d), revenue: Number(p.revenue) || 0, visits: Number(p.visits) || 0 }; });
  const m = new Map();
  for (const p of series) {
    const d = parseYmd(p.date);
    let key, label;
    if (grain === "month") { key = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, "0")}`; label = `${MON[d.getMonth()]} ${d.getFullYear()}`; }
    else { const w = weekStart(d); key = w.toISOString().slice(0, 10); label = dayLabel(w); }
    const b = m.get(key) || { key, label, revenue: 0, visits: 0 };
    b.revenue += Number(p.revenue) || 0; b.visits += Number(p.visits) || 0; m.set(key, b);
  }
  return [...m.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

const GRAINS = [
  { label: "Auto", value: "auto" },
  { label: "Day", value: "day" },
  { label: "Week", value: "week" },
  { label: "Month", value: "month" },
];

// First-of-this-month → today, so the dashboard opens on a period you can actually see a trend over.
const thisMonthRange = () => { const s = new Date(); s.setDate(1); s.setHours(0, 0, 0, 0); return [s, new Date()]; };

export const RevenueDashboard = () => {
  const { getFeeReport, isLoading } = useFeeReport();
  const [range, setRange] = useState(thisMonthRange);   // the currently APPLIED range (drives live refresh)
  const [grain, setGrain] = useState("auto");           // trend granularity: auto | day | week | month
  const [report, setReport] = useState(null);

  const load = async (r = range) => {
    const start = r?.[0] || new Date();
    const end = r?.[1] || start;
    setRange([start, end]);
    setReport(null);
    setReport(await getFeeReport(toISODate(start), toISODate(end)));
  };

  useEffect(() => { load(range); /* eslint-disable-next-line */ }, []);

  // Live refresh: re-pull the CURRENTLY APPLIED range whenever a fee is recorded on any desk.
  useLiveRefresh(["transactions", "expenses"], () => load(range));

  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const byOpd = report?.byOpd || [];
  const byCategory = report?.byCategory || [];
  const byReceptionist = report?.byReceptionist || [];

  // Range span → sensible default granularity (day for ≤1 month, week up to a quarter, month beyond).
  const win = report?.window;
  const spanDays = win ? Math.max(1, Math.round((new Date(win.endDate) - new Date(win.startDate)) / 86400000) + 1) : 1;
  const autoGrain = spanDays <= 31 ? "day" : spanDays <= 92 ? "week" : "month";
  const effGrain = grain === "auto" ? autoGrain : grain;
  const periodLabel = win ? `${dayLabel(new Date(win.startDate))} – ${dayLabel(new Date(win.endDate))}` : "";

  const trend = useMemo(() => bucketSeries(report?.series, effGrain), [report?.series, effGrain]);
  const trendData = useMemo(() => ({
    labels: trend.map((b) => b.label),
    datasets: [{
      label: "Revenue", data: trend.map((b) => b.revenue), _visits: trend.map((b) => b.visits),
      borderColor: "#2563eb", backgroundColor: effGrain === "day" ? "#2563eb1f" : "#2563eb",
      borderWidth: effGrain === "day" ? 2.5 : 0, tension: 0.35, fill: effGrain === "day",
      pointBackgroundColor: "#fff", pointBorderColor: "#2563eb", pointBorderWidth: 2, pointRadius: 3, pointHoverRadius: 5,
      borderRadius: 6, maxBarThickness: 46, minBarLength: 2,
    }],
  }), [trend, effGrain]);
  const trendOpts = {
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => { const v = c.dataset._visits?.[c.dataIndex]; return `${pkr(c.raw)}${v != null ? ` · ${v} visit${v === 1 ? "" : "s"}` : ""}`; } } },
    },
    scales: {
      x: { grid: { display: false }, ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: true } },
      y: { beginAtZero: true, ticks: { callback: (v) => compact(v), font: { size: 11 } }, grid: { color: "#eef2f7" } },
    },
  };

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
          {periodLabel ? <span className="text-xs text-gray-400 ml-1">{periodLabel}</span> : null}
        </div>
        <div className="ml-auto">
          <DateRangeFilter initialStart={range[0]} initialEnd={range[1]} initialMode="range" onApply={(s, e) => load([s, e])} loading={isLoading} />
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

          {/* Revenue trend over the selected period (bucketed by day / week / month) */}
          <div className="card p-4">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <i className="pi pi-chart-bar" style={{ color: "#2563eb" }} />
              <span className="font-semibold">Revenue Trend</span>
              <span className="text-xs text-gray-400">
                {periodLabel}{grain === "auto" ? ` · by ${effGrain}` : ""}
              </span>
              <div className="ml-auto">
                <SelectButton value={grain} options={GRAINS} onChange={(e) => e.value && setGrain(e.value)} allowEmpty={false} />
              </div>
            </div>
            <div style={{ height: 280 }}>
              {trend.length
                ? <Chart type={effGrain === "day" ? "line" : "bar"} data={trendData} options={trendOpts} style={{ height: "100%" }} />
                : <div className="h-full flex items-center justify-center text-gray-400 text-sm">No revenue in this period.</div>}
            </div>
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
