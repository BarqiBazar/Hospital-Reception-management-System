import { useState, useEffect, useContext, useRef } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { useSystem } from "../hooks/useSystem";
import { SettingsForm } from "@/features/settings/components/SettingsForm";
import { HospitalTypePanel } from "@/features/settings/components/setup/HospitalTypePanel";
import { HospitalSetup } from "@/features/settings/components/HospitalSetup";
import { TehsilUcPanel } from "@/features/settings/components/setup/TehsilUcPanel";
import { ReportsLockPanel } from "@/features/settings/components/setup/ReportsLockPanel";
import { FinancialVisibilityPanel } from "@/features/settings/components/setup/FinancialVisibilityPanel";
import { MyDayVisibilityPanel } from "@/features/settings/components/setup/MyDayVisibilityPanel";
import { MyCollectionsVisibilityPanel } from "@/features/settings/components/setup/MyCollectionsVisibilityPanel";
import { CloudSync } from "./CloudSync";
import { SyncStatus } from "./SyncStatus";
import { EnvSelector } from "./EnvSelector";
import { ReadinessPanel } from "./ReadinessPanel";
import { DevicesPanel } from "./DevicesPanel";
import { UpdatesPanel } from "@/features/updates/components/UpdatesPanel";
import { LabBackupStatus } from "@/features/lm/components/LabBackupStatus";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const SECTIONS = [
  { key: "golive", label: "Go-Live Checklist", icon: "pi pi-verified", hint: "Production readiness" },
  { key: "identity", label: "Hospital Identity", icon: "pi pi-building", hint: "Name, contacts, logo" },
  { key: "niche", label: "Hospital Type", icon: "pi pi-sitemap", hint: "Government or private" },
  { key: "feesetup", label: "Hospital Setup", icon: "pi pi-building", hint: "Fee categories & pricing" },
  { key: "data", label: "Data & Backup", icon: "pi pi-database", hint: "Download / restore" },
  { key: "server", label: "Server & Sync", icon: "pi pi-server", hint: "LAN URL + CouchDB sync" },
  // "Printer" intentionally absent: printing is configured in ONE place — Hospital Configuration →
  // Printing — so two menus can never disagree about the same settings.
  { key: "devices", label: "Devices & Access", icon: "pi pi-desktop", hint: "LAN monitor" },
  { key: "reportslock", label: "Reports Lock", icon: "pi pi-lock", hint: "Password-protect Reports" },
  // Only the server app can update the system: it is the one computer that reaches the update website.
  ...(typeof window !== "undefined" && window.electronAPI?.stationUpdates
    ? [{ key: "updates", label: "Updates", icon: "pi pi-download", hint: "New versions" }] : []),
];

