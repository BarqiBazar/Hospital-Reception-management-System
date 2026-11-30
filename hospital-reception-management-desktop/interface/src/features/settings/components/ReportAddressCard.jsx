import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";
import { settingsApi } from "@/features/settings/api/settingApi";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const CHOICES = [
  { label: "Report QR", value: "report" },
  { label: "Patient ID QR", value: "patient" },
];

/**
 * The ONE QR code on laboratory receipts: which code it holds (report download, or the patient ID as on the other desks),
 * and for the report code, the web address inside it. Shows the address actually in use, because a printed link cannot be
 * changed afterwards. Only the Super Admin may change either.
 */
export const ReportAddressCard = () => {
  const { isAdmin } = useAuth();
  const { setSettings } = useSettings() || {};
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [info, setInfo] = useState(null);     // { configured, effective, source, publicPort, labReceiptQr }
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const load = async () => {
    try { const r = await settingsApi.getReportAddress(); setInfo(r); setValue(r.configured || ""); }
    catch { setInfo(null); }
  };
  useEffect(() => { load(); }, []);

  const fail = (e) => showGlobalToast({ severity: "error", summary: "Not saved", detail: e?.response?.data?.message || "Could not save.", life: 4000 });

  const choose = async (labReceiptQr) => {
    if (!labReceiptQr || labReceiptQr === info.labReceiptQr) return;
    setChoosing(true);
    try {
      const res = await settingsApi.updatePrint({ labReceiptQr });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      await load();
      showGlobalToast({ severity: "success", summary: "Saved", detail: `Laboratory receipts now carry the ${labReceiptQr === "report" ? "report" : "patient ID"} QR, on every desk.`, life: 3500 });
    } catch (e) { fail(e); } finally { setChoosing(false); }
  };

  const save = async () => {
    setSaving(true);
    try {
      await settingsApi.updatePrint({ reportBaseUrl: value.trim() });
      await load();
      showGlobalToast({ severity: "success", summary: "Saved", detail: "New laboratory receipts use this address.", life: 3000 });
    } catch (e) { fail(e); } finally { setSaving(false); }
  };

  if (!info) return null;
  const report = info.labReceiptQr !== "patient";
  return (
    <div className="card p-4 space-y-2">
      <div className="flex items-center gap-2">
        <i className="pi pi-qrcode" style={{ color: "#2563eb" }} />
        <span className="font-semibold text-sm">QR code on laboratory receipts</span>
      </div>
      <SelectButton value={info.labReceiptQr} options={CHOICES} onChange={(e) => choose(e.value)} allowEmpty={false}
        disabled={!isAdmin || choosing} aria-label="QR code on laboratory receipts" />
      <div className="text-xs text-gray-600">
        {report
          ? "The patient scans it with their phone, types their CNIC and downloads the report, once the fee is fully paid and the report is approved."
          : "The same patient ID code as on the other desks' tickets: reception scans it to open the patient. No report link is printed."}
      </div>

      {report && (
        <>
          <label className="text-sm font-medium block pt-1" htmlFor="report-address">Report link web address</label>
          <div className="flex gap-2">
            <InputText id="report-address" value={value} onChange={(e) => setValue(e.target.value)} disabled={!isAdmin} className="flex-1"
              placeholder="https://reports.your-hospital.example (leave empty for hospital network only)" />
            {isAdmin && <Button label="Save address" icon="pi pi-check" size="small" loading={saving} disabled={value.trim() === (info.configured || "")} onClick={save} />}
          </div>
          <div className="text-xs text-gray-600">
            Receipts printed now point to <b className="font-mono">{info.effective || "— no network address found —"}</b>
          </div>
          {info.source !== "configured" && (
            <div className="text-xs rounded p-2" style={{ background: "#fffbeb", color: "#b45309" }}>
              <i className="pi pi-exclamation-triangle mr-1" />
              Patients can open this link only while connected to the hospital network, and it stops working if the server's
              address changes. For scanning from anywhere, set up a public https address that forwards to port {info.publicPort} on
              the server computer, then enter it here before printing receipts for patients.
            </div>
          )}
        </>
      )}
      {!isAdmin && <div className="text-xs text-gray-400"><i className="pi pi-lock mr-1" />Only the Super Admin can change this.</div>}
    </div>
  );
};

export default ReportAddressCard;
