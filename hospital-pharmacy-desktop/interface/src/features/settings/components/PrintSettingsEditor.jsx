import { useState, useEffect, useRef, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { SelectButton } from "primereact/selectbutton";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { FeeReceipt } from "@/features/feecollection/components/FeeReceipt";
import { PrescriptionSlip } from "@/features/feecollection/components/PrescriptionSlip";
import { OutDoorTicket } from "@/features/feecollection/components/OutDoorTicket";
import { ReportAddressCard } from "./ReportAddressCard";
import { PayLaterCard } from "./PayLaterCard";

// A representative transaction so the preview shows real-looking content.
const SAMPLE = {
  receiptNumber: "T-1024-2026", orderNumber: "T-1024-2026", tokenNumber: 7,
  patient_name: "Imran Ali", patient_ref: "P-018", patient_phone: "0300-1234567",
  patient_gender: "male", patient_age: 34, patient_type: "Civil", patient_district: "Bagh",
  category: { name: "General OPD", code: "general", billingType: "flat" },
  opd: { name: "General OPD" }, doctor: { name: "Ahmed Khan", specialization: "Medicine" },
  fee: { base: 20, tests: [{ name: "CBC", price: 400 }], discount: 0, total: 420 }, grandTotal: 420,
  paymentMethod: "cash", paymentStatus: "paid", createdByUser: { name: "Reception One" }, createdAt: new Date().toISOString(),
};

const DOC_OPTIONS = [
  { label: "OPD Ticket", value: "ticket" },
  { label: "Invoice", value: "receipt" },
  { label: "Slip", value: "slip" },
];

/**
 * The text that ACTUALLY prints when a field is left empty — written INTO the field, so the admin
 * edits the real line instead of guessing what a blank one turns into. (The fallbacks mirror the
 * slip components: header falls back to the footer line, the invoice note and signature label have
 * built-in defaults, the slip footer falls back to the shared footer.)
 */
const effectiveTextOf = (settings) => {
  const footer = settings?.receiptFooter || "Government of Azad Jammu & Kashmir — Health Department";
  const phone = `${settings?.clinicContactNumber || ""}`.trim();
  return {
    receiptHeaderLine: settings?.receiptHeaderLine || footer,
    receiptFooter: footer,
    invoiceFooter: settings?.invoiceFooter || "This is a computer-generated receipt.",
    slipFooter: settings?.slipFooter || footer,
    emergencyText: settings?.emergencyText || (phone ? `In Emergency, contact: ${phone}` : ""),
    signatureLabel: settings?.signatureLabel || "Doctor's Signature",
  };
};

/**
 * HOISTED on purpose: defined inside the editor, this closure was a NEW component type every render,
 * so React unmounted and remounted the input on each keystroke — the field lost focus after every
 * character typed. At module scope the type is stable and typing behaves.
 */
const Field = ({ label, k, form, setField, canEdit, autoFilled, hint, textarea }) => (
  <div className="flex flex-col gap-1">
    <label className="text-sm font-medium flex items-center gap-2">
      {label}
      {autoFilled && <span className="text-[10px] font-semibold rounded px-1.5 py-0.5" style={{ background: "#f0fdf4", color: "#15803d" }}>auto-filled — edit freely</span>}
    </label>
    {textarea
      ? <InputTextarea value={form[k]} onChange={(e) => setField(k, e.target.value)} rows={2} autoResize disabled={!canEdit} placeholder={hint} />
      : <InputText value={form[k]} onChange={(e) => setField(k, e.target.value)} disabled={!canEdit} placeholder={hint} />}
  </div>
);

/**
 * Receipt & Print text editor — the header (authority) line and every footer that appears on the
 * invoice, the OPD ticket and the prescription slip, with a live preview. The fields open PRE-FILLED
 * with the text that currently prints (stored value, or its printed fallback), so nothing is a blank
 * box: edit, Save, done. Editable by the Super Admin and the MS; draft-and-Save like the Printing tab.
 */
export const PrintSettingsEditor = () => {
  const { isAdmin, userPermissions } = useAuth();
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const canEdit = isAdmin || userPermissions?.settings?.view || userPermissions?.visitcategories?.edit;

  const [saved, setSaved] = useState(effectiveTextOf(null));
  const [form, setForm] = useState(effectiveTextOf(null));
  const [doc, setDoc] = useState("ticket");
  const [saving, setSaving] = useState(false);

  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  // Value-keyed, ref-guarded sync (the PrinterSelector pattern): a settings refetch returning the
  // same text under a new object identity never wipes an in-progress draft.
  const settingsJson = JSON.stringify([
    settings?.receiptHeaderLine, settings?.receiptFooter, settings?.invoiceFooter,
    settings?.slipFooter, settings?.emergencyText, settings?.signatureLabel, settings?.clinicContactNumber,
  ]);
  useEffect(() => {
    const fresh = effectiveTextOf(settings);
    setSaved(fresh);
    if (!dirtyRef.current) setForm(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsJson]);

  const setField = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  // Which fields are showing an auto-written default rather than a stored value.
  const autoFilled = (k) => !`${settings?.[k] || ""}`.trim() && !!`${form[k] || ""}`.trim() && form[k] === saved[k];
  const livePreviewSettings = { ...(settings || {}), ...form };

  const save = async () => {
    setSaving(true);
    try {
      const res = await settingsApi.updatePrint(form);
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      setSaved(form);
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Receipt & print text updated on every desk.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Not saved", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    } finally {
      setSaving(false);
    }
  };

  const fieldProps = { form, setField, canEdit };

  return (
    <div className="space-y-3">
      {/* ===== Save bar — same shape as the Printing tab, so the two sections work identically ===== */}
      <div className="rounded-xl p-3 flex items-center gap-3 flex-wrap" style={{ background: "#f8fafc", border: "1px solid #e2e8f0" }}>
        <div className="min-w-0 flex-1">
          <div className="font-semibold flex items-center gap-2 flex-wrap">
            Receipt &amp; print text
            {dirty && <Tag severity="warning" icon="pi pi-pencil" value="Unsaved changes" />}
            {!canEdit && <Tag severity="info" icon="pi pi-lock" value="Read-only" />}
          </div>
          <div className="text-sm text-gray-500">
            Empty lines open pre-filled with the text that currently prints — edit and Save.
          </div>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Button label="Reset to defaults" icon="pi pi-refresh" text size="small" disabled={saving}
              onClick={() => setForm(effectiveTextOf({ clinicContactNumber: settings?.clinicContactNumber }))} />
            <Button label="Discard" icon="pi pi-undo" severity="secondary" outlined size="small" disabled={!dirty || saving} onClick={() => setForm(saved)} />
            <Button label="Save" icon="pi pi-check" size="small" loading={saving} disabled={!dirty} onClick={save} />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* ===== Editor ===== */}
        <div className="space-y-3">
          <div className="card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <i className="pi pi-crown" style={{ color: "#2563eb" }} />
              <span className="font-semibold text-sm">Header — who stands behind the document</span>
            </div>
            <Field {...fieldProps} label="Authority line (top of every ticket / receipt)" k="receiptHeaderLine"
              autoFilled={autoFilled("receiptHeaderLine")} hint="e.g. Government of AJK — Health Department" />
            <div className="text-xs text-gray-400">
              Prints above the hospital name on the OPD ticket, history sheet and lab receipt.
            </div>
          </div>

          <div className="card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <i className="pi pi-align-center" style={{ color: "#2563eb" }} />
              <span className="font-semibold text-sm">Footers — the bottom lines</span>
            </div>
            <Field {...fieldProps} label="Footer line (all documents)" k="receiptFooter"
              autoFilled={autoFilled("receiptFooter")} hint="e.g. Government of AJK — Health Department" />
            <Field {...fieldProps} label="Invoice note (bottom of the fee invoice)" k="invoiceFooter"
              autoFilled={autoFilled("invoiceFooter")} hint="This is a computer-generated receipt." />
            <Field {...fieldProps} label="Prescription slip footer" k="slipFooter"
              autoFilled={autoFilled("slipFooter")} hint="Falls back to the footer line above" />
          </div>

          <div className="card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <i className="pi pi-heart" style={{ color: "#2563eb" }} />
              <span className="font-semibold text-sm">Slip extras</span>
            </div>
            <Field {...fieldProps} label="Emergency / referral line" k="emergencyText" textarea
              autoFilled={autoFilled("emergencyText")} hint="e.g. In Emergency, admit at DHQ Hospital, Bagh — 05823-920001" />
            <Field {...fieldProps} label="Signature label (when no doctor is named)" k="signatureLabel"
              autoFilled={autoFilled("signatureLabel")} hint="Doctor's Signature" />
          </div>

          {/* Saved on its own (Super Admin only): it is not print text. */}
          <ReportAddressCard />
          <PayLaterCard />

          {/* Desk doc types, page preferences and printers live in ONE place — the Printing section —
              so there is exactly one source of truth for the print policy. */}
          <div className="text-xs text-gray-400 px-1">
            <i className="pi pi-info-circle mr-1" />
            Looking for desk formats (Thermal / A5 / A4), orientation, margins or copies? They are in the
            <b> Printing</b> section.
          </div>
        </div>

        {/* ===== Live preview ===== */}
        <div className="space-y-2 lg:sticky lg:top-24">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-sm font-semibold text-gray-500"><i className="pi pi-eye mr-1" />Live preview — updates as you type</span>
            <SelectButton value={doc} options={DOC_OPTIONS} onChange={(e) => e.value && setDoc(e.value)} allowEmpty={false} />
          </div>
          <div className="print-backdrop rounded-lg" style={{ background: "#eef2f6", maxHeight: "68vh", overflow: "auto", padding: 12 }}>
            <div className="flex justify-center">
              <div className="doc-sheet" style={{ background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6, padding: "14px 12px", width: "100%", maxWidth: doc === "ticket" ? 340 : 460 }}>
                {doc === "ticket"
                  ? <OutDoorTicket transaction={SAMPLE} settings={livePreviewSettings} compact />
                  : doc === "receipt"
                    ? <FeeReceipt transaction={SAMPLE} settings={livePreviewSettings} />
                    : <PrescriptionSlip transaction={SAMPLE} settings={livePreviewSettings} />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
