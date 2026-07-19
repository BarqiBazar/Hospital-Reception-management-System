import { useState, useEffect, useContext, useRef } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { useSystem } from "../hooks/useSystem";
import { SettingsForm } from "@/features/settings/components/SettingsForm";
import { CloudSync } from "./CloudSync";
import { DevicesPanel } from "./DevicesPanel";
import { BackupPanel } from "./BackupPanel";
import { PrinterSelector } from "./PrinterSelector";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const SECTIONS = [
  { key: "identity", label: "Hospital Identity", icon: "pi pi-building", hint: "Name, contacts, logo" },
  { key: "data", label: "Data & Backup", icon: "pi pi-database", hint: "Export / restore" },
  { key: "server", label: "Server & Access", icon: "pi pi-server", hint: "LAN server URL" },
  { key: "printer", label: "Printer", icon: "pi pi-print", hint: "Connection status" },
  { key: "cloud", label: "Cloud Sync", icon: "pi pi-cloud", hint: "VPS backup" },
  { key: "devices", label: "Devices & Access", icon: "pi pi-desktop", hint: "LAN monitor" },
];

export const SystemAdmin = () => {
  const { getInfo, backup, restore, isLoading } = useSystem();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [info, setInfo] = useState(null);
  const [serverUrl, setServerUrl] = useState("");
  const [savedServer, setSavedServer] = useState("");
  const [active, setActive] = useState("identity");
  const fileRef = useRef(null);

  useEffect(() => {
    (async () => {
      setInfo(await getInfo());
      try {
        const url = await window.electronAPI?.getServerUrl?.();
        setServerUrl(url || "");
        setSavedServer(url || "");
      } catch (e) { /* ignore */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBackup = async () => {
    try {
      const data = await backup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `hrms-backup-${toISODate(new Date())}.json`; a.click();
      URL.revokeObjectURL(url);
      showGlobalToast({ severity: "success", summary: "Backup", detail: "Backup downloaded.", life: 3000 });
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: `${error?.response?.data?.message || "Backup failed"}`, life: 3000 });
    }
  };

  const handleRestoreFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await restore(JSON.parse(text));
      const counts = Object.entries(res?.summary || {}).map(([k, v]) => `${k}: ${v}`).join(", ");
      showGlobalToast({ severity: "success", summary: "Restore complete", detail: counts || "Done", life: 5000 });
      setInfo(await getInfo());
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: `${error?.response?.data?.message || "Restore failed (invalid file?)"}`, life: 4000 });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleSaveServer = async () => {
    try {
      await window.electronAPI?.saveServerUrl?.(serverUrl);
      setSavedServer(serverUrl);
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Server URL updated.", life: 3000 });
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save server URL", life: 3000 });
    }
  };

  const countRows = info?.counts ? Object.entries(info.counts).map(([name, count]) => ({ name, count })) : [];
  const totalDocs = countRows.reduce((s, r) => s + (Number(r.count) || 0), 0);
  const activeSection = SECTIONS.find((s) => s.key === active) || SECTIONS[0];

  const Info = ({ label, value }) => (
    <div className="rounded-lg p-3" style={{ background: "#f8fafc" }}>
      <div className="text-xs text-gray-500">{label}</div>
      <div className="font-semibold text-sm">{value}</div>
    </div>
  );

  return (
    <div className="w-full flex flex-col lg:flex-row gap-4 items-start">
      {/* ===== Side nav ===== */}
      <div className="w-full lg:w-60 shrink-0">
        <div className="card p-2 lg:sticky lg:top-24">
          {SECTIONS.map((s) => {
            const on = active === s.key;
            return (
              <button key={s.key} type="button" onClick={() => setActive(s.key)}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors mb-1"
                style={{ background: on ? "#eff6ff" : "transparent", color: on ? "#1e40af" : "#475569" }}>
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0"
                  style={{ background: on ? "#2563eb" : "#f1f5f9", color: on ? "#fff" : "#64748b" }}>
                  <i className={s.icon} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{s.label}</span>
                  <span className="block text-[11px] text-gray-400">{s.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ===== Content — one consistent white box for every tab ===== */}
      <div className="flex-1 min-w-0 w-full">
        <div className="card p-5 w-full" style={{ minHeight: "72vh" }}>
          {/* Section header (same layout on every tab) */}
          <div className="flex items-center gap-2 mb-4 pb-3 border-b">
            <i className={activeSection.icon} style={{ color: "#2563eb", fontSize: "1.15rem" }} />
            <div className="min-w-0">
              <div className="font-semibold text-lg leading-tight">{activeSection.label}</div>
              <div className="text-xs text-gray-400">{activeSection.hint}</div>
            </div>
          </div>

          {active === "identity" && <SettingsForm />}

          {active === "data" && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
              <div className="xl:col-span-2 space-y-6">
                <section>
                  <h3 className="font-semibold mb-3 flex items-center gap-2"><i className="pi pi-info-circle" style={{ color: "#2563eb" }} />System Information</h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Info label="App Version" value={info?.appVersion || "—"} />
                    <Info label="DB Prefix" value={info?.dbPrefix || "—"} />
                    <div className="rounded-lg p-3" style={{ background: "#f8fafc" }}>
                      <div className="text-xs text-gray-500">CouchDB</div>
                      <Tag value={info?.couchConfigured ? "Configured" : "Local only"} severity={info?.couchConfigured ? "success" : "warning"} />
                    </div>
                    <Info label="Total Records" value={totalDocs.toLocaleString()} />
                  </div>
                  <div className="text-xs text-gray-400 mt-2">Server time: {info?.serverTime ? new Date(info.serverTime).toLocaleString() : "—"}</div>
                </section>

                <section className="border-t pt-5">
                  <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-save" style={{ color: "#2563eb" }} />Backup &amp; Restore</h3>
                  <p className="text-sm text-gray-500 mb-3">Backup downloads all HRMS core data as a JSON file. Restore merges a backup back in (existing records updated, missing ones inserted).</p>
                  <div className="flex flex-wrap gap-2">
                    <Button label="Download Backup" icon="pi pi-download" onClick={handleBackup} loading={isLoading} />
                    <Button label="Restore from File" icon="pi pi-upload" severity="secondary" outlined onClick={() => fileRef.current?.click()} />
                    <input ref={fileRef} type="file" accept="application/json" onChange={handleRestoreFile} className="hidden" />
                  </div>
                </section>

                <BackupPanel />
              </div>

              <section className="xl:col-span-1">
                <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-table" style={{ color: "#2563eb" }} />Databases</h3>
                <DataTable value={countRows} size="small" stripedRows emptyMessage="—" scrollable scrollHeight="52vh">
                  <Column field="name" header="Database" />
                  <Column field="count" header="Docs" body={(r) => Number(r.count).toLocaleString()} style={{ width: "6rem" }} />
                </DataTable>
              </section>
            </div>
          )}

          {active === "server" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <section>
                <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-server" style={{ color: "#2563eb" }} />Server / Sync URL</h3>
                <p className="text-sm text-gray-500 mb-3">The server (admin machine) URL reception desks connect to. Current: <strong>{savedServer || "—"}</strong></p>
                <div className="flex flex-wrap gap-2 items-center">
                  <InputText value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="http://192.168.1.10:8100" className="flex-1 min-w-[14rem]" />
                  <Button label="Save" icon="pi pi-check" onClick={handleSaveServer} disabled={!serverUrl || serverUrl === savedServer} />
                </div>
              </section>
              <section className="lg:border-l lg:pl-6">
                <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-users" style={{ color: "#2563eb" }} />Users &amp; Roles</h3>
                <p className="text-sm text-gray-500">Manage receptionist and accountant accounts, roles, departments and permissions under <strong>Staff Management → Add/View Staff</strong>. Printing uses the OS print dialog.</p>
              </section>
            </div>
          )}

          {active === "printer" && <PrinterSelector />}

          {active === "cloud" && <CloudSync />}
          {active === "devices" && <DevicesPanel />}
        </div>
      </div>
    </div>
  );
};