export const SystemAdmin = () => {
  const { getInfo, backup, restore, isLoading } = useSystem();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [info, setInfo] = useState(null);
  const [serverUrl, setServerUrl] = useState("");
  const [savedServer, setSavedServer] = useState("");
  const [active, setActive] = useState("identity");
  const fileRef = useRef(null);

  // The Reports Lock panel (password fields + the Dashboard Money Tiles toggle) stays hidden behind a
  // small, deliberately unlabelled eye icon until clicked — someone glancing over a Super Admin's
  // shoulder in Settings shouldn't see the lock password controls or the dashboard-visibility switch
  // by default. Remembered per browser so it doesn't reset on every visit.
  const [revealReportsLock, setRevealReportsLock] = useState(() => localStorage.getItem("sysadmin_reveal_reportslock") === "1");
  useEffect(() => { localStorage.setItem("sysadmin_reveal_reportslock", revealReportsLock ? "1" : "0"); }, [revealReportsLock]);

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
      {/* ===== Side nav =====
           THE SELECTED SECTION HAS TO BE OBVIOUS. It used to be tinted #eff6ff — a blue so faint that
           on a white card you could not tell which of seven sections you were on, and there was no
           hover at all because an inline `background: transparent` beats any hover class. The selected
           row now carries a solid left accent bar, a real tint and bold ink; unselected rows are left
           un-styled inline so their hover actually works. */}
      <div className="w-full lg:w-60 shrink-0">
        <div className="card p-2 lg:sticky lg:top-24">
          <div className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">Settings</div>
          {SECTIONS.map((s) => {
            const on = active === s.key;
            return (
              <button key={s.key} type="button" onClick={() => setActive(s.key)}
                aria-current={on ? "page" : undefined}
                title={`${s.label} — ${s.hint}`}
                className={`w-full flex items-center gap-3 pl-3.5 pr-3 py-2.5 rounded-lg text-left mb-1 transition-colors
                  ${on ? "bg-blue-100" : "hover:bg-slate-100 focus-visible:bg-slate-100"}`}
                // The accent bar is the thing you actually notice from across the screen.
                style={on ? { boxShadow: "inset 3px 0 0 #2563eb" } : undefined}>
                <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0 transition-colors"
                  style={on
                    ? { background: "#2563eb", color: "#fff", boxShadow: "0 1px 3px rgba(37,99,235,0.45)" }
                    : { background: "#f1f5f9", color: "#64748b" }}>
                  <i className={s.icon} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm truncate" style={{ fontWeight: on ? 800 : 600, color: on ? "#1e3a8a" : "#334155" }}>
                    {s.label}
                  </span>
                  <span className="block text-[11px] truncate" style={{ color: on ? "#1d4ed8" : "#94a3b8" }}>{s.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ===== Content — one consistent white box for every tab ===== */}
      <div className="flex-1 min-w-0 w-full">
        <div className="card p-5 w-full" style={{ minHeight: "72vh" }}>
          {/* Section header — the same icon chip as the selected row in the sidebar, so the two ends
              of the screen agree at a glance about where you are. */}
          <div className="flex items-center gap-3 mb-4 pb-3 border-b">
            <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0"
              style={{ background: "#2563eb", color: "#fff", boxShadow: "0 1px 3px rgba(37,99,235,0.45)" }}>
              <i className={activeSection.icon} style={{ fontSize: "1.05rem" }} />
            </span>
            <div className="min-w-0">
              <div className="font-bold text-lg leading-tight truncate flex items-center gap-2">
                {activeSection.label}
                {active === "reportslock" && (
                  <i className={`pi ${revealReportsLock ? "pi-eye" : "pi-eye-slash"} cursor-pointer`}
                    style={{ fontSize: "0.75rem", color: "#cbd5e1" }}
                    title={revealReportsLock ? "Hide" : "Show"}
                    onClick={() => setRevealReportsLock((v) => !v)} />
                )}
              </div>
              <div className="text-xs text-gray-400 truncate">{activeSection.hint}</div>
            </div>
            <span className="ml-auto text-[11px] font-semibold rounded-full px-2.5 py-1 shrink-0 hidden sm:block"
              style={{ background: "#eff6ff", color: "#1d4ed8" }}>
              {SECTIONS.findIndex((s) => s.key === active) + 1} of {SECTIONS.length}
            </span>
          </div>

          {active === "golive" && <ReadinessPanel />}
          {active === "identity" && (<><SettingsForm /><TehsilUcPanel /></>)}
          {active === "niche" && <HospitalTypePanel />}
          {active === "feesetup" && <HospitalSetup embedded />}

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
                  <p className="text-sm text-gray-500 mb-3">Download saves all HRMS core data as a JSON file you keep safe. Restore merges a backup back in (existing records updated, missing ones inserted). There is no automatic scheduled backup — the live CouchDB sync (see <strong>Server &amp; Sync</strong>) keeps an off-machine copy, and you download a snapshot here whenever you want one.</p>
                  <div className="flex flex-wrap gap-2">
                    <Button label="Download Backup" icon="pi pi-download" onClick={handleBackup} loading={isLoading} />
                    <Button label="Restore from File" icon="pi pi-upload" severity="secondary" outlined onClick={() => fileRef.current?.click()} />
                    <input ref={fileRef} type="file" accept="application/json" onChange={handleRestoreFile} className="hidden" />
                  </div>
                </section>

                <section className="border-t pt-5">
                  <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-flask" style={{ color: "#2563eb" }} />Laboratory Backup</h3>
                  <p className="text-sm text-gray-500 mb-3">Laboratory (LM) records and PDF files are not part of the backup above and are not synchronised to other computers. They have their own automatic backup, integrity check and restore test.</p>
                  <LabBackupStatus />
                </section>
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
            <div className="space-y-6">
              {/* Environment selector — pick Local / Test / Production + copy Production → Test */}
              <section>
                <h3 className="font-semibold mb-3 flex items-center gap-2"><i className="pi pi-database" style={{ color: "#2563eb" }} />Environment &amp; Database</h3>
                <EnvSelector onChanged={async () => setInfo(await getInfo())} />
              </section>

              {/* Live CouchDB sync tracking */}
              <section className="border-t pt-5">
                <h3 className="font-semibold mb-3 flex items-center gap-2"><i className="pi pi-sync" style={{ color: "#2563eb" }} />Live CouchDB Sync</h3>
                <SyncStatus />
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start border-t pt-5">
                {/* LAN server URL reception desks connect to */}
                <section>
                  <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-server" style={{ color: "#2563eb" }} />LAN Server URL</h3>
                  <p className="text-sm text-gray-500 mb-3">The server (admin machine) URL reception desks connect to. Current: <strong>{savedServer || "—"}</strong></p>
                  <div className="flex flex-wrap gap-2 items-center">
                    <InputText value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="http://192.168.1.10:8100" className="flex-1 min-w-[14rem]" />
                    <Button label="Save" icon="pi pi-check" onClick={handleSaveServer} disabled={!serverUrl || serverUrl === savedServer} />
                  </div>
                </section>
                {/* Manual one-shot push to a cloud/VPS CouchDB */}
                <section className="lg:border-l lg:pl-6">
                  <h3 className="font-semibold mb-2 flex items-center gap-2"><i className="pi pi-cloud-upload" style={{ color: "#2563eb" }} />Manual Cloud Push</h3>
                  <p className="text-sm text-gray-500 mb-3">The live sync above runs automatically when a CouchDB target is configured. Use this to push a one-off copy to another cloud/VPS CouchDB on demand.</p>
                  <CloudSync />
                </section>
              </div>
            </div>
          )}

          {active === "devices" && <DevicesPanel />}
          {active === "reportslock" && (
            revealReportsLock ? (
              <>
                <ReportsLockPanel />
                <div className="border-t mt-6 pt-6"><FinancialVisibilityPanel /></div>
                <div className="border-t mt-6 pt-6"><MyDayVisibilityPanel /></div>
                <div className="border-t mt-6 pt-6"><MyCollectionsVisibilityPanel /></div>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 py-10 text-gray-400">
                <i className="pi pi-eye-slash" style={{ fontSize: "1.5rem" }} />
              </div>
            )
          )}
          {active === "updates" && <UpdatesPanel />}
        </div>
      </div>
    </div>
  );
};
