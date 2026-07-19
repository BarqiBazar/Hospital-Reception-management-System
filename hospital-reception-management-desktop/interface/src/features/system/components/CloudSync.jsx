import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { useSystem } from "../hooks/useSystem";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Cloud / VPS CouchDB sync (Super Admin). Configure an online CouchDB URL and push the whole
 * hospital dataset to it (one-way replication) when the internet is available.
 */
export const CloudSync = () => {
  const { getCloud, saveCloud, testCloud, syncCloud, isLoading } = useSystem();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [url, setUrl] = useState("");
  const [saved, setSaved] = useState("");
  const [status, setStatus] = useState(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    (async () => {
      const c = await getCloud();
      setUrl(c?.cloudSyncUrl || "");
      setSaved(c?.cloudSyncUrl || "");
    })();
    // eslint-disable-next-line
  }, []);

  const handleSave = async () => {
    try {
      const r = await saveCloud(url.trim());
      setSaved(url.trim());
      showGlobalToast({ severity: "success", summary: "Saved", detail: r?.message || "Cloud URL saved", life: 3000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Save failed" });
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const r = await testCloud(url.trim());
      setStatus(r);
      showGlobalToast({
        severity: r?.reachable ? "success" : "warn",
        summary: r?.reachable ? "Reachable" : "Not reachable",
        detail: r?.reachable ? `Cloud server responded (${r.status})` : `Could not reach: ${r?.error || r?.status || "unknown"}`,
        life: 3500,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSync = async () => {
    try {
      const r = await syncCloud();
      const done = Object.values(r?.summary || {}).filter((v) => v !== "failed" && !`${v}`.startsWith("error")).length;
      showGlobalToast({ severity: "success", summary: "Cloud sync", detail: `${r?.message} (${done} databases)`, life: 5000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Cloud sync failed", life: 4000 });
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-semibold">Cloud / VPS CouchDB Sync</h3>
        <p className="text-sm text-gray-500">
          Point the hospital data at an online CouchDB (e.g. a VPS) to back it up / sync to the cloud when
          internet is available. Local LAN operation continues to work offline; this pushes a copy up.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium mb-1">Cloud CouchDB URL</label>
        <div className="flex flex-wrap gap-2">
          <InputText
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://admin:password@your-vps.example.com:5984"
            className="flex-1 min-w-[18rem]"
          />
          <Button label="Test" icon="pi pi-bolt" outlined onClick={handleTest} loading={testing} disabled={!url.trim()} />
          <Button label="Save" icon="pi pi-check" onClick={handleSave} disabled={url.trim() === saved} />
        </div>
        {status ? (
          <small className="block mt-1" style={{ color: status.reachable ? "#16a34a" : "#d97706" }}>
            <i className={`pi ${status.reachable ? "pi-check-circle" : "pi-exclamation-triangle"} mr-1`} />
            {status.reachable ? `Reachable (HTTP ${status.status})` : `Not reachable: ${status.error || status.status || "unknown"}`}
          </small>
        ) : null}
      </div>

      <div className="border-t pt-3">
        <Button label="Sync to Cloud now" icon="pi pi-cloud-upload" onClick={handleSync} loading={isLoading} disabled={!saved} />
        <p className="text-xs text-gray-400 mt-1">
          Replicates all hospital databases to the cloud server (one-way, create-if-missing). The VPS CouchDB
          must be reachable from this server.
        </p>
      </div>
    </div>
  );
};
