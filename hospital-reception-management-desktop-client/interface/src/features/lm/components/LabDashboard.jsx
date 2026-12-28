import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Chart } from "primereact/chart";
import { BrandedLoader } from "@/components";
import { Tile, SectionHeader } from "@/features/workspace/components/dashboardKit";
import { lmApi, errorText } from "../api/lmApi";
import { dashboardLabels, barWidth, formatTime, recoveryStatus, pipelineStages, attentionTotal, trendDelta, weekdayLabel } from "../utils/dashboardHelpers";
import { orderStatusInfo } from "../utils/templateHelpers";
import { fmtDateTime } from "../utils/labFormat";
import { LabPage, LabPageHeader, RefreshButton } from "./LabPage";

/**
 * The laboratory dashboard follows the other desks' home screens (Receptionist, Accountant): icon tiles on top, one table beside a
 * side card, then the analytics. All building blocks (Tile, SectionHeader, the `card` look) come from the shared dashboard kit.
 */

const SERIES = [{ key: "ordersReceived", label: "Orders", color: "#0ea5e9" }, { key: "resultsSubmitted", label: "Results submitted", color: "#10b981" }, { key: "reportsPublished", label: "Reports published", color: "#8b5cf6" }];

const KPIS = [
  { key: "ordersReceived", label: "Orders received", icon: "pi pi-inbox", tone: "#0ea5e9" },
  { key: "samplesRegistered", label: "Samples registered", icon: "pi pi-qrcode", tone: "#f59e0b" },
  { key: "resultsSubmitted", label: "Results submitted", icon: "pi pi-pencil", tone: "#10b981" },
  { key: "reportsPublished", label: "Reports published", icon: "pi pi-send", tone: "#8b5cf6" },
];

/** "+2 vs yesterday" / "1 vs yesterday" / "same as yesterday" / "none yet": the hint line of a KPI tile. */
const deltaHint = (d) => (d.direction === "up" ? `+${d.diff} vs yesterday` : d.direction === "down" ? `${d.diff} vs yesterday` : d.today === 0 && d.yesterday === 0 ? "none yet" : "same as yesterday");

const trendChart = (days) => ({
  data: {
    labels: days.map((d, i) => (i === days.length - 1 ? "Today" : weekdayLabel(d.date))),
    datasets: SERIES.map((x) => ({ label: x.label, data: days.map((d) => d[x.key] || 0), backgroundColor: x.color, borderRadius: 4, maxBarThickness: 18 })),
  },
  options: {
    maintainAspectRatio: false,
    plugins: { legend: { position: "bottom", labels: { boxWidth: 10, usePointStyle: true } } },
    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" } } },
  },
});

/** Stage colours: nothing waiting = grey, something waiting = blue, an urgent stage with work waiting = amber. */
const stageTone = (st) => (st.value === 0 ? "#9ca3af" : st.urgent ? "#d97706" : "#2563eb");

/** The work pipeline as one list: step, what is waiting, and the count. With `go` every row opens the screen where that work is done. */
const PipelineCard = ({ stages, attention, go, capped }) => (
  <div className="card p-4 flex flex-col h-full" data-testid="pipeline">
    <SectionHeader icon="pi pi-list" title="Waiting in the laboratory" hint={attention === 0 ? "All caught up" : `${attention} need${attention === 1 ? "s" : ""} attention`} />
    <div className="flex flex-col gap-2 flex-1">
      {stages.map((st) => {
        const tone = stageTone(st);
        const row = (
          <>
            <span className="flex items-center justify-center h-9 w-9 rounded-xl shrink-0" style={{ background: `${tone}1a`, color: tone }}><i className={`pi ${st.icon}`} /></span>
            <div className="min-w-0 flex-1 text-left">
              <div className="text-sm font-semibold text-gray-800 leading-tight">{st.label}</div>
              <div className="text-xs text-gray-500">{st.value === 0 ? "All clear" : st.hint}</div>
            </div>
            <span className="text-xl font-bold tabular-nums" style={{ color: tone }}>{st.value}</span>
            {go ? <i className="pi pi-angle-right text-gray-300" /> : null}
          </>
        );
        const cls = "flex items-center gap-3 rounded-lg border border-gray-100 px-3 py-2 w-full";
        return go
          ? <button key={st.key} type="button" className={`${cls} bg-white hover:bg-blue-50 transition-colors cursor-pointer`} onClick={() => go(st.to)} data-testid={`stage-${st.key}`}>{row}</button>
          : <div key={st.key} className={cls} data-testid={`stage-${st.key}`}>{row}</div>;
      })}
    </div>
    {capped ? <div className="text-xs text-gray-500 mt-2">Report queues show the first 500 items.</div> : null}
  </div>
);

