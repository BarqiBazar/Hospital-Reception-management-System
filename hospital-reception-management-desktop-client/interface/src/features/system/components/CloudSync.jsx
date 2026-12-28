import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { useSystem } from "../hooks/useSystem";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const errorText = (e, fallback = "Something went wrong") => e?.response?.data?.message || e?.message || fallback;

/**
 * Cloud / VPS CouchDB sync (Super Admin). Configure an online CouchDB URL and push the whole
 * hospital dataset to it (one-way replication) when the internet is available.
 *
 * LOCK: the URL carries the remote CouchDB's own credentials, so it is locked the same way as the
 * Laboratory module's patient e-mail settings (config/PortalTab.jsx): the first save chooses a lock
 * password (only a scrypt hash is kept, server-side); after that the full URL is never sent back to
 * any screen - only whether one is configured and a safe host-only hint - and changing it needs that
 * password. 5 wrong passwords in a row refuse every try for 15 minutes.
 */
export const CloudSync = () => {
  const { getCloud, saveCloud, unlockCloud, testCloud, syncCloud, isLoading } = useSystem();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState(null);
  const [url, setUrl] = useState("");
  const [lock, setLock] = useState({ password: "", newPassword: "", confirm: "", changePassword: false });
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);

  const clearLock = () => setLock({ password: "", newPassword: "", confirm: "", changePassword: false });
  const load = async () => { setData(await getCloud()); setUrl(""); };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const unlock = async () => {
    setError(""); setBusy(true);
    try { await unlockCloud(lock.password); setUnlocked(true); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const relock = () => { setUnlocked(false); clearLock(); setError(""); setUrl(""); };

  const handleSave = async () => {
    setError("");
    const isLocked = !!data.locked;
    const settingPassword = !isLocked || lock.changePassword;
    if (settingPassword) {
      if (lock.newPassword.length < 8) { setError("Choose a lock password of at least 8 characters."); return; }
      if (lock.newPassword !== lock.confirm) { setError("The two lock passwords are not the same."); return; }
    }
    setBusy(true);
    try {
      const r = await saveCloud({
        ...(url.trim() ? { cloudSyncUrl: url.trim() } : {}),
        ...(isLocked ? { password: lock.password } : {}),
        ...(settingPassword ? { newPassword: lock.newPassword } : {}),
      });
      setData(r); setUrl(""); setUnlocked(false); clearLock();
      showGlobalToast({ severity: "success", summary: "Cloud sync", detail: "Saved and locked.", life: 3000 });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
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
      showGlobalToast({ severity: "error", summary: "Error", detail: errorText(e, "Cloud sync failed") });
    }
  };

  if (!data) return <div className="text-sm text-gray-500">Loading…</div>;
  const readOnly = !!data.locked && !unlocked;
  const showNewPassword = !data.locked || (unlocked && lock.changePassword);

  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-semibold">Cloud / VPS CouchDB Sync</h3>
        <p className="text-sm text-gray-500">
          Point the hospital data at an online CouchDB (e.g. a VPS) to back it up / sync to the cloud when
          internet is available. Local LAN operation continues to work offline; this pushes a copy up.
        </p>
      </div>

      <div className="text-sm">
        Status: {data.configured ? <b className="text-green-700">configured{data.urlHint ? ` - ${data.urlHint}` : ""}</b> : <b className="text-gray-600">not set - enter the cloud CouchDB address to turn it on</b>}
      </div>
      {data.locked && (
        <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm flex items-center gap-2">
          <i className="pi pi-lock" />
          {readOnly ? "This setting is locked. Enter the lock password to change it." : "Unlocked for this change. Save, or lock again without saving."}
        </div>
      )}
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}

      <div>
        <label className="block text-sm font-medium mb-1" htmlFor="cloud-url">
          Cloud CouchDB URL {data.configured ? <span className="text-xs text-gray-500 font-normal">(saved{readOnly ? "" : "; leave empty to keep it"})</span> : null}
        </label>
        <div className="flex flex-wrap gap-2">
          <InputText
            id="cloud-url"
            type="password"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={data.configured ? "••••••••••••••••" : "https://admin:password@your-vps.example.com:5984"}
            className="flex-1 min-w-[18rem]"
            autoComplete="new-password"
            disabled={readOnly}
          />
          <Button label="Test" icon="pi pi-bolt" outlined onClick={handleTest} loading={testing} disabled={!url.trim()} />
        </div>
        {status ? (
          <small className="block mt-1" style={{ color: status.reachable ? "#16a34a" : "#d97706" }}>
            <i className={`pi ${status.reachable ? "pi-check-circle" : "pi-exclamation-triangle"} mr-1`} />
            {status.reachable ? `Reachable (HTTP ${status.status})` : `Not reachable: ${status.error || status.status || "unknown"}`}
          </small>
        ) : null}
      </div>

      {readOnly ? (
        <div className="flex items-end gap-2">
          <div><label className="block text-sm font-medium mb-1" htmlFor="cloud-lock">Lock password</label>
            <InputText id="cloud-lock" type="password" value={lock.password} onChange={(e) => setLock({ ...lock, password: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && lock.password) unlock(); }} autoComplete="off" /></div>
          <Button label="Unlock to edit" icon="pi pi-lock-open" onClick={unlock} loading={busy} disabled={!lock.password} />
        </div>
      ) : (
        <>
          {data.locked && (
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={lock.changePassword} onChange={(e) => setLock({ ...lock, changePassword: e.target.checked, newPassword: "", confirm: "" })} /> Also change the lock password
            </label>
          )}
          {showNewPassword && (
            <div className="p-3 rounded border border-amber-200 bg-amber-50 space-y-2">
              <div className="text-sm text-amber-900">{data.locked ? "New lock password." : "Saving locks this setting. Choose a lock password: without it nobody can change it again. Keep it safe; it cannot be recovered."}</div>
              <div className="flex gap-2 flex-wrap">
                <InputText type="password" value={lock.newPassword} onChange={(e) => setLock({ ...lock, newPassword: e.target.value })} placeholder="Lock password (min. 8)" autoComplete="new-password" aria-label="New lock password" />
                <InputText type="password" value={lock.confirm} onChange={(e) => setLock({ ...lock, confirm: e.target.value })} placeholder="Type it again" autoComplete="new-password" aria-label="Confirm lock password" />
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <Button label={data.locked ? "Save" : "Save and lock"} icon="pi pi-lock" onClick={handleSave} loading={busy} disabled={!data.locked && !url.trim()} />
            {data.locked && <Button label="Lock again without saving" icon="pi pi-times" outlined onClick={relock} disabled={busy} />}
          </div>
        </>
      )}

      <div className="border-t pt-3">
        <Button label="Sync to Cloud now" icon="pi pi-cloud-upload" onClick={handleSync} loading={isLoading} disabled={!data.configured} />
        <p className="text-xs text-gray-400 mt-1">
          Replicates all hospital databases to the cloud server (one-way, create-if-missing). The VPS CouchDB
          must be reachable from this server.
        </p>
      </div>
    </div>
  );
};
