import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { orderedByName, orderedByTitle } from "../utils/orderedBy";
import { REFERRAL_FILTER_TYPES, referredByText, referredByTitle } from "../utils/referredBy";
import { lmApi, errorText } from "../api/lmApi";
import { ADMIN_STATUS_LABEL, ADMIN_STATUS_OPTIONS, countByStatus, downloadBlob, pdfName } from "../utils/reportHelpers";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";

const SEVERITY = { pending: "secondary", processing: "info", pending_approval: "warning", approved: "success", delivered: "success", cancelled: "danger" };
const EMPTY = { patientName: "", patientRef: "", token: "", orderNumber: "", test: "", from: "", to: "", status: "", referredBy: "", referralType: "" };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" }) : "-");

/** The attributes ordered on one test line, as small chips (a whole-test line shows "whole test"). */
const AttributeChips = ({ attributes }) => (attributes && attributes.length
  ? <div className="flex flex-wrap gap-1 mt-1" data-testid="row-attributes">{attributes.map((a) => <span key={a.code} className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-100">{a.name}</span>)}</div>
  : <div className="text-xs text-gray-400 mt-1">Whole test</div>);

/**
 * Administrator: the Laboratory Reports page. Every laboratory report of the hospital with its patient, token, ordered attributes and
 * real status; search by patient name, patient ID, token, test and date; filter by status; open one report to see the entered results
 * with their units and reference ranges; open, print and download the PDF. Read-only: results are never edited here and approval is
 * recorded by the laboratory. The server allows these calls to the Super Admin only.
 */
export const AdminLabReports = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [f, setF] = useState(EMPTY);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const [detail, setDetail] = useState(null);          // { row, data } | { row, loading: true }
  const [viewer, setViewer] = useState(null);          // { blob, row, autoPrint } : the PDF shown in the app
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target ? e.target.value : e.value }));

  const load = useCallback(async (q) => {
    try { setRows(await lmApi.reports.adminSearch(q)); }
    catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Laboratory reports", detail: errorText(e), life: 6000 }); }
  }, [showGlobalToast]);
  useEffect(() => { load(EMPTY); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh("lm-reports", () => load(f));
  const search = () => load(f);
  const reset = () => { setF(EMPTY); load(EMPTY); };
  const counts = useMemo(() => countByStatus(rows || []), [rows]);

  const fetchBlob = async (row) => {
    setBusy(`${row.transactionId}:${row.lineNo}`);
    try { return await lmApi.reports.adminFile(row.transactionId, row.lineNo); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not open the report", detail: errorText(e), life: 7000 }); return null; }
    finally { setBusy(""); }
  };
  const view = async (row) => { const b = await fetchBlob(row); if (b) setViewer({ blob: b, row, autoPrint: false }); };
  const download = async (row) => { const b = await fetchBlob(row); if (b) downloadBlob(b, pdfName(row)); };
  const print = async (row) => { const b = await fetchBlob(row); if (b) setViewer({ blob: b, row, autoPrint: true }); };
  const openDetail = async (row) => {
    setDetail({ row, loading: true });
    try { setDetail({ row, data: await lmApi.reports.adminDetail(row.transactionId, row.lineNo) }); }
    catch (e) { setDetail(null); showGlobalToast({ severity: "error", summary: "Report", detail: errorText(e), life: 6000 }); }
  };

  const pdfButtons = (r, size = "small") => (r.canDownload
    ? (<>
      <Button label={r.final ? "View PDF" : "View preliminary"} icon="pi pi-eye" size={size} onClick={() => view(r)} disabled={busy === `${r.transactionId}:${r.lineNo}`} />
      <Button label="Download PDF" icon="pi pi-download" size={size} outlined onClick={() => download(r)} disabled={busy === `${r.transactionId}:${r.lineNo}`} />
      <Button label="Print Report" icon="pi pi-print" size={size} outlined onClick={() => print(r)} disabled={busy === `${r.transactionId}:${r.lineNo}`} />
    </>)
    : <span className="text-xs text-gray-400">No result yet</span>);

  return (
    <div className="p-4 space-y-4" data-testid="admin-lab-reports">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-file-pdf" style={{ color: "#2563eb" }} />Laboratory Reports</h2>
        <p className="text-sm text-gray-500">Every laboratory report with its ordered attributes, results, units and reference ranges. Monitor progress and approval, and open, print or download the report. Results are changed only by the laboratory.</p>
      </div>

      <div className="border rounded p-3 space-y-2">
        <div className="flex flex-wrap gap-2 items-center" onKeyDown={(e) => e.key === "Enter" && search()}>
          <InputText value={f.patientName} onChange={set("patientName")} placeholder="Patient name" className="w-44" aria-label="Patient name" />
          <InputText value={f.patientRef} onChange={set("patientRef")} placeholder="Patient ID" className="w-36 font-mono" aria-label="Patient ID" />
          <InputText value={f.token} onChange={set("token")} placeholder="Token" className="w-24 font-mono" aria-label="Token" />
          <InputText value={f.orderNumber} onChange={set("orderNumber")} placeholder="Lab order number" className="w-44 font-mono" aria-label="Lab order number" />
          <InputText value={f.test} onChange={set("test")} placeholder="Test name" className="w-40" aria-label="Test name" />
          <InputText value={f.referredBy} onChange={set("referredBy")} placeholder="Referred by (doctor or hospital)" className="w-80" aria-label="Referred by doctor or hospital name" />
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label className="text-xs text-gray-500" htmlFor="alr-from">From</label><input id="alr-from" type="date" value={f.from} onChange={set("from")} className="p-inputtext p-component" />
          <label className="text-xs text-gray-500" htmlFor="alr-to">To</label><input id="alr-to" type="date" value={f.to} onChange={set("to")} className="p-inputtext p-component" />
          <Dropdown value={f.status} options={ADMIN_STATUS_OPTIONS} onChange={set("status")} className="w-72" aria-label="Report status" />
          <Dropdown value={f.referralType} options={REFERRAL_FILTER_TYPES} optionLabel="label" optionValue="value" onChange={set("referralType")} className="w-48" aria-label="Referral source" />
          <Button label="Search" icon="pi pi-search" onClick={search} />
          <Button label="Clear" icon="pi pi-times" text onClick={reset} />
        </div>
      </div>

      {rows && rows.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Progress of the reports shown" data-testid="status-counts">
          <span className="text-xs text-gray-500 self-center">{rows.length} report{rows.length === 1 ? "" : "s"}:</span>
          {ADMIN_STATUS_OPTIONS.filter((o) => o.value && counts[o.value]).map((o) => (
            <button key={o.value} type="button" onClick={() => { const next = { ...f, status: f.status === o.value ? "" : o.value }; setF(next); load(next); }}
              className={`text-xs px-2 py-1 rounded-full border ${f.status === o.value ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300"}`} title={`Show only: ${ADMIN_STATUS_LABEL[o.value]}`}>
              {ADMIN_STATUS_LABEL[o.value]} <b>{counts[o.value]}</b>
            </button>
          ))}
        </div>
      )}

      {rows && rows.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">No reports match.</div>}
      {rows && rows.length > 0 && (
        <div className="overflow-x-auto"><table className="w-full text-sm border rounded" data-testid="admin-reports-table">
          <thead><tr className="text-left text-xs text-gray-500 bg-gray-50"><th className="p-2">Patient</th><th>Order / Token</th><th>Ordered</th><th>Ordered by</th><th>Referred by</th><th>Test / attributes</th><th>Status</th><th>Approval</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const key = `${r.transactionId}:${r.lineNo}`;
              return (
                <tr key={key} className="border-t align-top" data-testid="admin-report-row">
                  <td className="p-2">{r.patient?.name || "Walk-in"}<div className="text-xs text-gray-500 font-mono">{r.patient?.patientRef || ""}</div></td>
                  <td className="font-mono">{r.orderNumber}<div className="text-xs text-gray-500">token {r.token ?? "-"}</div></td>
                  <td>{day(r.orderedAt)}</td>
                  <td title={orderedByTitle(r.orderedBy)}>{orderedByName(r.orderedBy)}</td>
                  <td title={referredByTitle(r.referredBy)} data-testid="row-referred-by">{referredByText(r.referredBy)}</td>
                  <td>{r.testName}{r.group ? <div className="text-xs text-gray-500">{[r.group, r.subgroup].filter(Boolean).join(" › ")}</div> : null}<AttributeChips attributes={r.attributes} /></td>
                  <td><Tag value={ADMIN_STATUS_LABEL[r.status] || r.statusLabel} severity={SEVERITY[r.status] || "info"} />{r.confirmedAt ? <div className="text-xs text-gray-500 mt-1">receipt confirmed {fmtTime(r.confirmedAt)}</div> : null}</td>
                  <td className="text-xs">{r.approvalStatus}</td>
                  <td className="text-right p-2 space-x-1 whitespace-nowrap">
                    <Button label="Details" icon="pi pi-list" size="small" text onClick={() => openDetail(r)} />
                    {pdfButtons(r)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}

      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}${viewer.row.final ? "" : " (preliminary, not approved)"}`} autoPrint={viewer.autoPrint} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row))} onHide={() => setViewer(null)} />}

      <Dialog header={detail ? `${detail.row.testName} - order ${detail.row.orderNumber}` : ""} visible={!!detail} onHide={() => setDetail(null)} style={{ width: "58rem", maxWidth: "96vw" }} dismissableMask
        footer={detail && detail.data ? <div className="flex justify-end gap-2">{pdfButtons(detail.row)}<Button label="Close" text onClick={() => setDetail(null)} /></div> : undefined}>
        {detail && detail.loading && <div className="text-sm text-gray-500" role="status"><i className="pi pi-spin pi-spinner mr-2" />Loading the report…</div>}
        {detail && detail.data && <ReportDetail data={detail.data} />}
      </Dialog>
    </div>
  );
};

const KV = ({ k, v }) => <div><div className="text-xs text-gray-500">{k}</div><div className="font-medium">{v || v === 0 ? v : "-"}</div></div>;

/** One report: patient, order, ordered attributes, status and the entered results. */
const ReportDetail = ({ data }) => {
  const { order, line, status, result, approval } = data;
  const p = order.patient || {}; const basis = (result && result.basis) || {};
  return (
    <div className="space-y-4 text-sm" data-testid="report-detail">
      <section aria-label="Patient and order" className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KV k="Patient" v={p.name || "Walk-in"} /><KV k="Patient ID" v={p.patientRef} />
        <KV k="Age / gender" v={[basis.age !== undefined && basis.age !== null && basis.age !== "" ? `${basis.age} y` : p.age ? `${p.age} y` : "", basis.gender || p.gender].filter(Boolean).join(" / ")} /><KV k="Father / husband" v={p.fatherHusbandName} />
        <KV k="Order no." v={order.orderNumber} /><KV k="Token" v={order.token} /><KV k="Desk" v={order.deskName} /><KV k="Ordered" v={fmtTime(order.orderedAt)} />
        <KV k="Referred by" v={referredByText(order.referredBy)} />
      </section>
      <section aria-label="Test and status" className="flex flex-wrap items-start gap-x-8 gap-y-2">
        <div><div className="text-xs text-gray-500">Test</div><div className="font-semibold">{line.testName}</div><div className="text-xs text-gray-500">{[line.group, line.subgroup].filter(Boolean).join(" › ")}</div></div>
        <div><div className="text-xs text-gray-500">Status</div><Tag value={ADMIN_STATUS_LABEL[status.key] || status.label} severity={SEVERITY[status.key] || "info"} /></div>
        <div><div className="text-xs text-gray-500">Approval</div><div>{approval ? `Recorded ${fmtTime(approval.at)}${approval.by && approval.by.name ? ` by ${approval.by.name}` : ""}` : status.approval}</div></div>
        {data.publishedAt ? <div><div className="text-xs text-gray-500">Released to reception</div><div>{fmtTime(data.publishedAt)}</div></div> : null}
        {data.confirmedAt ? <div><div className="text-xs text-gray-500">Receipt confirmed</div><div>{fmtTime(data.confirmedAt)}</div></div> : null}
      </section>
      <section aria-label="Ordered attributes">
        <div className="text-xs text-gray-500 mb-1">Attributes ordered by reception</div>
        {line.attributes && line.attributes.length
          ? <div className="flex flex-wrap gap-1" data-testid="detail-attributes">{line.attributes.map((a) => <span key={a.code} className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-100">{a.name}</span>)}</div>
          : <div className="text-gray-500">The whole test was ordered (no attribute selection).</div>}
      </section>
      <section aria-label="Results">
        <div className="text-xs text-gray-500 mb-1">Results{result ? ` (version ${result.version}, entered ${fmtTime(result.submittedAt)}${result.submittedBy ? ` by ${result.submittedBy}` : ""})` : ""}</div>
        {!result ? <div className="p-3 rounded bg-gray-50 text-gray-600">No result has been submitted yet.</div> : (
          <table className="w-full border rounded" data-testid="detail-results">
            <thead><tr className="text-left text-xs text-gray-500 bg-gray-50"><th className="p-2">Parameter</th><th>Result</th><th>Unit</th><th>Reference range</th><th>Flag</th></tr></thead>
            <tbody>
              {result.rows.map((r, i) => r.section
                ? <tr key={i} className="bg-gray-50"><td colSpan={5} className="p-2 font-semibold text-xs uppercase text-gray-600">{r.section}</td></tr>
                : <tr key={i} className={`border-t ${r.severity === "critical" ? "bg-red-50" : r.severity === "out" ? "bg-amber-50" : ""}`}>
                  <td className="p-2">{r.label}</td><td className="font-mono font-semibold">{r.value}</td><td>{r.unit}</td><td className="text-xs">{r.range}</td>
                  <td className={r.severity === "critical" ? "text-red-700 font-semibold" : r.severity === "out" ? "text-amber-700 font-semibold" : "text-gray-500"}>{r.flag}</td></tr>)}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
};
