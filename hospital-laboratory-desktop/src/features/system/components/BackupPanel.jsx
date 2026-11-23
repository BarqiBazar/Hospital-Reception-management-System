import { useState, useEffect, useContext } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { InputSwitch } from "primereact/inputswitch";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { systemApi } from "../api/systemApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtBytes = (n) => (!n ? "—" : n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB");

/**
 * Automated backups (Super Admin). Configure a schedule + destination folder (point it at a network
 * share or USB drive for an OFF-machine copy), run a backup on demand, and see recent backup files.
 */
export const BackupPanel = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [cfg, setCfg] = useState(null);
  const [status, setStatus] = useState(null);
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const r = await systemApi.getBackupConfig();
      setCfg(r.config); setStatus(r.status);
      const b = await systemApi.listBackups();
      setBackups(b.backups || []);
    } catch (e) { /* toast handled by interceptor */ }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const save = async () => {
    setBusy(true);
    try {
      const r = await systemApi.saveBackupConfig(cfg);
      setCfg(r.config);
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Backup schedule updated", life: 3000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save", life: 3500 });
    } finally { setBusy(false); }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const r = await systemApi.backupNow();
      setStatus(r.status);
      showGlobalToast({ severity: "success", summary: "Backup created", detail: fmtBytes(r.status?.lastBackupBytes), life: 3500 });
      load();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Backup failed", detail: e?.response?.data?.message || "Could not write backup", life: 4000 });
    } finally { setBusy(false); }
  };

  if (!cfg) return <div className="text-sm text-gray-400">Loading backup settings…</div>;

  return (
    <section className="border-t pt-5">
      <div className="flex items-center justify-between mb-1">
        <h3 className="font-semibold flex items-center gap-2"><i className="pi pi-history" style={{ color: "#2563eb" }} />Automatic Backups</h3>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-500">Enabled</span>
          <InputSwitch checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.value })} />
        </div>
      </div>
      <p className="text-sm text-gray-500 mb-3">
        The system writes a full backup on a schedule. <strong>Point the folder at a network share or USB
        drive</strong> so a copy lives OFF the server machine — that is your protection if the server disk fails.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
        <div className="md:col-span-2">
          <label className="block text-sm font-medium mb-1">Backup folder</label>
          <InputText value={cfg.dir} onChange={(e) => setCfg({ ...cfg, dir: e.target.value })}
            placeholder="\\\\NAS\\hrms-backups  or  D:\\hrms-backups" className="w-full" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Every (hours)</label>
          <InputNumber value={cfg.intervalHours} onValueChange={(e) => setCfg({ ...cfg, intervalHours: e.value })}
            min={1} max={168} showButtons className="w-full" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Keep last (files)</label>
          <InputNumber value={cfg.keep} onValueChange={(e) => setCfg({ ...cfg, keep: e.value })}
            min={1} max={365} showButtons className="w-full" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 items-center mb-3">
        <Button label="Save schedule" icon="pi pi-check" onClick={save} loading={busy} />
        <Button label="Back up now" icon="pi pi-bolt" severity="secondary" outlined onClick={runNow} loading={busy} />
        {status?.lastBackupAt
          ? <Tag icon="pi pi-check-circle" severity="success" value={`Last: ${new Date(status.lastBackupAt).toLocaleString()} (${fmtBytes(status.lastBackupBytes)})`} />
          : <Tag icon="pi pi-info-circle" severity="warning" value="No backup yet" />}
        {status?.lastError ? <Tag icon="pi pi-exclamation-triangle" severity="danger" value={String(status.lastError).slice(0, 60)} /> : null}
      </div>

      <DataTable value={backups} size="small" stripedRows paginator rows={5} emptyMessage="No backup files found in the folder yet.">
        <Column field="file" header="Backup file" />
        <Column header="Size" body={(r) => fmtBytes(r.bytes)} style={{ width: "7rem" }} />
        <Column header="Created" body={(r) => new Date(r.at).toLocaleString()} style={{ width: "14rem" }} />
      </DataTable>
    </section>
  );
};
