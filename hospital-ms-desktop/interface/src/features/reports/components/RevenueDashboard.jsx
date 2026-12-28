import { useState, useEffect, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { useNavigate } from "react-router-dom";
import { useFeeReport } from "../hooks/useFeeReport";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useSettings } from "@/hooks/useSettings";
import { BrandedLoader } from "@/components";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { pkr, compact, toISODate, Tile, SectionHeader, barDataH, barOptsH } from "@/features/workspace/components/dashboardKit";
import { claimApi } from "@/features/healthcard/api/claimApi";

// ---- trend helpers: bucket the per-day series into day / week / month buckets ----
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parseYmd = (s) => { const [y, m, d] = `${s}`.split("-").map(Number); return new Date(y || 1970, (m || 1) - 1, d || 1); };
// Guarded: an unparseable date must not render as "NaN undefined" on a screen an accountant reads.
const dayLabel = (d) => (d instanceof Date && !Number.isNaN(d.getTime())
  ? `${`${d.getDate()}`.padStart(2, "0")} ${MON[d.getMonth()]}`
  : "");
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
  const navigate = useNavigate();
  const [range, setRange] = useState(thisMonthRange);   // the currently APPLIED range (drives live refresh)
  const [grain, setGrain] = useState("auto");           // trend granularity: auto | day | week | month
  const [report, setReport] = useState(null);
  // What the card schemes owe right now, and what the hospital owes back to patients.
  const [claims, setClaims] = useState(null);

  // Whether the money tiles appear at all — a Super Admin/MS configuration choice (System Config →
  // Dashboard Money Tiles), not a per-browser toggle: this screen can be glanced at by whoever is
  // nearby. Off by default until explicitly turned on. See FinancialVisibilityPanel.jsx.
  const { settings } = useSettings();
  const showFinancials = !!settings?.showFinancialFigures;

  const load = async (r = range) => {
    const start = r?.[0] || new Date();
    const end = r?.[1] || start;
    setRange([start, end]);
    setReport(null);
    setReport(await getFeeReport(toISODate(start), toISODate(end)));
    // Card-scheme money is a position, not a period: what is owed is owed today regardless of the
    // range on screen, so it is fetched whole rather than sliced by the date filter.
    try { setClaims(await claimApi.summary()); } catch { setClaims(null); }
  };

  useEffect(() => { load(range); /* eslint-disable-next-line */ }, []);

  // Live refresh: re-pull the CURRENTLY APPLIED range whenever a fee is recorded on any desk.
  useLiveRefresh(["transactions", "expenses", "claims"], () => load(range));

  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const byOpd = report?.byOpd || [];
  const byCategory = report?.byCategory || [];
  const byReceptionist = report?.byReceptionist || [];

  // Range span → sensible default granularity (day for ≤1 month, week up to a quarter, month beyond).
  /*
   * THE PERIOD COMES FROM THE RANGE THIS SCREEN ASKED FOR, not from the server's echo of it.
   *
   * It used to read `report.window`, which is absent whenever the request fails — and the failure
   * shape's `window: {}` passed the truthiness guard, so the header printed
   * "NaN undefined – NaN undefined". The dates the user picked are already here and always valid, so
   * the label never depends on a reply arriving.
   */
  const win = report?.window;
  const from = new Date(win?.startDate ?? range?.[0] ?? new Date());
  const to = new Date(win?.endDate ?? range?.[1] ?? new Date());
  const validSpan = !Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime());
  const spanDays = validSpan ? Math.max(1, Math.round((to - from) / 86400000) + 1) : 1;
  const autoGrain = spanDays <= 31 ? "day" : spanDays <= 92 ? "week" : "month";
  const effGrain = grain === "auto" ? autoGrain : grain;
  const periodLabel = validSpan ? `${dayLabel(from)} – ${dayLabel(to)}` : "";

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
  /**
   * PATIENT ARRIVALS — the same buckets, counting people.
   *
   * Costs nothing: the fee report's series already carries `visits` per day, so this is the data
   * already on screen asked a different question. It is a SECOND CHART rather than a second axis on
   * the revenue one — two measures of different scale on one pair of axes make their crossings look
   * meaningful when they are an artifact of the scales.
   */
  const arrivalsData = useMemo(() => {
    const peak = Math.max(0, ...trend.map((b) => b.visits));
    return {
      labels: trend.map((b) => b.label),
      datasets: [{
        label: "Visits", data: trend.map((b) => b.visits),
        borderColor: "#7c3aed", backgroundColor: effGrain === "day" ? "#7c3aed1f" : "#7c3aed",
        borderWidth: effGrain === "day" ? 2.5 : 0, tension: 0.35, fill: effGrain === "day",
        pointBackgroundColor: "#fff", pointBorderColor: "#7c3aed", pointBorderWidth: 2,
        // The busiest bucket is the thing being looked for, so it is the one that is marked.
        pointRadius: trend.map((b) => (b.visits === peak && peak > 0 ? 6 : 3)),
        pointHoverRadius: 6, borderRadius: 6, maxBarThickness: 46, minBarLength: 2,
      }],
    };
  }, [trend, effGrain]);
  const arrivalsOpts = {
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => ` ${c.raw} visit${c.raw === 1 ? "" : "s"}` } },
    },
    scales: {
      x: { grid: { display: false }, ticks: { font: { size: 11 }, maxRotation: 0, autoSkip: true } },
      y: { beginAtZero: true, ticks: { font: { size: 11 } }, grid: { color: "#eef2f7" } },
    },
  };
  const arrivals = useMemo(() => {
    const visits = trend.map((b) => b.visits);
    const total = visits.reduce((a, b) => a + b, 0);
    const peak = Math.max(0, ...visits);
    return { total, peak, peakLabel: trend[visits.indexOf(peak)]?.label || "", avg: trend.length ? Math.round((total / trend.length) * 10) / 10 : 0 };
  }, [trend]);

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
          {/* A REPORT THAT NEVER ARRIVED MUST NOT READ AS A QUIET DAY.
              The failure shape is all zeros, so without this the accountant sees "Rs 0 collected ·
              0 visits" and has no way to tell a broken load from a hospital that took no money. */}
          {report.failed && (
            <div className="card p-3 flex flex-wrap items-center gap-2" style={{ borderLeft: "4px solid #b91c1c", background: "#fef2f2" }}>
              <i className="pi pi-exclamation-triangle" style={{ color: "#b91c1c" }} />
              <div className="text-sm min-w-0">
                <b style={{ color: "#b91c1c" }}>These figures could not be loaded.</b>
                <span className="text-gray-600"> The zeros below are not takings — the server did not answer. Check the connection to the hospital server and try again.</span>
              </div>
              <Button label="Retry" icon="pi pi-refresh" size="small" outlined className="ml-auto shrink-0"
                onClick={() => load(range)} loading={isLoading} />
            </div>
          )}

          {/* KPI cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 auto-rows-fr">
            {showFinancials && (
              <>
                <Tile label="Revenue (collected)" value={pkr(t.revenue)} sub="cash + digital" tone="#16a34a" icon="pi pi-wallet" />
                <Tile label="Cash" value={pkr(t.cash)} tone="#2563eb" icon="pi pi-money-bill" />
                <Tile label="Digital / Bank" value={pkr(t.digital)} tone="#06b6d4" icon="pi pi-credit-card" />
                <Tile label="Health Card" value={pkr(t.program)} tone="#f59e0b" icon="pi pi-id-card" />
              </>
            )}
            <Tile label="Visits" value={t.visits} tone="#a855f7" icon="pi pi-users" />
          </div>

          {/* CARD-SCHEME POSITION — money outside the drawer. Revenue above is what was collected;
              this is what is still owed, and what is owed back. Deliberately its own strip so neither
              number can be mistaken for takings. Every tile here is a money figure, so the whole
              section follows the same show/hide setting as the KPI cards above. */}
          {showFinancials && claims && (claims.outstanding > 0 || claims.awaiting > 0 || claims.refundsDue > 0) && (
            <div className="card p-4">
              <div className="flex flex-wrap items-center gap-2 mb-3">
                <i className="pi pi-id-card" style={{ color: "#0369a1" }} />
                <span className="font-semibold">Card Scheme Position</span>
                <span className="text-xs text-gray-400">money outside the drawer · not affected by the date filter</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 auto-rows-fr">
                <Tile label="To submit" value={pkr(claims.outstanding)} sub={`${claims.countByStatus?.pending || 0} claim(s)`} tone="#b45309" icon="pi pi-inbox" />
                <Tile label="Awaiting payment" value={pkr(claims.awaiting)} sub={`${claims.countByStatus?.submitted || 0} claim(s)`} tone="#0369a1" icon="pi pi-clock" />
                <Tile label="Refunds due to patients" value={pkr(claims.refundsDue)} sub={`${claims.countByStatus?.refund_due || 0} patient(s)`} tone="#b91c1c" icon="pi pi-replay" />
                <Tile label="Recovered" value={pkr(claims.byStatus?.settled)} sub={`${claims.countByStatus?.settled || 0} settled`} tone="#16a34a" icon="pi pi-check-circle" />
              </div>
            </div>
          )}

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

          {/* Patient arrivals over the same period — people, not money. */}
          <div className="card p-4">
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <i className="pi pi-users" style={{ color: "#7c3aed" }} />
              <span className="font-semibold">Patient Arrivals</span>
              <span className="text-xs text-gray-400">
                {periodLabel}{grain === "auto" ? ` · by ${effGrain}` : ""} · {compact(arrivals.total)} visits
              </span>
              <Button label="Patient Flow" icon="pi pi-external-link" size="small" text className="ml-auto"
                onClick={() => navigate("/patient-flow")} />
            </div>
            <div style={{ height: 240 }}>
              {trend.length
                ? <Chart type={effGrain === "day" ? "line" : "bar"} data={arrivalsData} options={arrivalsOpts} style={{ height: "100%" }} />
                : <div className="h-full flex items-center justify-center text-gray-400 text-sm">No visits in this period.</div>}
            </div>
            {trend.length ? (
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[11px] text-gray-500 mt-2 pt-2" style={{ borderTop: "1px dashed #e5e7eb" }}>
                <span><b style={{ color: "#7c3aed" }}>Peak {arrivals.peak} visits</b>{arrivals.peakLabel ? ` · ${arrivals.peakLabel}` : ""}</span>
                <span><b className="text-gray-700">{arrivals.avg}</b> per {effGrain}</span>
                <span>{compact(arrivals.total)} visits over {trend.length} {effGrain}(s)</span>
              </div>
            ) : null}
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
