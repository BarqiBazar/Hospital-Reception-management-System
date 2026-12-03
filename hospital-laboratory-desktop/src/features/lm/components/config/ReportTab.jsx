import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";

const FIELDS = [
  ["labName", "Laboratory name", 120], ["address", "Address line", 200], ["phone", "Contact number", 60], ["email", "Email", 120],
];
/** The report footer line: fixed, printed on every laboratory report, never edited here. */
const FOOTER_NOTE = "Powered by DoonKhav Technologies - 0316-9284259 - doonkhav.com";

/** Header and footer text printed on every report PDF. Empty until entered here; nothing is invented. Latin characters only (PDF fonts). */
export const ReportTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => { (async () => { try { setForm(await lmApi.config.reportSettings()); } catch (e) { setError(errorText(e)); } })(); }, []);
  const save = async () => {
    setError("");
    try {
      const body = Object.fromEntries(FIELDS.map(([k]) => [k, form[k] || ""]));
      setForm(await lmApi.config.saveReportSettings(body));
      showGlobalToast({ severity: "success", summary: "Report", detail: "Report header and footer saved. New reports use them.", life: 3500 });
    } catch (e) { setError(errorText(e)); }
  };
  if (!form) return error ? <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div> : <div className="text-sm text-gray-500">Loading…</div>;
  return (
    <div className="max-w-2xl space-y-3">
      <p className="text-sm text-gray-500">The Government of AJK letterhead and both emblems are built in. The hospital name at the top of every report is taken from the system configuration (Hospital Name){form.hospitalName ? <>: <strong>{form.hospitalName}</strong></> : null}. The lines below are printed under it. The footer line is fixed and is always printed on every laboratory report. Reports already generated keep the text they were made with. Use Latin letters, digits and common punctuation only (the PDF fonts cannot show other scripts).</p>
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
      {FIELDS.map(([k, t, max]) => (
        <div key={k}><label className="block text-sm font-medium mb-1">{t}</label><InputText value={form[k] || ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} className="w-full" maxLength={max} /></div>
      ))}
      <div><label className="block text-sm font-medium mb-1">Footer note <span className="text-xs text-gray-500 font-normal">(fixed - printed on every report)</span></label><InputText value={FOOTER_NOTE} readOnly disabled className="w-full" aria-label="Footer note (fixed)" /></div>
      <Button label="Save report settings" icon="pi pi-check" onClick={save} />
    </div>
  );
};
