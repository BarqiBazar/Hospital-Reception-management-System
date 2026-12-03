import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { Dialog } from "primereact/dialog";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { orderedByName, orderedByTitle } from "../utils/orderedBy";
import { REFERRAL_FILTER_TYPES, referredByText, referredByTitle } from "../utils/referredBy";
import { lmApi, errorText } from "../api/lmApi";
import { ADMIN_STATUS_LABEL, ADMIN_STATUS_OPTIONS, countByStatus, downloadBlob, pdfName } from "../utils/reportHelpers";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";
import { AttributeChips, IconAction, LabTableHeader, TABLE_PROPS } from "./LabPage";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { useSkipPaging } from "../utils/useSkipPaging";

const SEVERITY = { pending: "secondary", processing: "info", pending_approval: "warning", approved: "success", delivered: "success", cancelled: "danger" };
const EMPTY = { patientName: "", token: "", test: "", from: "", to: "", status: "", referredBy: "", referralType: "" };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" }) : "-");

/**
 * Administrator: the Laboratory Reports page. Every laboratory report of the hospital with its patient, token, ordered attributes and
 * real status; search by patient name, patient ID, token, test and date; filter by status; open one report to see the entered results
 * with their units and reference ranges; open, print and download the PDF. Read-only: results are never edited here and approval is
 * recorded by the laboratory. The server allows these calls to the Super Admin only.
 */