const ActivityCard = ({ columns, lines }) => (
  <div className="card p-4 h-full">
    <SectionHeader icon="pi pi-history" title="Activity" />
    <table className="lab-table">
      <thead><tr><th aria-label="Activity" />{columns.map((c) => <th key={c.key} className="lab-num">{c.label}</th>)}</tr></thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.key}>
            <td>{l.label}</td>
            {columns.map((c) => <td key={c.key} className="lab-num">{c.data[l.key] ?? 0}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/**
 * Laboratory dashboard. Technician: today against yesterday, the latest orders, what is waiting at each step (one click to do it) and
 * the last 7 days. Super Admin: counts only, plus 30-day totals, a 14-day series, activity per account, configuration completeness and
 * backup health. No prices and no result values. Refreshes on demand, every 60 seconds, and whenever the laboratory data changes.
 */
export const LabDashboard = () => {
  const [data, setData] = useState(null);
  const [scope, setScope] = useState("technician");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await lmApi.dashboard(); setData(r.dashboard); setScope(r.scope); setError(""); }
    catch (e) { setError(errorText(e, "Could not load the laboratory dashboard.")); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  useLiveRefresh(["lm-reports", "transactions"], load);

  if (error && !data) return <LabPage><div className="p-3 rounded bg-red-50 text-red-700 text-sm">{error}</div></LabPage>;
  if (!data) return <LabPage><div className="card p-6"><BrandedLoader label="Loading the laboratory dashboard…" /></div></LabPage>;
  const admin = scope === "administrator";
  const L = dashboardLabels;
  const columns = [{ key: "today", label: "Today", data: data.today }, { key: "w", label: "7 days", data: data.last7Days }];
  if (admin) columns.push({ key: "m", label: "30 days", data: data.last30Days });
  // The stages open the technician's work screens; the Super Admin has none of them, so for the Super Admin they are plain counts.
  const go = admin ? undefined : (to) => navigate(to);
  const stages = pipelineStages(data.queues);
  const attention = attentionTotal(stages);
  const trend = data.trend || [];
  const lines = Object.keys(L.activity).map((key) => ({ key, label: L.activity[key] }));
  const activityLines = [{ key: "ordersReceived", label: L.activity.ordersReceived }, ...lines.filter((l) => l.key !== "ordersReceived")];
  const maxDay = Math.max(1, ...((data.daily || []).map((d) => Math.max(d.ordersReceived, d.samplesRegistered, d.resultsSubmitted, d.reportsPublished))));
  const chart = trendChart(trend);
  const recent = data.recent || [];

  const ordersHeader = (
    <div className="flex justify-between items-center">
      <span className="font-semibold">Latest orders ({recent.length})</span>
      <Button label="All orders" icon="pi pi-arrow-right" iconPos="right" size="small" outlined onClick={() => navigate("/lms/orders")} />
    </div>
  );

  return (
    <LabPage className="w-full">
      <LabPageHeader icon="pi-chart-bar" title="Laboratory Dashboard" subtitle={`Updated ${formatTime(data.generatedAt)}. Counts only; nothing here shows prices or results.`}>
        <RefreshButton onClick={load} loading={loading} />
      </LabPageHeader>
      {error ? <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">{error}</div> : null}
      {data.truncated ? <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">Activity is very large; the oldest figures may be incomplete.</div> : null}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {KPIS.map((k) => { const d = trendDelta(trend, k.key); return <Tile key={k.key} label={`${k.label} today`} value={d.today} tone={k.tone} icon={k.icon} hint={deltaHint(d)} />; })}
      </div>

      {admin ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
          <PipelineCard stages={stages} attention={attention} go={go} capped={data.queues.capped} />
          <ActivityCard columns={columns} lines={activityLines} />
          <div className="card p-4">
            <SectionHeader icon="pi pi-calendar" title="Last 14 days" />
            <div className="space-y-1">
              {data.daily.map((d) => (
                <div key={d.date} className="flex items-center gap-2 text-xs">
                  <span className="w-12 text-gray-500 tabular-nums">{d.date.slice(5)}</span>
                  <div className="flex-1 space-y-0.5">
                    <div className="h-1.5 rounded bg-sky-500" style={{ width: barWidth(d.ordersReceived, maxDay) }} title={`${d.ordersReceived} orders`} />
                    <div className="h-1.5 rounded bg-emerald-500" style={{ width: barWidth(d.resultsSubmitted, maxDay) }} title={`${d.resultsSubmitted} results submitted`} />
                    <div className="h-1.5 rounded bg-violet-500" style={{ width: barWidth(d.reportsPublished, maxDay) }} title={`${d.reportsPublished} reports published`} />
                  </div>
                  <span className="w-16 text-right text-gray-600 tabular-nums">{d.ordersReceived}/{d.resultsSubmitted}/{d.reportsPublished}</span>
                </div>
              ))}
            </div>
            <div className="text-xs text-gray-500 mt-2"><span className="text-sky-600">Orders</span> / <span className="text-emerald-600">results submitted</span> / <span className="text-violet-600">reports published</span></div>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card xl:col-span-2 flex flex-col">
              <DataTable value={recent} header={ordersHeader} size="small" stripedRows rowHover paginator rows={8} emptyMessage="No orders yet. Orders billed in HMS appear here."
                onRowClick={(e) => navigate(`/lms/orders?q=${encodeURIComponent(e.data.orderNumber)}`)} rowClassName={() => "cursor-pointer"} dataKey="transactionId">
                <Column field="orderNumber" header="Order No." style={{ width: "9rem" }} body={(o) => <span className="font-mono whitespace-nowrap" data-testid="recent-order">{o.orderNumber}</span>} />
                <Column header="Patient" body={(o) => (<div><div className="font-medium">{o.patientName}</div><div className="text-xs text-gray-500">{o.patientRef}{o.lines.length ? ` · ${o.lines.map((l) => l.name).join(", ")}` : ""}</div></div>)} />
                <Column header="Status" style={{ width: "10rem" }} body={(o) => { const st = orderStatusInfo({ status: o.status, lines: o.lines }); return <Tag value={st.label} severity={st.severity} />; }} />
                <Column header="Ordered" style={{ width: "11rem" }} body={(o) => <span className="whitespace-nowrap text-sm text-gray-600">{fmtDateTime(o.orderedAt)}</span>} />
              </DataTable>
            </div>
            <PipelineCard stages={stages} attention={attention} go={go} capped={data.queues.capped} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title="Last 7 days" />
              <div style={{ height: 240, width: "100%" }}><Chart type="bar" data={chart.data} options={chart.options} style={{ height: "100%" }} /></div>
            </div>
            <ActivityCard columns={columns} lines={activityLines} />
          </div>
        </>
      )}

      {admin ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
          <div className="card p-4">
            <SectionHeader icon="pi pi-users" title="Activity per account (7 days)" />
            {data.activityByUser.length === 0 ? <div className="text-sm text-gray-500">No activity yet.</div> : (
              <table className="w-full text-sm"><tbody>
                {data.activityByUser.map((u, i) => <tr key={i} className="border-t border-gray-100 first:border-0"><td className="py-1">{u.name || "(unnamed)"} <span className="text-xs text-gray-500">{u.role}</span></td><td className="py-1 text-right tabular-nums">{u.actions}</td></tr>)}
              </tbody></table>
            )}
          </div>
          <div className="card p-4">
            <SectionHeader icon="pi pi-user-edit" title="Tests performed (7 days)" />
            {data.performedByTechnician.length === 0 ? <div className="text-sm text-gray-500">No samples registered yet.</div> : (
              <table className="w-full text-sm"><tbody>
                {data.performedByTechnician.map((t, i) => <tr key={i} className="border-t border-gray-100 first:border-0"><td className="py-1">{t.name}</td><td className="py-1 text-right tabular-nums">{t.tests}</td></tr>)}
              </tbody></table>
            )}
          </div>
          <div className="card p-4">
            <SectionHeader icon="pi pi-verified" title="Reports verified (7 days)" />
            {data.verifiedByPathologist.length === 0 ? <div className="text-sm text-gray-500">No approvals recorded with a pathologist yet.</div> : (
              <table className="w-full text-sm"><tbody>
                {data.verifiedByPathologist.map((p, i) => <tr key={i} className="border-t border-gray-100 first:border-0"><td className="py-1">{p.name}</td><td className="py-1 text-right tabular-nums">{p.tests}</td></tr>)}
              </tbody></table>
            )}
          </div>
          <div className="card p-4">
            <SectionHeader icon="pi pi-cog" title="Configuration" />
            <div className="text-sm space-y-1">
              {[["Tests", data.configuration.tests], ["Categories", data.configuration.categories], ["Templates", data.configuration.templates], ["Sample types", data.configuration.sampleTypes]].map(([n, c]) => (
                <div key={n} className="flex justify-between"><span>{n}</span><span className="tabular-nums">{c.active} active of {c.total}</span></div>
              ))}
            </div>
            <div className="mt-2"><Tag value={data.configuration.readyForWork ? "Ready for work" : "Add tests and sample types"} severity={data.configuration.readyForWork ? "success" : "warning"} /></div>
          </div>
          <div className="card p-4">
            <SectionHeader icon="pi pi-database" title="Backup" />
            {data.backup ? (
              <>
                <Tag value={data.backup.healthy ? "Healthy" : "Needs attention"} severity={data.backup.healthy ? "success" : "warning"} />
                <div className="text-xs text-gray-600 mt-2">Last backup: {data.backup.lastBackupAt ? formatTime(data.backup.lastBackupAt) : "never"}</div>
                <ul className="text-xs text-amber-800 list-disc pl-4 mt-1">{data.backup.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </>
            ) : <div className="text-sm text-gray-500">Not available.</div>}
          </div>
          <div className="card p-4">
            <SectionHeader icon="pi pi-sync" title="Background recovery" />
            {(() => {
              const r = recoveryStatus(data.recovery);
              return (
                <>
                  <Tag value={r.label} severity={r.severity} />
                  {r.hint ? <div className={`text-xs mt-2 ${r.unresolved > 0 ? "text-amber-800" : "text-gray-600"}`}>{r.hint}</div> : null}
                </>
              );
            })()}
          </div>
        </div>
      ) : null}
    </LabPage>
  );
};
