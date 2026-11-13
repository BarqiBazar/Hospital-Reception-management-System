import { useCallback, useContext, useEffect, useState } from "react";
import printJS from "print-js";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { SelectButton } from "primereact/selectbutton";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmsApi, errorText } from "../api/lmsApi";
import { DESK_FILTERS, STAGES, deskAction, downloadBlob, openBlob, pdfName } from "../utils/reportHelpers";
import { fmtTime } from "../utils/resultHelpers";

/**
 * Reception: finalized laboratory reports only. A report appears here when the laboratory has published it. The
 * receptionist can view, print or download the PDF and then confirm that the patient received it. Raw results, samples
 * and laboratory configuration are never shown. A report replaced by a correction is marked and cannot be opened.
 */
export const ReceptionReports = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [stage, setStage] = useState("pending");
  const [orderNumber, setOrderNumber] = useState("");
  const [patientRef, setPatientRef] = useState("");
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { setRows(await lmsApi.reports.desk(orderNumber || patientRef ? { orderNumber: orderNumber.trim(), patientRef: patientRef.trim() } : { stage })); }
    catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Reports", detail: errorText(e), life: 6000 }); }
  }, [stage, orderNumber, patientRef, showGlobalToast]);
  useEffect(() => { load(); }, [stage]);   // eslint-disable-line react-hooks/exhaustive-deps

  const fetchBlob = async (row) => {
    setBusy(`${row.transactionId}:${row.lineNo}`);
    try { const b = await lmsApi.reports.deskFile(row.transactionId, row.lineNo); await load(); return b; }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not open the report", detail: errorText(e), life: 7000 }); await load(); return null; }
    finally { setBusy(""); }
  };
  const view = async (row) => { const b = await fetchBlob(row); if (b) openBlob(b, pdfName(row)); };
  const download = async (row) => { const b = await fetchBlob(row); if (b) downloadBlob(b, pdfName(row)); };
  const print = async (row) => {
    const b = await fetchBlob(row);
    if (!b) return;
    const url = URL.createObjectURL(new Blob([b], { type: "application/pdf" }));
    printJS({ printable: url, type: "pdf", onLoadingEnd: () => setTimeout(() => URL.revokeObjectURL(url), 30000), onError: () => URL.revokeObjectURL(url) });
  };
  const confirm = async (row) => {
    setBusy(`${row.transactionId}:${row.lineNo}`);
    try { await lmsApi.reports.confirm(row.transactionId, row.lineNo); showGlobalToast({ severity: "success", summary: "Receipt confirmed", life: 3000 }); await load(); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not confirm", detail: errorText(e), life: 6000 }); await load(); } finally { setBusy(""); }
  };

  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-file-pdf" style={{ color: "#2563eb" }} />Lab Reports</h2>
        <p className="text-sm text-gray-500">Reports published by the laboratory. Open the report, give it to the patient, then confirm receipt.</p>
      </div>
      <div className="border rounded p-3 space-y-3">
        <SelectButton value={stage} options={DESK_FILTERS} onChange={(e) => { if (e.value !== null && e.value !== undefined) { setOrderNumber(""); setPatientRef(""); setStage(e.value); } }} />
        <div className="flex flex-wrap gap-2 items-center">
          <InputText value={orderNumber} onChange={(e) => { setOrderNumber(e.target.value); setPatientRef(""); }} onKeyDown={(e) => e.key === "Enter" && load()} placeholder="Order (receipt) number" className="w-56 font-mono" />
          <InputText value={patientRef} onChange={(e) => { setPatientRef(e.target.value); setOrderNumber(""); }} onKeyDown={(e) => e.key === "Enter" && load()} placeholder="Patient ID" className="w-48 font-mono" />
          <Button label="Search" icon="pi pi-search" onClick={load} disabled={!orderNumber.trim() && !patientRef.trim()} />
          <Button label="Refresh" icon="pi pi-refresh" text onClick={load} />
        </div>
      </div>
      {rows && rows.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">No reports here.</div>}
      {rows && rows.length > 0 && (
        <table className="w-full text-sm border rounded">
          <thead><tr className="text-left text-xs text-gray-500 bg-gray-50"><th className="p-2">Order</th><th>Patient</th><th>Test</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const st = STAGES[r.stage] || { label: r.stage, severity: "info" }; const act = deskAction(r, can); const key = `${r.transactionId}:${r.lineNo}`;
              return (
                <tr key={key} className="border-t align-top">
                  <td className="p-2 font-mono">{r.orderNumber}<div className="text-xs text-gray-500">token {r.token ?? "-"}</div></td>
                  <td>{r.patient?.name || "Walk-in"}<div className="text-xs text-gray-500">{r.patient?.patientRef || ""}</div></td>
                  <td>{r.testName}</td>
                  <td><Tag value={st.label} severity={st.severity} />
                    <div className="text-xs text-gray-500 mt-1">Published {fmtTime(r.publishedAt)}{r.confirmedAt ? ` · confirmed ${fmtTime(r.confirmedAt)}` : ""}</div>
                    {r.stage === "superseded" && <div className="text-xs text-red-700 mt-1">A correction replaced this report. Wait for the new report.</div>}
                  </td>
                  <td className="text-right p-2 space-x-1 whitespace-nowrap">
                    {act.view && <Button label="View" icon="pi pi-eye" size="small" onClick={() => view(r)} disabled={busy === key} />}
                    {act.view && <Button label="Print" icon="pi pi-print" size="small" outlined onClick={() => print(r)} disabled={busy === key} />}
                    {act.view && <Button icon="pi pi-download" size="small" text tooltip="Download PDF" onClick={() => download(r)} disabled={busy === key} />}
                    {act.confirm && <Button label="Confirm receipt" icon="pi pi-check" size="small" severity="success" onClick={() => confirm(r)} disabled={busy === key} />}
                    {act.view && r.stage === "published" && can.confirmReports && <span className="text-xs text-gray-500">open it first, then confirm</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};
