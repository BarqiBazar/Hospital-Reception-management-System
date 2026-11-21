import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { lmApi, errorText } from "../api/lmApi";
import { dashboardLabels, barWidth, formatTime, recoveryStatus } from "../utils/dashboardHelpers";

/** A count tile. With `to` it is a link: one click goes to the screen where that work is done (no hunting through the menu). */
const Tile = ({ label, value, hint, tone, to, go }) => {
  const cls = `rounded border p-3 text-left w-full ${tone === "alert" && value > 0 ? "border-amber-300 bg-amber-50" : "border-gray-200 bg-white"}${to ? " hover:shadow cursor-pointer" : ""}`;
  const body = (<>
    <div className="text-2xl font-semibold text-gray-800">{value}</div>
    <div className="text-sm text-gray-700">{label}</div>
    {hint ? <div className="text-xs text-gray-500 mt-1">{hint}</div> : null}
    {to ? <div className="text-xs text-blue-700 mt-1"><i className="pi pi-arrow-right mr-1" />Open</div> : null}
  </>);
  return to ? <button type="button" className={cls} onClick={() => go(to)} data-testid={`tile-link-${to}`}>{body}</button> : <div className={cls}>{body}</div>;
};

const PeriodTable = ({ title, rows }) => (
  <div className="rounded border border-gray-200 bg-white p-3">
    <div className="font-medium text-gray-800 mb-2">{title}</div>
    <table className="w-full text-sm">
      <thead><tr className="text-left text-gray-500"><th className="font-normal pb-1">Activity</th>{rows.columns.map((c) => <th key={c.key} className="font-normal pb-1 text-right">{c.label}</th>)}</tr></thead>
      <tbody>
        {rows.lines.map((l) => (
          <tr key={l.key} className="border-t border-gray-100">
            <td className="py-1 text-gray-700">{l.label}</td>
            {rows.columns.map((c) => <td key={c.key} className="py-1 text-right tabular-nums">{c.data[l.key] ?? 0}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

/**
 * Laboratory dashboard. Technician: work queues plus today and the last 7 days. Super Admin: also 30-day totals, a
 * 14-day bar series, activity per account, configuration completeness and backup health. Counts only: no prices,
 * no result values. Refreshes on demand and every 60 seconds.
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
  useLiveRefresh("lm-reports", load);

  if (error && !data) return <div className="p-3 rounded bg-red-50 text-red-700 text-sm">{error}</div>;
  if (!data) return <div className="text-sm text-gray-500">Loading…</div>;
  const admin = scope === "administrator";
  const { queues } = data;
  const L = dashboardLabels;
  const columns = [{ key: "today", label: "Today", data: data.today }, { key: "w", label: "7 days", data: data.last7Days }];
  if (admin) columns.push({ key: "m", label: "30 days", data: data.last30Days });
  const lines = Object.keys(L.activity).map((key) => ({ key, label: L.activity[key] }));
  const maxDay = Math.max(1, ...((data.daily || []).map((d) => Math.max(d.ordersReceived, d.samplesRegistered, d.resultsSubmitted, d.reportsPublished))));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-gray-800 m-0">Laboratory dashboard</h2>
          <div className="text-xs text-gray-500">Updated {formatTime(data.generatedAt)}. Counts only; nothing here shows prices or results.</div>
        </div>
        <Button icon="pi pi-refresh" label="Refresh" size="small" outlined loading={loading} onClick={load} />
      </div>
      {error ? <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">{error}</div> : null}
      {data.truncated ? <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">Activity is very large; the oldest figures may be incomplete.</div> : null}

      <section>
        <h3 className="text-sm font-semibold text-gray-600 mb-2">Needs action now</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Tile tone="alert" label="Waiting for manual approval record" value={queues.needsAction.toApprove} hint="Pathologist approves outside the software" to="/lms/reports" go={navigate} />
          <Tile tone="alert" label="Approved, PDF not made" value={queues.needsAction.toGenerate} to="/lms/reports?tab=approved" go={navigate} />
          <Tile tone="alert" label="PDF made, not published" value={queues.needsAction.toPublish} to="/lms/reports?tab=approved" go={navigate} />
          <Tile label="Published, reception not confirmed" value={queues.needsAction.waitingForReception} to="/lms/reports?tab=approved" go={navigate} />
          <Tile tone="alert" label="Corrections open" value={queues.results.openCorrections} to="/lms/results" go={navigate} />
          <Tile label="Result drafts" value={queues.results.drafts} to="/lms/results" go={navigate} />
          <Tile label="Samples collected, not received" value={queues.samples.collected} to="/lms/samples" go={navigate} />
          <Tile label="Samples received or in process" value={queues.samples.received + queues.samples.processing} to="/lms/results" go={navigate} />
        </div>
        {queues.capped ? <div className="text-xs text-gray-500 mt-1">Report queues show the first 500 items.</div> : null}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <PeriodTable title="Activity" rows={{ columns, lines: [{ key: "ordersReceived", label: L.activity.ordersReceived }, ...lines.filter((l) => l.key !== "ordersReceived")] }} />
        {admin ? (
          <div className="rounded border border-gray-200 bg-white p-3">
            <div className="font-medium text-gray-800 mb-2">Last 14 days</div>
            <div className="space-y-1">
              {data.daily.map((d) => (
                <div key={d.date} className="flex items-center gap-2 text-xs">
                  <span className="w-20 text-gray-500 tabular-nums">{d.date.slice(5)}</span>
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
        ) : null}
      </section>

      {admin ? (
        <section className="grid grid-cols-1 lg:grid-cols-4 gap-3">
          <div className="rounded border border-gray-200 bg-white p-3">
            <div className="font-medium text-gray-800 mb-2">Activity per account (7 days)</div>
            {data.activityByUser.length === 0 ? <div className="text-sm text-gray-500">No activity yet.</div> : (
              <table className="w-full text-sm"><tbody>
                {data.activityByUser.map((u, i) => <tr key={i} className="border-t border-gray-100 first:border-0"><td className="py-1">{u.name || "(unnamed)"} <span className="text-xs text-gray-500">{u.role}</span></td><td className="py-1 text-right tabular-nums">{u.actions}</td></tr>)}
              </tbody></table>
            )}
          </div>
          <div className="rounded border border-gray-200 bg-white p-3">
            <div className="font-medium text-gray-800 mb-2">Configuration</div>
            <div className="text-sm space-y-1">
              {[["Tests", data.configuration.tests], ["Categories", data.configuration.categories], ["Templates", data.configuration.templates], ["Sample types", data.configuration.sampleTypes]].map(([n, c]) => (
                <div key={n} className="flex justify-between"><span>{n}</span><span className="tabular-nums">{c.active} active of {c.total}</span></div>
              ))}
            </div>
            <div className="mt-2"><Tag value={data.configuration.readyForWork ? "Ready for work" : "Add tests and sample types"} severity={data.configuration.readyForWork ? "success" : "warning"} /></div>
          </div>
          <div className="rounded border border-gray-200 bg-white p-3">
            <div className="font-medium text-gray-800 mb-2">Backup</div>
            {data.backup ? (
              <>
                <Tag value={data.backup.healthy ? "Healthy" : "Needs attention"} severity={data.backup.healthy ? "success" : "warning"} />
                <div className="text-xs text-gray-600 mt-2">Last backup: {data.backup.lastBackupAt ? formatTime(data.backup.lastBackupAt) : "never"}</div>
                <ul className="text-xs text-amber-800 list-disc pl-4 mt-1">{data.backup.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </>
            ) : <div className="text-sm text-gray-500">Not available.</div>}
          </div>
          <div className="rounded border border-gray-200 bg-white p-3">
            <div className="font-medium text-gray-800 mb-2">Background recovery</div>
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
        </section>
      ) : null}
    </div>
  );
};
