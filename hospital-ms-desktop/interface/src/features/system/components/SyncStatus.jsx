import { useState, useEffect, useRef } from "react";
import { Tag } from "primereact/tag";
import { ProgressBar } from "primereact/progressbar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { systemApi } from "../api/systemApi";

const KIND = {
  test: { label: "Test (VPS)", color: "#b45309", bg: "#fffbeb", border: "#fcd34d" },
  production: { label: "Production (VPS)", color: "#15803d", bg: "#f0fdf4", border: "#86efac" },
  local: { label: "Local", color: "#1e40af", bg: "#eff6ff", border: "#bfdbfe" },
  custom: { label: "Custom", color: "#6d28d9", bg: "#f5f3ff", border: "#ddd6fe" },
  off: { label: "Not configured", color: "#64748b", bg: "#f8fafc", border: "#e2e8f0" },
};
const STATUS_TAG = {
  active: { label: "Syncing", severity: "info" },
  paused: { label: "Up to date", severity: "success" },
  idle: { label: "Idle", severity: "secondary" },
  error: { label: "Error", severity: "danger" },
};
const fmtAgo = (ts) => {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
};

/**
 * Live CouchDB sync status. Polls the server every few seconds and shows: whether sync is active,
 * which target (Test / Production / Local / Custom), overall progress (synced vs pending), and a
 * per-database breakdown. Read-only — the sync target is set via server/.env (COUCH_DB_URI).
 */
export const SyncStatus = () => {
  const [snap, setSnap] = useState(null);
  const [loading, setLoading] = useState(true);
  const timer = useRef(null);

  const load = async () => {
    try { setSnap(await systemApi.getSyncStatus()); } catch { /* keep last */ }
    finally { setLoading(false); }
  };
  useEffect(() => {
    load();
    timer.current = setInterval(load, 3000);
    return () => clearInterval(timer.current);
  }, []);

  const kind = KIND[snap?.targetKind] || KIND.off;
  const enabled = !!snap?.enabled;
  const t = snap?.totals || { written: 0, pending: 0, active: 0, errored: 0, dbCount: 0 };
  const pct = !enabled ? 0 : (t.written + t.pending > 0 ? Math.round((t.written / (t.written + t.pending)) * 100) : 100);

  // Overall headline.
  const head = !enabled
    ? { text: "Sync is OFF", sub: "No CouchDB target configured (server runs on local PouchDB only).", icon: "pi-cloud-slash", color: "#64748b" }
    : t.errored > 0
      ? { text: "Sync error", sub: "One or more databases can't reach the server — it will keep retrying.", icon: "pi-exclamation-triangle", color: "#dc2626" }
      : t.active > 0
        ? { text: "Syncing…", sub: `${t.pending.toLocaleString()} change(s) pending across ${t.active} database(s).`, icon: "pi-sync", color: "#2563eb" }
        : snap?.upToDate
          ? { text: "Up to date", sub: "All databases are fully synced with the server.", icon: "pi-check-circle", color: "#16a34a" }
          : { text: "Connected", sub: "Waiting for changes.", icon: "pi-cloud", color: "#2563eb" };

  return (
    <div className="space-y-4">
      {/* Headline + target */}
      <div className="rounded-xl p-4 flex flex-wrap items-center gap-3" style={{ background: kind.bg, border: `1px solid ${kind.border}` }}>
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: head.color, color: "#fff" }}>
          <i className={`pi ${head.icon} ${t.active > 0 && enabled ? "pi-spin" : ""}`} style={{ fontSize: "1.25rem" }} />
        </span>
        <div className="min-w-0">
          <div className="font-bold text-lg leading-tight" style={{ color: head.color }}>{head.text}</div>
          <div className="text-xs text-gray-600">{head.sub}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {snap?.env && (
            <Tag value={snap.env.toUpperCase()}
              style={snap.env === "production"
                ? { background: "#15803d", color: "#fff" }
                : snap.env === "local"
                  ? { background: "#eff6ff", color: "#1e40af", border: "1px solid #bfdbfe" }
                  : { background: "#fff", color: "#b45309", border: "1px solid #fcd34d" }} />
          )}
          <Tag value={kind.label} style={{ background: "#fff", color: kind.color, border: `1px solid ${kind.border}` }} />
          <Button icon="pi pi-refresh" text rounded onClick={load} loading={loading} tooltip="Refresh" tooltipOptions={{ position: "left" }} />
        </div>
      </div>

      {enabled && (
        <>
          {/* Target + tiles */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-lg p-3" style={{ background: "#f8fafc" }}>
              <div className="text-xs text-gray-500">Target</div>
              <div className="font-mono text-xs truncate" title={snap?.target}>{snap?.target || "—"}</div>
            </div>
            <div className="rounded-lg p-3" style={{ background: "#f8fafc" }}>
              <div className="text-xs text-gray-500">Databases</div>
              <div className="font-bold">{t.dbCount}</div>
            </div>
            <div className="rounded-lg p-3" style={{ background: "#f0fdf4" }}>
              <div className="text-xs text-gray-500">Synced (this session)</div>
              <div className="font-bold text-green-700">{t.written.toLocaleString()}</div>
            </div>
            <div className="rounded-lg p-3" style={{ background: t.pending > 0 ? "#fffbeb" : "#f8fafc" }}>
              <div className="text-xs text-gray-500">Remaining</div>
              <div className={`font-bold ${t.pending > 0 ? "text-amber-700" : "text-gray-700"}`}>{t.pending.toLocaleString()}</div>
            </div>
          </div>

          {/* Overall progress */}
          <div>
            <div className="flex justify-between text-xs text-gray-500 mb-1">
              <span>Overall progress</span>
              <span>{pct}%{t.pending > 0 ? ` · ${t.pending.toLocaleString()} left` : " · complete"}</span>
            </div>
            <ProgressBar value={pct} showValue={false} style={{ height: "9px" }} />
            <div className="text-[11px] text-gray-400 mt-1">Last activity: {fmtAgo(snap?.lastActivityAt)}</div>
          </div>

          {/* Per-database breakdown */}
          <DataTable value={snap?.dbs || []} size="small" stripedRows dataKey="name" scrollable scrollHeight="30vh"
            emptyMessage="Waiting for the first sync cycle…">
            <Column field="name" header="Database" body={(r) => <span className="font-medium">hrms_{r.name}</span>} />
            <Column header="Status" body={(r) => {
              const s = STATUS_TAG[r.status] || STATUS_TAG.idle;
              return <Tag value={s.label} severity={s.severity} icon={r.status === "active" ? "pi pi-spin pi-sync" : undefined} />;
            }} style={{ width: "9rem" }} />
            <Column header="Synced" body={(r) => (Number(r.written) || 0).toLocaleString()} style={{ width: "7rem" }} />
            <Column header="Pending" body={(r) => <span className={r.pending > 0 ? "text-amber-700 font-semibold" : "text-gray-400"}>{(Number(r.pending) || 0).toLocaleString()}</span>} style={{ width: "7rem" }} />
          </DataTable>
        </>
      )}
    </div>
  );
};
