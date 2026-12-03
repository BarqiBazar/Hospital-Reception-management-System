import { useContext, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { errorText } from "../api/lmApi";

const EMAIL_OK = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[A-Za-z]{2,}$/;

/** What the chip says, from the delivery facts stored on the report (`reportPortal`). null = the patient e-mail feature is not in use for this report. */
export const portalChip = (p) => {
  if (!p) return null;
  if (p.state === "failed" || p.emailStatus === "failed") return { label: "Failed, tap to retry", severity: "danger" };
  if (p.state === "queued" || p.emailStatus === "queued") return { label: "Waiting to send", severity: "warning" };
  if (p.emailStatus === "sent") return { label: "Sent to patient", severity: "success" };
  if (p.emailStatus === "pending") return { label: "Email pending", severity: "info" };
  if (p.emailStatus === "not_requested") return { label: "Link only (no email)", severity: "secondary" };
  return { label: "Waiting to send", severity: "warning" };
};

/**
 * The patient-portal state of one published report: a status chip, the private link with a Copy button (so staff can send it by WhatsApp),
 * and "Resend email" (with an optional corrected address). `resend(email)` is the screen's API call; `onChanged` reloads the list.
 */
export const PortalStatus = ({ portal: given, published = false, resend, canResend = true, onChanged }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  // A published report the service has not seen (published before the feature was turned on) shows "Not sent" with the resend action.
  const portal = given || (published ? {} : null);
  const chip = given ? portalChip(given) : (published ? { label: "Not sent to patient", severity: "secondary" } : null);
  if (!chip) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(portal.url); showGlobalToast({ severity: "success", summary: "Link copied", detail: "Paste it into WhatsApp or a message.", life: 2500 }); }
    catch (e) { showGlobalToast({ severity: "warn", summary: "Copy", detail: "Could not copy. Select the link in the dialog instead.", life: 4000 }); }
  };
  const send = async () => {
    const typed = email.trim();
    if (typed && !EMAIL_OK.test(typed)) { showGlobalToast({ severity: "warn", summary: "Email", detail: "That email address is not valid.", life: 4000 }); return; }
    setBusy(true);
    try { await resend(typed || undefined); setOpen(false); showGlobalToast({ severity: "success", summary: "Patient report", detail: "Queued. It is sent in a moment.", life: 3000 }); onChanged && onChanged(); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not send", detail: errorText(e), life: 6000 }); } finally { setBusy(false); }
  };
  return (
    <div className="text-xs mt-1" data-testid="portal-status">
      <Tag value={chip.label} severity={chip.severity} style={{ cursor: canResend && chip.severity === "danger" ? "pointer" : undefined }} onClick={() => { if (canResend && chip.severity === "danger") setOpen(true); }} />
      {portal.url ? <div className="mt-1 flex items-center gap-1"><Button icon="pi pi-copy" label="Copy link" size="small" text onClick={copy} className="p-0" /></div> : null}
      {portal.error ? <div className="text-red-700 mt-1" title={portal.error}>{portal.error.slice(0, 80)}</div> : null}
      {canResend ? <div><Button label={given ? "Resend email" : "Send to patient"} icon="pi pi-send" size="small" text onClick={() => setOpen(true)} className="p-0" /></div> : null}
      <Dialog header="Resend report email" visible={open} onHide={() => setOpen(false)} style={{ width: "28rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setOpen(false)} /><Button label="Send" icon="pi pi-send" onClick={send} loading={busy} /></div>}>
        <div className="space-y-2 text-sm">
          <p className="m-0 text-gray-600">The patient gets the private link by email. Leave the address empty to use the one saved on the patient, or type a corrected one.</p>
          <InputText value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="patient@example.com (optional)" className="w-full" maxLength={120} />
          {portal.url ? <div className="text-xs text-gray-500 break-all">Link: {portal.url}</div> : null}
        </div>
      </Dialog>
    </div>
  );
};
