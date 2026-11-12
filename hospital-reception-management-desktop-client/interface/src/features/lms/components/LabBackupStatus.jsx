import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmsApi, errorText } from "../api/lmsApi";

const fmt = (iso) => { if (!iso) return "never"; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "never" : d.toLocaleString(); };
const mb = (bytes) => `${((Number(bytes) || 0) / 1048576).toFixed(2)} MB`;

/**
 * Laboratory (LMS) backup monitoring for the Super Admin. Laboratory data is NOT synchronised to CouchDB or to
 * other computers, so this backup (records + PDF files, integrity check, restore test) is the only copy.
 */
export const LabBackupStatus = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [overview, setOverview] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setOverview(await lmsApi.backupStatus()); setError(""); } catch (e) { setError(errorText(e, "Could not read the laboratory backup status.")); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (key, fn, okMessage) => {
    setBusy(key);
    try {
      const r = await fn();
      showGlobalToast({ severity: "success", summary: "Laboratory backup", detail: okMessage(r), life: 4000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Laboratory backup", detail: errorText(e), life: 6000 });
    } finally { setBusy(""); await load(); }
  };

  const askRestore = () => confirmDialog({
    message: "Restore laboratory records and files that are MISSING from the live data, using the newest backup? Existing records are never overwritten.",
    header: "Restore missing laboratory data", icon: "pi pi-exclamation-triangle",
    accept: () => run("restore", lmsApi.restoreMissing, (r) => `${r.added} records and ${r.filesRestored} files restored; ${(r.differs || []).length} differ and were kept.`),
  });

  if (error) return <div className="p-3 rounded bg-red-50 text-red-700 text-sm">{error}</div>;
  if (!overview) return <div className="text-sm text-gray-500">Loading…</div>;
  const { status, settings, warnings, healthy, backups } = overview;

  return (
    <div className="space-y-3">
      <ConfirmDialog />
      <div className="flex items-center gap-2">
        <Tag value={healthy ? "Healthy" : "Needs attention"} severity={healthy ? "success" : "warning"} />
        <span className="text-sm text-gray-500">Every {settings.intervalHours} h · keeps {settings.keep} · folder <span className="font-mono">{settings.folder}</span></span>
      </div>

      {warnings.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-amber-700 space-y-1">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
        <div className="border rounded p-3"><div className="text-gray-500">Last backup</div><div className="font-medium">{fmt(status.lastBackupAt)}</div><div className="text-xs text-gray-500">{status.lastDocCount} records · {status.lastFileCount} files · {mb(status.lastBackupBytes)}</div></div>
        <div className="border rounded p-3"><div className="text-gray-500">Integrity check</div><div className="font-medium">{status.lastVerify ? (status.lastVerify.ok ? "Passed" : "FAILED") : "not run"}</div><div className="text-xs text-gray-500">{fmt(status.lastVerify?.at)}</div></div>
        <div className="border rounded p-3"><div className="text-gray-500">Restore test</div><div className="font-medium">{status.lastRestoreTest ? (status.lastRestoreTest.ok ? "Passed" : "FAILED") : "not run"}</div><div className="text-xs text-gray-500">{fmt(status.lastRestoreTest?.at)}</div></div>
        <div className="border rounded p-3"><div className="text-gray-500">Backups kept</div><div className="font-medium">{backups.length}</div><div className="text-xs text-gray-500">{backups[0] || "none yet"}</div></div>
      </div>
      {status.lastRestoreTest && <p className="text-xs text-gray-500">{status.lastRestoreTest.detail}</p>}

      <div className="flex flex-wrap gap-2">
        <Button label="Back up now" icon="pi pi-save" onClick={() => run("backup", lmsApi.runBackup, (r) => `Backup ${r.name || ""} written.`)} loading={busy === "backup"} disabled={!!busy} />
        <Button label="Test restore" icon="pi pi-check-circle" severity="secondary" outlined onClick={() => run("test", lmsApi.restoreTest, (r) => r.result?.detail || "Restore test passed.")} loading={busy === "test"} disabled={!!busy} tooltip="Restores the newest backup into a temporary database and compares it. Live data is not touched." />
        <Button label="Restore missing data…" icon="pi pi-history" severity="danger" outlined onClick={askRestore} disabled={!!busy} />
      </div>
    </div>
  );
};
