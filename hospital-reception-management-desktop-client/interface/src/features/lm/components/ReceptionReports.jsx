import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { orderedByName, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";
import { lmApi, errorText } from "../api/lmApi";
import { deskAction, downloadBlob, pdfName } from "../utils/reportHelpers";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";

export const DESK_STATUS_OPTIONS = [
  { label: "All reports", value: "" }, { label: "Pending", value: "pending" }, { label: "Processing", value: "processing" },
  { label: "Pending Approval", value: "pending_approval" }, { label: "Approved", value: "approved" }, { label: "Delivered (receipt confirmed)", value: "delivered" }, { label: "Cancelled", value: "cancelled" },
];
const SEVERITY = { pending: "secondary", processing: "info", pending_approval: "warning", approved: "success", delivered: "success", cancelled: "danger" };
const EMPTY = { patientName: "", patientRef: "", token: "", orderNumber: "", test: "", from: "", to: "", status: "" };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" }) : "-");

/**
 * Reception: laboratory reports. Every test of the matching orders is listed with its REAL status. Only a report the laboratory
 * has released (manual approval recorded, PDF generated and published) can be viewed, downloaded or printed, in the outer design
 * stored with that report; anything earlier shows its status only (no PDF, no result values). A report replaced by a correction
 * is not offered until the new one is released. Receipt confirmation is unchanged.
 */
export const ReceptionReports = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [f, setF] = useState(EMPTY);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const [info, setInfo] = useState(null);
  const [viewer, setViewer] = useState(null);          // { blob, row, autoPrint }: the report shown in the app
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target ? e.target.value : e.value }));

  const load = useCallback(async (q) => {
    try { setRows(await lmApi.reports.deskSearch(q)); }
    catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Reports", detail: errorText(e), life: 6000 }); }
  }, [showGlobalToast]);
  useEffect(() => { load(EMPTY); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // A submitted/approved/published report appears without a reload (the server only ever returns this account's own orders).
  useLiveRefresh("lm-reports", () => load(f));
  const search = () => load(f);
  const reset = () => { setF(EMPTY); load(EMPTY); };

  const fetchBlob = async (row) => {
    setBusy(`${row.transactionId}:${row.lineNo}`);
    try { const b = await lmApi.reports.deskFile(row.transactionId, row.lineNo); await load(f); return b; }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not open the report", detail: errorText(e), life: 7000 }); await load(f); return null; }
    finally { setBusy(""); }
  };
  const view = async (row) => { const b = await fetchBlob(row); if (b) setViewer({ blob: b, row, autoPrint: false }); };
  const download = async (row) => { const b = await fetchBlob(row); if (b) downloadBlob(b, pdfName(row)); };
  const print = async (row) => { const b = await fetchBlob(row); if (b) setViewer({ blob: b, row, autoPrint: true }); };
  const confirm = async (row) => {
    setBusy(`${row.transactionId}:${row.lineNo}`);
    try { await lmApi.reports.confirm(row.transactionId, row.lineNo); showGlobalToast({ severity: "success", summary: "Receipt confirmed", life: 3000 }); await load(f); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not confirm", detail: errorText(e), life: 6000 }); await load(f); } finally { setBusy(""); }
  };

  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2" data-testid="reception-lab-reports"><i className="pi pi-file-pdf" style={{ color: "#2563eb" }} />Laboratory Reports</h2>
        <p className="text-sm text-gray-500">A report is visible here as soon as the technician submits the result. <b>Pending Approval</b> copies are preliminary and stamped NOT APPROVED; only <b>Approved</b> reports are final. Reception can view, download and print them, but cannot change results or approve.</p>
      </div>
      <div className="border rounded p-3 space-y-2">
        <div className="flex flex-wrap gap-2 items-center" onKeyDown={(e) => e.key === "Enter" && search()}>
          <InputText value={f.patientName} onChange={set("patientName")} placeholder="Patient name" className="w-44" />
          <InputText value={f.patientRef} onChange={set("patientRef")} placeholder="Patient ID" className="w-36 font-mono" />
          <InputText value={f.token} onChange={set("token")} placeholder="Token" className="w-24 font-mono" />
          <InputText value={f.orderNumber} onChange={set("orderNumber")} placeholder="Lab order number" className="w-44 font-mono" />
          <InputText value={f.test} onChange={set("test")} placeholder="Test name" className="w-40" />
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label className="text-xs text-gray-500">From</label><input type="date" value={f.from} onChange={set("from")} className="p-inputtext p-component" />
          <label className="text-xs text-gray-500">To</label><input type="date" value={f.to} onChange={set("to")} className="p-inputtext p-component" />
          <Dropdown value={f.status} options={DESK_STATUS_OPTIONS} onChange={set("status")} className="w-60" />
          <Button label="Search" icon="pi pi-search" onClick={search} />
          <Button label="Clear" icon="pi pi-times" text onClick={reset} />
        </div>
      </div>
      {rows && rows.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">No reports match.</div>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto"><table className="w-full text-sm border rounded">
          <thead><tr className="text-left text-xs text-gray-500 bg-gray-50"><th className="p-2">Patient</th><th>Order / Token</th><th>Ordered by</th><th>Referred by</th><th>Test</th><th>Group</th><th>Sample collected</th><th>Report date</th><th>Report status</th><th>Approval</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const act = deskAction(r, can); const key = `${r.transactionId}:${r.lineNo}`;
              return (
                <tr key={key} className="border-t align-top">
                  <td className="p-2">{r.patient?.name || "Walk-in"}<div className="text-xs text-gray-500 font-mono">{r.patient?.patientRef || ""}</div></td>
                  <td className="font-mono">{r.orderNumber}<div className="text-xs text-gray-500">token {r.token ?? "-"}</div></td>
                  <td title={orderedByTitle(r.orderedBy)}>{orderedByName(r.orderedBy)}</td>
                  <td title={referredByTitle(r.referredBy)}>{referredByText(r.referredBy)}</td>
                  <td>{r.testName}
                    {r.attributes && r.attributes.length
                      ? <div className="flex flex-wrap gap-1 mt-1" data-testid="row-attributes">{r.attributes.map((a) => <span key={a.code} className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-100">{a.name}</span>)}</div>
                      : null}
                  </td>
                  <td>{r.group || "-"}<div className="text-xs text-gray-500">{r.subgroup}</div></td>
                  <td>{day(r.collectedAt)}</td>
                  <td>{day(r.reportDate)}{r.designName ? <div className="text-xs text-gray-500">{r.designName}</div> : null}</td>
                  <td><Tag value={r.final ? "Approved - Final" : r.statusLabel} severity={SEVERITY[r.status] || "info"} />{r.canDownload && !r.final ? <div className="text-xs text-red-700 mt-1">Preliminary copy - not approved</div> : null}{r.confirmedAt ? <div className="text-xs text-gray-500 mt-1">confirmed {fmtTime(r.confirmedAt)}</div> : null}</td>
                  <td className="text-xs">{r.approvalStatus}</td>
                  <td className="text-right p-2 space-x-1 whitespace-nowrap">
                    {act.view ? (<>
                      <Button label={r.final ? "View PDF" : "View preliminary"} icon="pi pi-eye" size="small" onClick={() => view(r)} disabled={busy === key} />
                      <Button label="Download PDF" icon="pi pi-download" size="small" outlined onClick={() => download(r)} disabled={busy === key} />
                      <Button label="Print Report" icon="pi pi-print" size="small" outlined onClick={() => print(r)} disabled={busy === key} />
                    </>) : <Button label="View Status" icon="pi pi-info-circle" size="small" text onClick={() => setInfo(r)} />}
                    {act.confirm && <Button label="Confirm receipt" icon="pi pi-check" size="small" severity="success" onClick={() => confirm(r)} disabled={busy === key} />}
                    {act.view && r.stage === "published" && can.confirmReports && <span className="text-xs text-gray-500">open it first, then confirm</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}${viewer.row.final ? "" : " (preliminary, not approved)"}`} autoPrint={viewer.autoPrint} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row))} onHide={() => setViewer(null)} />}
      <Dialog header="Report status" visible={!!info} onHide={() => setInfo(null)} style={{ width: "28rem" }}>
        {info && (<div className="space-y-2 text-sm">
          <div><b>{info.patient?.name}</b> · {info.testName}</div>
          <div>Status: <Tag value={info.statusLabel} severity={SEVERITY[info.status] || "info"} /></div>
          <div>Approval: {info.approvalStatus}</div>
          <div className="text-gray-600">{info.canDownload ? "This is a preliminary copy and is not an approved report." : "No result has been submitted yet."}</div>
        </div>)}
      </Dialog>
    </div>
  );
};
