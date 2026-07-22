import { useState, useEffect } from "react";
import { Chart } from "primereact/chart";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { pkr, Tile, SectionHeader, PALETTE } from "./dashboardKit";
import { BrandedLoader } from "@/components";

const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist" };
const DESK_TONE = { general: "info", emergency: "danger", specialist: "warning" };
const isToday = (iso) => { const d = new Date(iso); const n = new Date(); return d.toDateString() === n.toDateString(); };

/**
 * Reception — My Day. Each receptionist's OWN registrations today (the server already scopes the list
 * to them): total amount gathered, counts, and simple graphs. No other desk's data is shown here.
 */
export const ReceptionAnalytics = () => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const r = await feeCollectionApi.getAll(0, 1000, "createdAt", -1, "");
    setRows((r?.transactions || []).filter((t) => t.createdAt && isToday(t.createdAt)));
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const total = rows.reduce((s, t) => s + (Number(t.grandTotal) || 0), 0);
  const count = rows.length;
  const byDesk = {};
  rows.forEach((t) => { const c = t.category?.code || "general"; byDesk[c] = (byDesk[c] || 0) + 1; });
  const deskKeys = Object.keys(byDesk);

  const hours = Array.from({ length: 12 }, (_, i) => i + 8); // 08:00 – 19:00
  const byHour = hours.map((h) => rows.filter((t) => new Date(t.createdAt).getHours() === h).length);

  const deskData = { labels: deskKeys.map((k) => DESK_LABEL[k] || k), datasets: [{ data: deskKeys.map((k) => byDesk[k]), backgroundColor: PALETTE, borderWidth: 0 }] };
  const hourData = { labels: hours.map((h) => `${h}`), datasets: [{ label: "Registrations", data: byHour, backgroundColor: "#2563eb", borderRadius: 4 }] };
  const barOpts = { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }, maintainAspectRatio: false };
  const doughnutOpts = { plugins: { legend: { position: "bottom" } }, maintainAspectRatio: false };

  if (loading) return <div className="card p-6"><BrandedLoader label="Loading your day…" /></div>;

  return (
    <div className="w-full max-w-6xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold leading-tight">My Day</h2>
          <p className="text-sm text-gray-500">Your registrations today — only yours.</p>
        </div>
        <button type="button" onClick={load} className="text-sm text-blue-600 flex items-center gap-1"><i className="pi pi-refresh" /> Refresh</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Today's Registrations" value={count} tone="#2563eb" icon="pi pi-id-card" />
        <Tile label="Amount Gathered" value={pkr(total)} tone="#16a34a" icon="pi pi-money-bill" />
        <Tile label="Emergency (free)" value={byDesk.emergency || 0} tone="#b4413c" icon="pi pi-bolt" />
        <Tile label="Specialist" value={byDesk.specialist || 0} tone="#a855f7" icon="pi pi-user-plus" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="card p-4 flex flex-col">
          <SectionHeader icon="pi pi-chart-pie" title="By desk" />
          <div style={{ height: 260 }}>
            {count ? <Chart type="doughnut" data={deskData} options={doughnutOpts} style={{ height: "100%" }} />
              : <div className="w-full h-full flex items-center justify-center text-gray-400 text-sm">No registrations yet today.</div>}
          </div>
        </div>
        <div className="card p-4 flex flex-col">
          <SectionHeader icon="pi pi-chart-bar" title="By hour" />
          <div style={{ height: 260 }}><Chart type="bar" data={hourData} options={barOpts} style={{ height: "100%" }} /></div>
        </div>
      </div>

      <div className="card p-4">
        <SectionHeader icon="pi pi-list" title={`Today's registrations (${count})`} />
        <DataTable value={rows} size="small" stripedRows rowHover paginator rows={8} emptyMessage="No registrations yet today">
          <Column field="tokenNumber" header="Serial" style={{ width: "5rem" }} />
          <Column header="Patient" body={(r) => <span>{r.patient_name || "—"}{r.patient_ref ? <span className="text-gray-400"> · {r.patient_ref}</span> : null}</span>} />
          <Column header="Desk" body={(r) => <Tag value={DESK_LABEL[r.category?.code] || r.category?.code || "—"} severity={DESK_TONE[r.category?.code] || "info"} />} />
          <Column header="Amount" body={(r) => (Number(r.grandTotal) > 0 ? pkr(r.grandTotal) : "Free")} />
          <Column header="Time" body={(r) => (r.createdAt ? new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "")} style={{ width: "7rem" }} />
        </DataTable>
      </div>
    </div>
  );
};
