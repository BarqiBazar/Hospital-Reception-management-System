import { useContext, useEffect, useState } from "react";
import { Chart } from "primereact/chart";
import { Tile, SectionHeader, pkr, PALETTE } from "@/features/workspace/components/dashboardKit";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useSettings } from "@/hooks/useSettings";

const GRANULARITIES = [
  { key: "daily", label: "Day" },
  { key: "monthly", label: "Month" },
  { key: "yearly", label: "Year" },
];

const trendChart = (trend) => ({
  data: {
    labels: trend.map((t) => t.label),
    datasets: [
      { label: "Stock In", data: trend.map((t) => t.stockIn), backgroundColor: "#16a34a", borderRadius: 4, maxBarThickness: 24 },
      { label: "Stock Out", data: trend.map((t) => t.stockOut), backgroundColor: "#ef4444", borderRadius: 4, maxBarThickness: 24 },
    ],
  },
  options: {
    maintainAspectRatio: false,
    plugins: { legend: { position: "bottom", labels: { boxWidth: 10, usePointStyle: true } } },
    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" } } },
  },
});

// Horizontal bar: remaining stock per medicine, colored red (out) / amber (low), with the reorder
// threshold in the tooltip so the chart still reads correctly without a second overlapping bar.
const lowStockChart = (items) => ({
  data: {
    labels: items.map((i) => i.name),
    datasets: [{
      label: "Remaining",
      data: items.map((i) => i.remaining),
      backgroundColor: items.map((i) => (i.status === "out" ? "#ef4444" : "#f59e0b")),
      borderRadius: 4,
      maxBarThickness: 22,
    }],
  },
  options: {
    indexAxis: "y",
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx) => `Remaining ${ctx.parsed.x} (reorder at ${items[ctx.dataIndex].threshold})` } },
    },
    scales: { x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" } }, y: { grid: { display: false } } },
  },
});

const topMedicinesChart = (topMedicines) => ({
  data: {
    labels: topMedicines.map((m) => m.name),
    datasets: [{
      label: "Units dispensed",
      data: topMedicines.map((m) => m.units),
      backgroundColor: topMedicines.map((_, i) => PALETTE[i % PALETTE.length]),
      borderRadius: 4,
      maxBarThickness: 22,
    }],
  },
  options: {
    indexAxis: "y",
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" } }, y: { grid: { display: false } } },
  },
});

/** The Pharmacy "home page": KPIs, a stock in/out trend chart (day/month/year), and the top-dispensed medicines. */
export const DashboardPanel = () => {
  const { getDashboard, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { settings } = useSettings();
  const [granularity, setGranularity] = useState("daily");
  const [data, setData] = useState(null);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const load = async (g) => {
    try {
      const r = await getDashboard({ granularity: g });
      setData(r);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the dashboard", life: 4000 });
    }
  };
  useEffect(() => { load(granularity); }, [granularity]); // eslint-disable-line react-hooks/exhaustive-deps

  const kpis = data?.kpis || { remainingPacks: 0, lowStockCount: 0, dispensesToday: 0, revenueToday: 0, outstandingDue: 0 };
  const hospitalType = data?.hospitalType || "government";
  const chart = trendChart(data?.trend || []);
  const lowStockItems = data?.lowStockItems || [];
  const topMedicines = data?.topMedicines || [];
  const lowChart = lowStockChart(lowStockItems);
  const topChart = topMedicinesChart(topMedicines);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="hms-page-title">{greeting}</h2>
        <p className="hms-page-subtitle">
          {settings?.clinicName || "Hospital Management System"} ·{" "}
          {new Date().toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}
        </p>
      </div>

      <div className={`grid grid-cols-2 ${hospitalType === "private" ? "md:grid-cols-5" : "md:grid-cols-4"} gap-3`}>
        <Tile label="Remaining Stock (packs)" value={kpis.remainingPacks} tone="#2563eb" icon="pi pi-box" />
        <Tile label="Low Stock Items" value={kpis.lowStockCount} tone="#f59e0b" icon="pi pi-exclamation-triangle" hint={kpis.lowStockCount > 0 ? "Needs reordering" : "All good"} />
        <Tile label="Dispensed Today" value={kpis.dispensesToday} tone="#8b5cf6" icon="pi pi-send" />
        {hospitalType === "private" ? (
          <>
            <Tile label="Revenue Today" value={pkr(kpis.revenueToday)} tone="#16a34a" icon="pi pi-wallet" />
            <Tile label="Outstanding Due" value={pkr(kpis.outstandingDue)} tone="#dc2626" icon="pi pi-credit-card"
              hint={kpis.outstandingDue > 0 ? "Khata balance" : "Nothing owed"} />
          </>
        ) : (
          <Tile label="Hospital Type" value="Government" tone="#16a34a" icon="pi pi-building" hint="Medicines dispensed free" />
        )}
      </div>

      <div className="card p-4">
        <div className="flex items-center justify-between mb-2">
          <SectionHeader icon="pi pi-chart-bar" title="Stock In vs Stock Out" />
          <div role="radiogroup" aria-label="Trend period" className="flex gap-1 bg-gray-100 rounded-lg p-1">
            {GRANULARITIES.map((g) => (
              <button key={g.key} type="button" role="radio" aria-checked={granularity === g.key}
                onClick={() => setGranularity(g.key)}
                className={`px-3 py-1 rounded-md text-sm font-medium transition-colors ${granularity === g.key ? "bg-white shadow text-blue-700" : "text-gray-500 hover:text-gray-700"}`}>
                {g.label}
              </button>
            ))}
          </div>
        </div>
        <div style={{ height: 260, width: "100%" }}>
          {isLoading && !data ? <div className="text-sm text-gray-400 py-10 text-center">Loading…</div> : <Chart type="bar" data={chart.data} options={chart.options} style={{ height: "100%" }} />}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card p-4">
          <SectionHeader icon="pi pi-exclamation-triangle" title="Low Stock — Needs Reordering" />
          {!lowStockItems.length ? (
            <div className="text-sm text-gray-500 py-10 text-center">Nothing low or out of stock right now.</div>
          ) : (
            <div style={{ height: Math.max(180, lowStockItems.length * 34), width: "100%" }}>
              <Chart type="bar" data={lowChart.data} options={lowChart.options} style={{ height: "100%" }} />
            </div>
          )}
        </div>

        <div className="card p-4">
          <SectionHeader icon="pi pi-star" title="Most Dispensed Medicines (last 30 days)" />
          {!topMedicines.length ? (
            <div className="text-sm text-gray-500 py-10 text-center">No medicines dispensed yet.</div>
          ) : (
            <div style={{ height: Math.max(180, topMedicines.length * 34), width: "100%" }}>
              <Chart type="bar" data={topChart.data} options={topChart.options} style={{ height: "100%" }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
