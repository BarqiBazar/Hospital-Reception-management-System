import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { orderedByName, orderedByTitle, originDeskText } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";
import { lmApi, errorText } from "../api/lmApi";
import { deskAction, downloadBlob, pdfName } from "../utils/reportHelpers";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";
import { AttributeChips, IconAction, LabTableHeader, TABLE_PROPS, withSerial } from "./LabPage";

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

  const tableRows = useMemo(() => withSerial(rows), [rows]);
  const header = (
    <LabTableHeader title="Laboratory Reports" count={rows ? rows.length : 0} countLabel="Reports"
      subtitle="Visible as soon as the technician submits the result. Pending Approval copies are preliminary and stamped NOT APPROVED; only Approved reports are final. You can view, download and print them, but not change results or approve."
      filters={
        <div className="flex flex-wrap gap-2 items-center w-full" onKeyDown={(e) => e.key === "Enter" && search()}>
          <InputText value={f.patientName} onChange={set("patientName")} placeholder="Patient name" className="w-44" aria-label="Patient name" />
          <InputText value={f.patientRef} onChange={set("patientRef")} placeholder="Patient ID" className="w-48 font-mono" aria-label="Patient ID" />
          <InputText value={f.token} onChange={set("token")} placeholder="Token" className="w-24 font-mono" aria-label="Token" />
          <InputText value={f.orderNumber} onChange={set("orderNumber")} placeholder="Lab order number" className="w-44 font-mono" aria-label="Lab order number" />
          <InputText value={f.test} onChange={set("test")} placeholder="Test name" className="w-40" aria-label="Test name" />
          <label className="text-xs text-gray-500" htmlFor="rlr-from">From</label><input id="rlr-from" type="date" value={f.from} onChange={set("from")} className="p-inputtext p-component" />
          <label className="text-xs text-gray-500" htmlFor="rlr-to">To</label><input id="rlr-to" type="date" value={f.to} onChange={set("to")} className="p-inputtext p-component" />
          <Dropdown value={f.status} options={DESK_STATUS_OPTIONS} onChange={set("status")} placeholder={DESK_STATUS_OPTIONS[0].label} style={{ minWidth: "14rem" }} aria-label="Report status" />
          <Button label="Search" icon="pi pi-search" onClick={search} />
          <Button label="Clear" icon="pi pi-times" severity="secondary" outlined onClick={reset} />
        </div>} />
  );

  return (
    <>
      <div className="card" data-testid="reception-lab-reports">
        <DataTable value={tableRows} header={header} loading={rows === null} emptyMessage="No reports match." {...TABLE_PROPS}>
          <Column field="_sn" header="S. No" />
          <Column header="Patient" style={{ minWidth: "10rem" }} body={(r) => <div><div className="font-medium">{r.patient?.name || "Walk-in"}</div><div className="text-xs text-gray-500 font-mono">{r.patient?.patientRef || ""}</div></div>} />
          <Column header="Order / Token" body={(r) => <div><span className="font-mono whitespace-nowrap">{r.orderNumber}</span><div className="text-xs text-gray-500">Token {r.token ?? "-"}</div></div>} />
          <Column header="Ordered by" body={(r) => <div title={orderedByTitle(r.orderedBy)}><div>{orderedByName(r.orderedBy)}</div>{originDeskText(r.originDesk) && <div className="text-xs text-gray-500">{originDeskText(r.originDesk)}</div>}</div>} />
          <Column header="Referred by" body={(r) => <span className="whitespace-nowrap" title={referredByTitle(r.referredBy)}>{referredByText(r.referredBy)}</span>} />
          <Column header="Test" style={{ minWidth: "11rem" }} body={(r) => (
            <div>{r.testName}
              {r.group ? <div className="text-xs text-gray-500">{[r.group, r.subgroup].filter(Boolean).join(" › ")}</div> : null}
              <AttributeChips attributes={r.attributes} />
            </div>)} />
          <Column header="Sample collected" body={(r) => day(r.collectedAt)} />
          <Column header="Report date" body={(r) => <div>{day(r.reportDate)}{r.designName ? <div className="text-xs text-gray-500">{r.designName}</div> : null}</div>} />
          <Column header="Report status" style={{ minWidth: "11rem" }} body={(r) => (
            <div><Tag value={r.final ? "Approved - Final" : r.statusLabel} severity={SEVERITY[r.status] || "info"} />
              {r.canDownload && !r.final ? <div className="text-xs text-red-700 mt-1">Preliminary copy - not approved</div> : null}
              {r.confirmedAt ? <div className="text-xs text-gray-500 mt-1">confirmed {fmtTime(r.confirmedAt)}</div> : null}
              {r.approvalStatus ? <div className="text-xs text-gray-500 mt-1">{r.approvalStatus}</div> : null}</div>)} />
          <Column header="Actions" body={(r) => {
            const act = deskAction(r, can); const key = `${r.transactionId}:${r.lineNo}`; const off = busy === key;
            return (
              <div className="flex items-center gap-2 flex-nowrap">
                {act.view ? (<>
                  <IconAction icon="pi-eye" tip={r.final ? "View PDF" : "View preliminary"} onClick={() => view(r)} disabled={off} />
                  <IconAction icon="pi-download" severity="secondary" tip="Download PDF" onClick={() => download(r)} disabled={off} />
                  <IconAction icon="pi-print" severity="success" solid tip="Print report" onClick={() => print(r)} disabled={off} />
                </>) : <IconAction icon="pi-info-circle" severity="secondary" tip="View status" onClick={() => setInfo(r)} />}
                {act.confirm && <Button label="Confirm receipt" icon="pi pi-check" size="small" severity="success" onClick={() => confirm(r)} disabled={off} />}
                {act.view && r.stage === "published" && can.confirmReports && <span className="text-xs text-gray-500">open it first, then confirm</span>}
              </div>
            );
          }} />
        </DataTable>
      </div>
      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}${viewer.row.final ? "" : " (preliminary, not approved)"}`} autoPrint={viewer.autoPrint} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row))} onHide={() => setViewer(null)} />}
      <Dialog header="Report status" visible={!!info} onHide={() => setInfo(null)} style={{ width: "28rem" }}>
        {info && (<div className="space-y-2 text-sm">
          <div><b>{info.patient?.name}</b> · {info.testName}</div>
          <div>Status: <Tag value={info.statusLabel} severity={SEVERITY[info.status] || "info"} /></div>
          <div>Approval: {info.approvalStatus}</div>
          <div className="text-gray-600">{info.canDownload ? "This is a preliminary copy and is not an approved report." : "No result has been submitted yet."}</div>
        </div>)}
      </Dialog>
    </>
  );
};
