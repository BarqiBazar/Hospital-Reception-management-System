import { useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Checkbox } from "primereact/checkbox";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmsApi, errorText } from "../../api/lmsApi";
import { buildLabelHtml } from "../../utils/labelHtml";

const SHOW = [
  ["patientName", "Patient name"], ["patientId", "Patient ID"], ["orderNumber", "Order number"],
  ["sampleType", "Sample type"], ["collectedAt", "Collection time"], ["tests", "Test codes"],
];

/** Sample label size and content (Code 128). Printer-specific setup is not part of this: the label prints at the size set here. */
export const LabelTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { (async () => { try { const l = await lmsApi.config.label(); setForm({ widthMm: String(l.widthMm), heightMm: String(l.heightMm), show: l.show, isDefault: l.isDefault }); } catch (e) { setError(errorText(e)); } })(); }, []);

  const label = form ? { widthMm: Number(form.widthMm) || 50, heightMm: Number(form.heightMm) || 30, show: form.show } : null;
  // Obviously fake preview data (never a real patient).
  const previewHtml = useMemo(() => {
    if (!label) return "";
    try {
      return buildLabelHtml({ barcodeValue: "L-000000-0000", sampleId: "L-000000-0000", patientName: "Preview Patient", patientRef: "P-000000", orderNumber: "R-0000", sampleType: "Sample type", collectedAt: new Date().toISOString(), tests: [{ lineNo: 1, code: "TEST1", name: "Test 1" }, { lineNo: 2, code: "TEST2", name: "Test 2" }], label });
    } catch (e) { return ""; }
  }, [form]);   // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setError("");
    try {
      const saved = await lmsApi.config.saveLabel({ widthMm: Number(form.widthMm), heightMm: Number(form.heightMm), show: form.show });
      setForm({ widthMm: String(saved.widthMm), heightMm: String(saved.heightMm), show: saved.show, isDefault: saved.isDefault });
      showGlobalToast({ severity: "success", summary: "Label", detail: "Label settings saved.", life: 3000 });
    } catch (e) { setError(errorText(e)); }
  };

  if (!form) return error ? <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : <div className="text-sm text-gray-500">Loading…</div>;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="space-y-3">
        <p className="text-sm text-gray-500">Each sample prints one label with a Code 128 barcode of the sample ID. Set the label size that matches your label stock. {form.isDefault && <strong>(Default size shown; save to keep your own.)</strong>}</p>
        {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div><label className="block text-sm font-medium mb-1">Width (mm, 20-120)</label><InputText value={form.widthMm} onChange={(e) => setForm({ ...form, widthMm: e.target.value })} className="w-full" inputMode="numeric" /></div>
          <div><label className="block text-sm font-medium mb-1">Height (mm, 10-100)</label><InputText value={form.heightMm} onChange={(e) => setForm({ ...form, heightMm: e.target.value })} className="w-full" inputMode="numeric" /></div>
        </div>
        <div>
          <div className="text-sm font-medium mb-1">Printed on the label (the barcode and sample ID are always printed)</div>
          <div className="grid grid-cols-2 gap-2">{SHOW.map(([k, t]) => (
            <label key={k} className="flex items-center gap-2 text-sm"><Checkbox checked={!!form.show[k]} onChange={(e) => setForm({ ...form, show: { ...form.show, [k]: e.checked } })} />{t}</label>
          ))}</div>
        </div>
        <Button label="Save label settings" icon="pi pi-check" onClick={save} />
      </div>
      <div>
        <div className="text-sm font-medium mb-1">Preview ({label.widthMm} × {label.heightMm} mm, example data)</div>
        <div className="border rounded bg-gray-100 p-3 overflow-auto">
          <iframe title="Label preview" srcDoc={previewHtml} style={{ width: `${label.widthMm * 3.78 + 6}px`, height: `${label.heightMm * 3.78 + 6}px`, border: "1px solid #999", background: "#fff" }} />
        </div>
      </div>
    </div>
  );
};
