import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";

/**
 * Patient report e-mail (Super Admin). Where the hospital's report service is, the secret key, and the mailbox. Each published
 * report is sent there in the background (retrying until it works); the service e-mails the patient a private link.
 * The key is never shown again after it is saved: only whether one exists and its last 4 characters.
 *
 * LOCK: the first save locks these settings with a password chosen here. Once locked the fields are read-only; changing them
 * needs that password (the server checks it on every change, so the lock does not depend on this screen).
 */
export const PortalTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ apiBase: "", mailbox: "labreport", apiKey: "", reportPrefix: "" });
  const [lock, setLock] = useState({ password: "", newPassword: "", confirm: "", changePassword: false });
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const clearLock = () => setLock({ password: "", newPassword: "", confirm: "", changePassword: false });
  const apply = (d) => { setData(d); setForm({ apiBase: d.settings.apiBase || "", mailbox: d.settings.mailbox || "labreport", apiKey: "", reportPrefix: d.settings.reportPrefix || "" }); };
  const load = async () => { try { apply(await lmApi.config.portal()); } catch (e) { setError(errorText(e)); } };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const unlock = async () => {
    setError(""); setBusy(true);
    try { await lmApi.config.unlockPortal(lock.password); setUnlocked(true); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const relock = () => { setUnlocked(false); clearLock(); setError(""); if (data) apply(data); };

  const save = async () => {
    setError("");
    const isLocked = !!data.settings.locked;
    const settingPassword = !isLocked || lock.changePassword;
    if (settingPassword) {
      if (lock.newPassword.length < 8) { setError("Choose a lock password of at least 8 characters."); return; }
      if (lock.newPassword !== lock.confirm) { setError("The two lock passwords are not the same."); return; }
    }
    setBusy(true);
    try {
      apply(await lmApi.config.savePortal({
        apiBase: form.apiBase, mailbox: form.mailbox, reportPrefix: form.reportPrefix, ...(form.apiKey.trim() ? { apiKey: form.apiKey } : {}),
        ...(isLocked ? { password: lock.password } : {}), ...(settingPassword ? { newPassword: lock.newPassword } : {}),
      }));
      setUnlocked(false); clearLock();
      showGlobalToast({ severity: "success", summary: "Patient e-mail", detail: "Saved and locked. Published reports are now sent to the patients.", life: 3500 });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const retry = async () => {
    setBusy(true);
    try { const r = await lmApi.config.retryPortalFailed(); apply(r); showGlobalToast({ severity: "info", summary: "Patient e-mail", detail: `${r.retried} report(s) queued again.`, life: 3000 }); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (!data) return error ? <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : <div className="text-sm text-gray-500">Loading…</div>;
  const s = data.settings; const o = data.outbox || {};
  const readOnly = !!s.locked && !unlocked;
  const showNewPassword = !s.locked || (unlocked && lock.changePassword);
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-sm text-gray-500">Every published laboratory report is sent to the hospital's report service, which e-mails the patient a private link (the PDF is not attached). If the internet is down the reports wait here and are sent when it is back. The patient's e-mail address is entered at registration (optional); without one, only the link is made and staff can copy it.</p>
      <div className="text-sm">Status: {s.configured ? <b className="text-green-700">on</b> : <b className="text-gray-600">off - enter the address and the key to turn it on</b>}</div>
      {s.locked && (
        <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm flex items-center gap-2">
          <i className="pi pi-lock" />
          {readOnly ? "These settings are locked. Enter the lock password to change them." : "Unlocked for this change. Save, or lock again without saving."}
        </div>
      )}
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-base">Report service address</label>
        <InputText id="portal-base" value={form.apiBase} onChange={(e) => setForm({ ...form, apiBase: e.target.value })} className="w-full" placeholder="https://your-hospital.sehatsys.com" autoComplete="off" disabled={readOnly} /></div>
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-key">Secret key {s.hasKey ? <span className="text-xs text-gray-500 font-normal">(saved, ends with {s.keyHint}{readOnly ? "" : "; leave empty to keep it"})</span> : null}</label>
        <InputText id="portal-key" type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} className="w-full" placeholder={s.hasKey ? "••••••••••••••••" : "Paste the key you were given"} autoComplete="new-password" disabled={readOnly} /></div>
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-mailbox">Mailbox</label>
        <InputText id="portal-mailbox" value={form.mailbox} onChange={(e) => setForm({ ...form, mailbox: e.target.value })} className="w-40" maxLength={31} disabled={readOnly} /></div>
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-prefix">Report link prefix (QR code on reports)</label>
        <InputText id="portal-prefix" value={form.reportPrefix} onChange={(e) => setForm({ ...form, reportPrefix: e.target.value })} className="w-full" placeholder="https://your-hospital.sehatsys.com/report/" autoComplete="off" maxLength={150} disabled={readOnly} />
        <div className="text-xs text-gray-500 mt-1">
          Each new report gets its own link: this prefix followed by a random 24-digit number, for example{" "}
          <span className="font-mono break-all">{(form.reportPrefix.trim() || "https://your-hospital.sehatsys.com/report/") + "482915067338104925716403"}</span>.
          The link is printed in the report's QR code and saved with the report, which synchronises to the online server; the online
          server shows the report at that link once it is published here. Leave empty to keep the previous QR code. Reports already
          printed keep their link.
        </div></div>

      {readOnly ? (
        <div className="flex items-end gap-2">
          <div><label className="block text-sm font-medium mb-1" htmlFor="portal-lock">Lock password</label>
            <InputText id="portal-lock" type="password" value={lock.password} onChange={(e) => setLock({ ...lock, password: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && lock.password) unlock(); }} autoComplete="off" /></div>
          <Button label="Unlock to edit" icon="pi pi-lock-open" onClick={unlock} loading={busy} disabled={!lock.password} />
        </div>
      ) : (
        <>
          {s.locked && (
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={lock.changePassword} onChange={(e) => setLock({ ...lock, changePassword: e.target.checked, newPassword: "", confirm: "" })} /> Also change the lock password
            </label>
          )}
          {showNewPassword && (
            <div className="p-3 rounded border border-amber-200 bg-amber-50 space-y-2">
              <div className="text-sm text-amber-900">{s.locked ? "New lock password." : "Saving locks these settings. Choose a lock password: without it nobody can change them again. Keep it safe; it cannot be recovered."}</div>
              <div className="flex gap-2 flex-wrap">
                <InputText type="password" value={lock.newPassword} onChange={(e) => setLock({ ...lock, newPassword: e.target.value })} placeholder="Lock password (min. 8)" autoComplete="new-password" aria-label="New lock password" />
                <InputText type="password" value={lock.confirm} onChange={(e) => setLock({ ...lock, confirm: e.target.value })} placeholder="Type it again" autoComplete="new-password" aria-label="Confirm lock password" />
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <Button label={s.locked ? "Save" : "Save and lock"} icon="pi pi-lock" onClick={save} loading={busy} />
            {s.locked && <Button label="Lock again without saving" icon="pi pi-times" outlined onClick={relock} disabled={busy} />}
          </div>
        </>
      )}

      <div className="pt-3 border-t">
        <div className="text-sm font-medium mb-1">Outbox on this computer</div>
        <div className="text-sm text-gray-600">Waiting to send: <b>{(o.queued || 0) + (o.uploading || 0)}</b> · Failed: <b className={o.failedCount ? "text-red-700" : ""}>{o.failedCount || 0}</b></div>
        {(o.failed || []).length > 0 && (
          <div className="mt-2 space-y-1">
            {o.failed.slice(0, 20).map((j) => <div key={j.reportId} className="text-xs p-2 rounded bg-red-50 text-red-800"><b>{j.reportId}</b>: {j.lastError}</div>)}
            <Button label="Try the failed ones again" icon="pi pi-refresh" size="small" outlined onClick={retry} loading={busy} />
          </div>
        )}
        <Button label="Refresh" icon="pi pi-sync" size="small" text onClick={load} className="mt-1" />
      </div>
    </div>
  );
};
