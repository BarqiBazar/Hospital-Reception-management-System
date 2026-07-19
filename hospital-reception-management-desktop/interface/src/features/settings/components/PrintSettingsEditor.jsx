import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { FeeReceipt } from "@/features/feecollection/components/FeeReceipt";
import { PrescriptionSlip } from "@/features/feecollection/components/PrescriptionSlip";

// A representative transaction so the preview shows real-looking content.
const SAMPLE = {
  receiptNumber: "T-1024-2026", orderNumber: "T-1024-2026", tokenNumber: 7,
  patient_name: "Imran Ali", patient_ref: "P-018", patient_phone: "0300-1234567",
  category: { name: "General OPD", code: "general", billingType: "flat" },
  opd: { name: "General OPD" }, doctor: { name: "Ahmed Khan", specialization: "Medicine" },
  fee: { base: 20, tests: [{ name: "CBC", price: 400 }], discount: 0, total: 420 }, grandTotal: 420,
  paymentMethod: "cash", paymentStatus: "paid", createdByUser: { name: "Reception One" }, createdAt: new Date().toISOString(),
};

const DOC_OPTIONS = [{ label: "Invoice", value: "receipt" }, { label: "Slip", value: "slip" }];

/**
 * Receipt & Print editor — set the text that appears on the fee invoice and the prescription slip
 * (footer lines, emergency note, signature label), with a live preview. Editable by the Super Admin
 * and the MS.
 */
export const PrintSettingsEditor = () => {
  const { isAdmin, userPermissions } = useAuth();
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const canEdit = isAdmin || userPermissions?.settings?.view || userPermissions?.visitcategories?.edit;

  const [form, setForm] = useState({ receiptFooter: "", invoiceFooter: "", slipFooter: "", emergencyText: "", signatureLabel: "" });
  const [doc, setDoc] = useState("receipt");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm({
      receiptFooter: settings?.receiptFooter || "",
      invoiceFooter: settings?.invoiceFooter || "",
      slipFooter: settings?.slipFooter || "",
      emergencyText: settings?.emergencyText || "",
      signatureLabel: settings?.signatureLabel || "",
    });
  }, [settings]);

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const livePreviewSettings = { ...(settings || {}), ...form };

  const save = async () => {
    setSaving(true);
    try {
      const res = await settingsApi.updatePrint(form);
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Receipt & print text updated.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    } finally {
      setSaving(false);
    }
  };

  const Field = ({ label, k, hint, textarea }) => (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium">{label}</label>
      {textarea
        ? <InputTextarea value={form[k]} onChange={(e) => set(k, e.target.value)} rows={2} autoResize disabled={!canEdit} placeholder={hint} />
        : <InputText value={form[k]} onChange={(e) => set(k, e.target.value)} disabled={!canEdit} placeholder={hint} />}
    </div>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* Editor */}
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <i className="pi pi-pencil" style={{ color: "#2563eb" }} />
          <span className="font-semibold">Receipt &amp; Print Text</span>
          {!canEdit ? <span className="text-xs text-gray-400 ml-auto">Read-only</span> : null}
        </div>
        <Field label="Footer line (shown on both)" k="receiptFooter" hint="e.g. Government of AJK — Health Department" />
        <Field label="Invoice note (bottom of the fee invoice)" k="invoiceFooter" hint="Default: This is a computer-generated invoice." />
        <Field label="Prescription slip footer" k="slipFooter" hint="Leave blank to use the footer line above" />
        <Field label="Emergency / referral line (slip)" k="emergencyText" hint="e.g. In Emergency, admit at DHQ Hospital, Bagh — 05823-920001" textarea />
        <Field label="Signature label (when no doctor)" k="signatureLabel" hint="Default: Doctor's Signature" />
        {canEdit && (
          <Button label="Save Print Settings" icon="pi pi-check" onClick={save} loading={saving} className="mt-1" />
        )}
      </div>

      {/* Live preview */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-gray-500">Live preview</span>
          <SelectButton value={doc} options={DOC_OPTIONS} onChange={(e) => e.value && setDoc(e.value)} allowEmpty={false} />
        </div>
        <div className="print-backdrop" style={{ maxHeight: "70vh", overflow: "auto" }}>
          <div className="doc-sheet" style={{ transform: "scale(0.92)", transformOrigin: "top center" }}>
            {doc === "receipt"
              ? <FeeReceipt transaction={SAMPLE} settings={livePreviewSettings} />
              : <PrescriptionSlip transaction={SAMPLE} settings={livePreviewSettings} />}
          </div>
        </div>
      </div>
    </div>
  );
};
