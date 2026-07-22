import { useState, useEffect } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { systemApi } from "../api/systemApi";

const STATUS = {
  ok: { icon: "pi pi-check-circle", color: "#16a34a", bg: "#f0fdf4", border: "#bbf7d0", tag: "Ready", sev: "success" },
  warn: { icon: "pi pi-exclamation-triangle", color: "#b45309", bg: "#fffbeb", border: "#fcd34d", tag: "Review", sev: "warning" },
  fail: { icon: "pi pi-times-circle", color: "#dc2626", bg: "#fef2f2", border: "#fecaca", tag: "Action needed", sev: "danger" },
};

// Operational items the admin does outside the app (not machine-checkable) — shown as reminders.
const MANUAL = [
  "Create the hospital's real staff accounts; remove the demo accounts.",
  "Set a static LAN IP for the server and allow port 8100 through the firewall.",
  "Configure each station's default printer and test slip + A4 report printing.",
  "Establish a backup routine (Download Backup and/or live CouchDB sync).",
  "Back up the server app-data (jwt.secret, env.json, admin.json) — these are not synced.",
];

/**
 * Go-Live Readiness — turns the production checklist into a live view. Machine-checkable items are
 * verified against the running system (default passwords, passkey, environment, sync, identity); the
 * rest are shown as manual reminders. Read-only.
 */
export const ReadinessPanel = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try { setData(await systemApi.getReadiness()); } catch { setData(null); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const checks = data?.checks || [];
  const fails = data?.fails ?? 0;
  const warns = data?.warns ?? 0;
  const allClear = data && fails === 0 && warns === 0;

  return (
    <div className="space-y-4">
      {/* Headline */}
      <div className="rounded-xl p-4 flex flex-wrap items-center gap-3"
        style={allClear
          ? { background: "#f0fdf4", border: "1px solid #bbf7d0" }
          : fails > 0 ? { background: "#fef2f2", border: "1px solid #fecaca" } : { background: "#fffbeb", border: "1px solid #fcd34d" }}>
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0"
          style={{ background: allClear ? "#16a34a" : fails > 0 ? "#dc2626" : "#b45309", color: "#fff" }}>
          <i className={`pi ${allClear ? "pi-verified" : fails > 0 ? "pi-exclamation-triangle" : "pi-list-check"}`} style={{ fontSize: "1.3rem" }} />
        </span>
        <div className="min-w-0">
          <div className="font-bold text-lg leading-tight">
            {loading ? "Checking…" : allClear ? "Ready for production" : `${fails} to fix · ${warns} to review`}
          </div>
          <div className="text-xs text-gray-600">Automated checks of the go-live blockers. Environment: <strong>{data?.env || "—"}</strong></div>
        </div>
        <Button icon="pi pi-refresh" text rounded className="ml-auto" onClick={load} loading={loading} tooltip="Re-check" tooltipOptions={{ position: "left" }} />
      </div>

      {/* Checks */}
      <div className="space-y-2">
        {checks.map((c) => {
          const s = STATUS[c.status] || STATUS.warn;
          return (
            <div key={c.key} className="rounded-lg p-3 flex items-start gap-3" style={{ background: s.bg, border: `1px solid ${s.border}` }}>
              <i className={s.icon} style={{ color: s.color, fontSize: "1.1rem", marginTop: 2 }} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm">{c.label}</span>
                  <Tag value={s.tag} severity={s.sev} style={{ fontSize: "0.6rem" }} />
                </div>
                <div className="text-xs text-gray-600 mt-0.5">{c.detail}</div>
                {c.status !== "ok" && c.fix && <div className="text-[11px] text-gray-500 mt-1"><i className="pi pi-arrow-right text-[0.6rem] mr-1" />{c.fix}</div>}
              </div>
            </div>
          );
        })}
        {!loading && !checks.length && <div className="text-sm text-gray-400 p-4 text-center">Could not load readiness checks.</div>}
      </div>

      {/* Manual reminders */}
      <div className="rounded-lg border p-3" style={{ borderColor: "#e5e7eb" }}>
        <div className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Manual steps (do these on-site)</div>
        <ul className="space-y-1.5">
          {MANUAL.map((m, i) => (
            <li key={i} className="flex items-start gap-2 text-sm text-gray-600">
              <i className="pi pi-circle text-[0.5rem] mt-1.5 text-gray-300" /><span>{m}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-[11px] text-gray-400">Hard blocker: the Production CouchDB must be reachable + behind TLS before real data syncs. Until then, Production runs on this machine only.</p>
    </div>
  );
};
