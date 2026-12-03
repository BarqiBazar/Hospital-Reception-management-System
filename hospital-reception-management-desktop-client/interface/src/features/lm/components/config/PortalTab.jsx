import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";

/**
 * Patient report e-mail (Super Admin). Where the hospital's report service is, the secret key, and the mailbox. Each published
 * report is sent there in the background (retrying until it works); the service e-mails the patient a private link.
 * The key is never shown again after it is saved: only whether one exists and its last 4 characters.
 */
export const PortalTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ apiBase: "", mailbox: "labreport", apiKey: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (d) => { setData(d); setForm({ apiBase: d.settings.apiBase || "", mailbox: d.settings.mailbox || "labreport", apiKey: "" }); };
  const load = async () => { try { apply(await lmApi.config.portal()); } catch (e) { setError(errorText(e)); } };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setError(""); setBusy(true);
    try {
      apply(await lmApi.config.savePortal({ apiBase: form.apiBase, mailbox: form.mailbox, ...(form.apiKey.trim() ? { apiKey: form.apiKey } : {}) }));
      showGlobalToast({ severity: "success", summary: "Patient e-mail", detail: "Saved. Published reports are now sent to the patients.", life: 3500 });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const retry = async () => {
    setBusy(true);
    try { const r = await lmApi.config.retryPortalFailed(); apply(r); showGlobalToast({ severity: "info", summary: "Patient e-mail", detail: `${r.retried} report(s) queued again.`, life: 3000 }); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  if (!data) return error ? <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : <div className="text-sm text-gray-500">Loading…</div>;
  const s = data.settings; const o = data.outbox || {};
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-sm text-gray-500">Every published laboratory report is sent to the hospital's report service, which e-mails the patient a private link (the PDF is not attached). If the internet is down the reports wait here and are sent when it is back. The patient's e-mail address is entered at registration (optional); without one, only the link is made and staff can copy it.</p>
      <div className="text-sm">Status: {s.configured ? <b className="text-green-700">on</b> : <b className="text-gray-600">off - enter the address and the key to turn it on</b>}</div>
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-base">Report service address</label>
        <InputText id="portal-base" value={form.apiBase} onChange={(e) => setForm({ ...form, apiBase: e.target.value })} className="w-full" placeholder="https://your-hospital.sehatsys.com" autoComplete="off" /></div>
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-key">Secret key {s.hasKey ? <span className="text-xs text-gray-500 font-normal">(saved, ends with {s.keyHint}; leave empty to keep it)</span> : null}</label>
        <InputText id="portal-key" type="password" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} className="w-full" placeholder={s.hasKey ? "••••••••••••••••" : "Paste the key you were given"} autoComplete="new-password" /></div>
      <div><label className="block text-sm font-medium mb-1" htmlFor="portal-mailbox">Mailbox</label>
        <InputText id="portal-mailbox" value={form.mailbox} onChange={(e) => setForm({ ...form, mailbox: e.target.value })} className="w-40" maxLength={31} /></div>
      <Button label="Save" icon="pi pi-check" onClick={save} loading={busy} />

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