export const AdminLabReports = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [f, setF] = useState(EMPTY);
  const [search, setSearch] = useState("");                // one box: an order number or a patient ID (typed in part is fine)
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState({ scanned: 0, more: false, total: undefined });
  const { pg, onPage, reset: resetPaging } = useSkipPaging(meta);
  const [busy, setBusy] = useState("");
  const [detail, setDetail] = useState(null);          // { row, data } | { row, loading: true }
  const [viewer, setViewer] = useState(null);          // { blob, row, autoPrint } : the PDF shown in the app
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target ? e.target.value : e.value }));

  const load = useCallback(async (q = f) => {
    try {
      const shown = await lmApi.reports.adminSearch({ ...q, ...(search.trim() ? { q: search.trim() } : {}), limit: pg.rows, skip: pg.skip });
      setRows(shown); setMeta({ scanned: shown.scanned || 0, more: !!shown.more, total: shown.total });
    } catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Laboratory reports", detail: errorText(e), life: 6000 }); }
  }, [f, search, pg.rows, pg.skip, showGlobalToast]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [search, pg.rows, pg.skip]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh("lm-reports", () => load());
  const runSearch = () => { if (pg.skip) resetPaging(); else load(); };
  const reset = () => { setF(EMPTY); setSearch(""); resetPaging(); };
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

  const tableRows = useMemo(() => (rows || []).map((r, i) => ({ ...r, _sn: pg.first + i + 1 })), [rows, pg.first]);
  const header = (
    <LabTableHeader title="Laboratory Reports" count={meta.total ?? (rows ? rows.length : 0)} countLabel="Reports"
      subtitle="Every laboratory report with its ordered attributes, results, units and reference ranges. Monitor progress and approval, and open, print or download the report. Results are changed only by the laboratory."
      filters={
        <div className="flex flex-col gap-2 w-full">
          <div className="flex flex-wrap gap-2 items-center" onKeyDown={(e) => e.key === "Enter" && runSearch()}>
            <DebouncedSearch onSearch={(v) => { resetPaging(); setSearch(v); }} placeholder="Search by order no., token or patient ID" minWidth="19rem" />
            <InputText value={f.patientName} onChange={set("patientName")} placeholder="Patient name" className="w-44" aria-label="Patient name" />
            
            <InputText value={f.test} onChange={set("test")} placeholder="Test name" className="w-40" aria-label="Test name" />
            <InputText value={f.referredBy} onChange={set("referredBy")} placeholder="Referred by (doctor, hospital or ID)" className="w-72" aria-label="Referred by doctor name, hospital name or referral ID" />
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <label className="text-xs text-gray-500" htmlFor="alr-from">From</label><input id="alr-from" type="date" value={f.from} onChange={set("from")} className="p-inputtext p-component" />
            <label className="text-xs text-gray-500" htmlFor="alr-to">To</label><input id="alr-to" type="date" value={f.to} onChange={set("to")} className="p-inputtext p-component" />
            <Dropdown value={f.status} options={ADMIN_STATUS_OPTIONS} onChange={set("status")} placeholder={ADMIN_STATUS_OPTIONS[0].label} style={{ minWidth: "16rem" }} aria-label="Report status" />
            <Dropdown value={f.referralType} options={REFERRAL_FILTER_TYPES} optionLabel="label" optionValue="value" onChange={set("referralType")} style={{ minWidth: "12rem" }} aria-label="Referral source" />
            <Button label="Search" icon="pi pi-search" onClick={runSearch} />
            <Button label="Clear" icon="pi pi-times" severity="secondary" outlined onClick={reset} />
          </div>
          {rows && rows.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label="Progress of the reports shown" data-testid="status-counts">
              <span className="text-xs text-gray-500 self-center">Progress:</span>
              {ADMIN_STATUS_OPTIONS.filter((o) => o.value && counts[o.value]).map((o) => (
                <button key={o.value} type="button" onClick={() => { const next = { ...f, status: f.status === o.value ? "" : o.value }; setF(next); resetPaging(); load(next); }}
                  className={`text-xs px-2 py-1 rounded-full border ${f.status === o.value ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300"}`} title={`Show only: ${ADMIN_STATUS_LABEL[o.value]}`}>
                  {ADMIN_STATUS_LABEL[o.value]} <b>{counts[o.value]}</b>
                </button>
              ))}
            </div>
          )}
        </div>} />
  );

  return (
    <>
      <div className="card" data-testid="admin-lab-reports">
        <div data-testid="admin-reports-table">
          <DataTable value={tableRows} header={header} loading={rows === null} emptyMessage="No reports match." pt={{ bodyRow: { "data-testid": "admin-report-row" } }} {...TABLE_PROPS}
            lazy first={pg.first} rows={pg.rows} totalRecords={meta.total ?? (pg.first + tableRows.length + (meta.more ? 1 : 0))} onPage={onPage}>
            <Column field="_sn" header="S. No" />
            <Column header="Patient" style={{ minWidth: "10rem" }} body={(r) => <span className="font-medium">{r.patient?.name || "Walk-in"}</span>} />
<Column header="Patient ID" body={(r) => <span className="font-mono whitespace-nowrap">{r.patient?.patientRef || "-"}</span>} />
            <Column header="Order No." body={(r) => <span className="font-mono whitespace-nowrap">{r.orderNumber}</span>} />
<Column header="Token" body={(r) => <span className="font-mono">{r.token ?? "-"}</span>} />
            <Column header="Ordered" body={(r) => day(r.orderedAt)} />
            <Column header="Ordered by" body={(r) => <span title={orderedByTitle(r.orderedBy)}>{orderedByName(r.orderedBy)}</span>} />
            <Column header="Referred by" body={(r) => <span className="whitespace-nowrap" title={referredByTitle(r.referredBy)} data-testid="row-referred-by">{referredByText(r.referredBy)}</span>} />
            <Column header="Test / attributes" style={{ minWidth: "12rem" }} body={(r) => <div>{r.testName}{r.group ? <div className="text-xs text-gray-500">{[r.group, r.subgroup].filter(Boolean).join(" › ")}</div> : null}<AttributeChips attributes={r.attributes} emptyText="Whole test" /></div>} />
            <Column header="Status" style={{ minWidth: "10rem" }} body={(r) => <div><Tag value={ADMIN_STATUS_LABEL[r.status] || r.statusLabel} severity={SEVERITY[r.status] || "info"} />{r.confirmedAt ? <div className="text-xs text-gray-500 mt-1">receipt confirmed {fmtTime(r.confirmedAt)}</div> : null}</div>} />
            <Column header="Approval" body={(r) => <span className="text-xs">{r.approvalStatus}</span>} />
            <Column header="Actions" body={(r) => {
              const off = busy === `${r.transactionId}:${r.lineNo}`;
              return (
                <div className="flex items-center gap-2 flex-nowrap">
                  <IconAction icon="pi-list" severity="secondary" tip="Details" onClick={() => openDetail(r)} />
                  {r.canDownload ? (<>
                    <IconAction icon="pi-eye" tip={r.final ? "View PDF" : "View preliminary"} onClick={() => view(r)} disabled={off} />
                    <IconAction icon="pi-download" severity="secondary" tip="Download PDF" onClick={() => download(r)} disabled={off} />
                    <IconAction icon="pi-print" severity="success" solid tip="Print report" onClick={() => print(r)} disabled={off} />
                  </>) : <span className="text-xs text-gray-400">No result yet</span>}
                </div>
              );
            }} />
          </DataTable>
        </div>
      </div>

      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}${viewer.row.final ? "" : " (preliminary, not approved)"}`} autoPrint={viewer.autoPrint} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row))} onHide={() => setViewer(null)} />}

      <Dialog header={detail ? `${detail.row.testName} - order ${detail.row.orderNumber}` : ""} visible={!!detail} onHide={() => setDetail(null)} style={{ width: "58rem", maxWidth: "96vw" }} dismissableMask
        footer={detail && detail.data ? <div className="flex justify-end gap-2">{pdfButtons(detail.row)}<Button label="Close" text onClick={() => setDetail(null)} /></div> : undefined}>
        {detail && detail.loading && <div className="text-sm text-gray-500" role="status"><i className="pi pi-spin pi-spinner mr-2" />Loading the report…</div>}
        {detail && detail.data && <ReportDetail data={detail.data} />}
      </Dialog>
    </>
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
          ? <div className="flex flex-wrap gap-1" data-testid="detail-attributes">{line.attributes.filter((a) => !/^comments?$/i.test(String(a.name || a.code || "").trim())).map((a) => <span key={a.code} className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-100">{a.name}</span>)}</div>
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
