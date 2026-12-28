import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useSearchParams } from "react-router-dom";
import { orderedByName, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { IconAction, LabTableHeader, LabTabs, RefreshButton, TABLE_PROPS, withSerial } from "./LabPage";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../api/lmApi";
import { STAGES, WORK_TABS, approvalText, downloadBlob, nextStep, pdfName } from "../utils/reportHelpers";
import { releaseReport, releaseSummary } from "../utils/releaseReport";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";
import { designName, rowKey } from "../utils/reportDesignHelpers";
import { ReportDesignDialog } from "./ReportDesignDialog";
import { PortalStatus } from "./PortalStatus";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { classifyQuery } from "../utils/lmSearch";

/**
 * Laboratory reports: the worklist between "result submitted" and "report delivered".
 *
 * The pathologist's approval happens MANUALLY outside this software. The technician only RECORDS that it was
 * completed (who and when, no signature). After that the technician generates the PDF and publishes it to reception.
 * A revoke needs a reason and is possible only before publication; after publication the way to change a report is a
 * result correction, which needs a new approval and replaces the report.
 */
export const ReportsWorklist = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [params] = useSearchParams();                   // the Dashboard links open the page on the right tab (?tab=approved)
  const [tab, setTab] = useState(params.get("tab") === "approved" ? "approved" : "waiting");   // "waiting" | "approved": the two tabs of this page
  const [counts, setCounts] = useState(null);           // { waiting, approved } (not shown while a search is active)
  const [search, setSearch] = useState("");           // one search box: an order number or a patient ID

  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const [approving, setApproving] = useState(null);     // { row, note, pathologistCode }
  const [pathologists, setPathologists] = useState([]);
  const [revoking, setRevoking] = useState(null);       // { row, reason }
  const [detail, setDetail] = useState(null);           // { row, data }
  const [designs, setDesigns] = useState(null);         // { defaultDesign, designs: [{ id, name, summary }] }
  const [choice, setChoice] = useState({});             // design chosen per report line (used when the PDF is generated)
  const [choosing, setChoosing] = useState(null);       // the row whose design is being chosen
  const [viewer, setViewer] = useState(null);           // { blob, row, reportNo }: the report shown in the app

  // Paging as in Patients: the server returns only the rows of the page on screen. `skip` = result heads already passed (the Approved/Waiting
  // lists share one result list, so the next page starts after what this one read); `prev` = the skips of the earlier pages (for Previous).
  const [pg, setPg] = useState({ first: 0, rows: 10, skip: 0, prev: [] });
  const [meta, setMeta] = useState({ scanned: 0, more: false, total: undefined });   // paging facts of the page on screen

  const found = classifyQuery(search);
  const searching = !!found;
  const load = useCallback(async () => {
    try {
      if (found) { const shown = await lmApi.reports.worklist({ stage: "all", limit: pg.rows, skip: pg.skip, ...(found.kind === "patient" ? { patientRef: found.value } : { orderNumber: found.value }) }); setRows(shown); setCounts(null); setMeta({ scanned: shown.scanned || 0, more: !!shown.more, total: undefined }); return; }
      // Both tabs are fetched so the tab labels carry live counts; the page shows the active one (at the chosen page).
      const [waiting, approved] = await Promise.all(WORK_TABS.map((t) => lmApi.reports.worklist({ stage: t.stage, limit: pg.rows, skip: t.value === tab ? pg.skip : 0 })));
      setCounts({ waiting: waiting.total ?? waiting.length, approved: approved.total ?? approved.length });
      const shown = tab === "waiting" ? waiting : approved;
      setRows(shown); setMeta({ scanned: shown.scanned || 0, more: !!shown.more, total: shown.total });
    } catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Reports", detail: errorText(e), life: 6000 }); }
  }, [tab, search, pg.skip, pg.rows, showGlobalToast]);
  useEffect(() => { load(); }, [tab, search, pg.skip, pg.rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const onPage = (e) => setPg((c) => {
    if (e.rows !== c.rows || e.first === 0) return { first: e.first, rows: e.rows, skip: 0, prev: [] };
    if (e.first === c.first + c.rows) return { first: e.first, rows: c.rows, skip: c.skip + meta.scanned, prev: [...c.prev, c.skip] };
    if (e.first === c.first - c.rows && c.prev.length) return { first: e.first, rows: c.rows, skip: c.prev[c.prev.length - 1], prev: c.prev.slice(0, -1) };
    return { first: e.first, rows: c.rows, skip: e.first, prev: [] };       // "Last page" or a jump: start from that position
  });  useLiveRefresh("lm-reports", () => load());
  useEffect(() => { (async () => { try { setDesigns(await lmApi.reports.designs()); } catch (e) { setDesigns(null); } })(); }, []);
  useEffect(() => { (async () => { try { const r = await lmApi.config.list("pathologists"); setPathologists((r.pathologists || []).filter((x) => x.active)); } catch (e) { setPathologists([]); } })(); }, []);

  const act = async (key, row, fn, okMsg) => {
    setBusy(`${key}:${row.transactionId}:${row.lineNo}`);
    try {
      const out = await fn();
      const w = (out && out.warnings) || [];
      showGlobalToast({ severity: w.length ? "warn" : "success", summary: okMsg, detail: w.length ? w[0].message : undefined, life: w.length ? 9000 : 3500 });
      await load();
      return out;
    } catch (e) { showGlobalToast({ severity: "error", summary: "Could not complete", detail: errorText(e), life: 7000 }); await load(); return null; } finally { setBusy(""); }
  };

  // The design is saved per ORDER (chosen before result entry): open the chooser on that choice, and save changes back to the order.
  const openChooser = async (row) => {
    try { const st = await lmApi.reports.orderDesign(row.transactionId); if (st.selected && st.selectedAvailable) setChoice((c) => ({ ...c, [rowKey(row)]: st.selected })); } catch (e) { /* the default is used */ }
    setChoosing(row);
  };
  const pickDesign = async (row, id) => {
    setChoice((c) => ({ ...c, [rowKey(row)]: id }));
    try { await lmApi.reports.setOrderDesign(row.transactionId, id); } catch (e) { /* no permission to save: the choice applies to this screen and the next PDF only */ }
  };

  // "Approval done - release": record the approval, generate the PDF and publish it, from one confirmation. Each step is the ordinary call
  // (own lock, journal and audit entry); the chain stops at the first failure and says what is left.
  const release = async (row, note, pathologistCode) => {
    setBusy(`release:${row.transactionId}:${row.lineNo}`);
    try {
      const r = await releaseReport({ api: lmApi.reports, txId: row.transactionId, lineNo: row.lineNo, resultVersion: row.resultVersion, stage: row.stage, note, pathologistCode, design: choice[rowKey(row)] });
      const m = releaseSummary(r, r.error ? errorText(r.error) : "");
      showGlobalToast({ severity: m.severity, summary: m.summary, detail: m.detail, life: r.ok ? 3500 : 12000 });
    } finally { setBusy(""); await load(); }
  };

  const step = (row) => {
    const n = nextStep(row, can);
    if (!n) return null;
    const run = n.key === "release" ? () => setApproving({ row, note: "", pathologistCode: "" }) : () => release(row, undefined);
    return <Button label={n.label} icon={n.icon} size="small" className="whitespace-nowrap" onClick={run} disabled={!!busy} data-testid={`step-${n.key}`} />;
  };

  // autoPrint opens the viewer and starts printing as soon as the PDF has loaded (the technician's "Print" button).
  const preview = async (row, reportNo, autoPrint = false) => {
    try { setViewer({ blob: await lmApi.reports.file(row.transactionId, row.lineNo, reportNo), row, reportNo, autoPrint }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not open the report", detail: errorText(e), life: 6000 }); }
  };
  const save = async (row, reportNo) => {
    try { downloadBlob(await lmApi.reports.file(row.transactionId, row.lineNo, reportNo), pdfName(row, reportNo)); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not download", detail: errorText(e), life: 6000 }); }
  };
  const openDetail = async (row) => { try { setDetail({ row, data: await lmApi.reports.get(row.transactionId, row.lineNo) }); } catch (e) { showGlobalToast({ severity: "error", summary: "Report", detail: errorText(e), life: 6000 }); } };

  const tableRows = useMemo(() => (rows || []).map((r, i) => ({ ...r, _sn: pg.first + i + 1 })), [rows, pg.first]);
  const header = (
    <LabTableHeader title="Laboratory Reports" subtitle="One click after the manual approval: it is recorded, the PDF is made and published to reception. Approval itself happens outside this software."
      count={meta.total ?? (rows ? rows.length : 0)} countLabel="Reports"
      actions={<>
        <RefreshButton onClick={load} />
        <DebouncedSearch onSearch={(v) => { setPg((c) => ({ first: 0, rows: c.rows, skip: 0, prev: [] })); setSearch(v); }} placeholder="Search by order number or patient ID" minWidth="19rem" />
      </>}
      filters={<LabTabs label="Report tabs" testId="report-tabs" value={searching ? null : tab}
        tabs={WORK_TABS.map((t) => ({ value: t.value, label: t.label, count: counts ? counts[t.value] : undefined }))}
        onChange={(v) => { setPg((c) => ({ first: 0, rows: c.rows, skip: 0, prev: [] })); setTab(v); if (tab === v) load(); }}>
        {searching && <span className="self-center text-xs text-gray-500">Search results from both tabs</span>}
      </LabTabs>} />
  );

  return (
    <>
      <div className="card">
        <DataTable value={tableRows} header={header} emptyMessage={searching ? "Nothing found." : tab === "waiting" ? "Nothing is waiting for approval." : "No approved reports yet."} {...TABLE_PROPS}
          lazy first={pg.first} rows={pg.rows} totalRecords={meta.total ?? (pg.first + tableRows.length + (meta.more ? 1 : 0))} onPage={onPage}>
          <Column field="_sn" header="S. No" />
          <Column header="Order No." body={(r) => <div><span className="font-mono whitespace-nowrap">{r.orderNumber}</span><div className="text-xs text-gray-500">Token {r.token ?? "-"}</div></div>} />
          <Column header="Patient" style={{ minWidth: "10rem" }} body={(r) => <span className="font-medium">{r.patient?.name || "Walk-in"}</span>} />
          <Column header="Patient ID" body={(r) => <span className="font-mono whitespace-nowrap">{r.patient?.patientRef || "-"}</span>} />
          <Column header="Ordered by" body={(r) => <span title={orderedByTitle(r.orderedBy)}>{orderedByName(r.orderedBy)}</span>} />
          <Column header="Referred by" body={(r) => <span className="whitespace-nowrap" title={referredByTitle(r.referredBy)}>{referredByText(r.referredBy)}</span>} />
          <Column header="Test" body={(r) => r.testName} />
          <Column header="Result" body={(r) => <div>v{r.resultVersion}{r.correctionOpen ? <div className="text-xs text-amber-700">correction open</div> : null}</div>} />
          <Column header="Report" style={{ minWidth: "13rem" }} body={(r) => {
            const st = STAGES[r.stage] || { label: r.stage, severity: "info" };
            return (
              <div>
                <Tag value={st.label} severity={st.severity} />
                {r.outdated && <div className="text-xs text-amber-700 mt-1">The earlier report was replaced; this corrected result needs a new approval.</div>}
                {r.orderStatus === "cancelled" && <div className="text-xs text-red-700 mt-1">Order cancelled in HMS</div>}
                {r.approval && <div className="text-xs text-gray-500 mt-1">{approvalText(r.approval)} {fmtTime(r.approval.at)}</div>}
                {!r.outdated && ["published", "viewed", "confirmed"].includes(r.stage) && <PortalStatus portal={r.portal} published canResend={!!can.approveReports} resend={(email) => lmApi.reports.portalResend(r.transactionId, r.lineNo, email)} onChanged={load} />}
              </div>
            );
          }} />
          <Column header="Actions" body={(r) => (
            <div className="flex items-center gap-2 flex-nowrap">
              {step(r)}
              {designs && designs.designs.length > 0 && r.stage !== "published" && r.stage !== "viewed" && r.stage !== "confirmed" && <IconAction icon="pi-palette" severity="help" size="small" tip={choice[rowKey(r)] ? `Report design: ${designName(designs.designs, choice[rowKey(r)])}` : "Preview this report in another layout"} onClick={() => openChooser(r)} />}
              {r.reportNo > 0 && <IconAction icon="pi-eye" size="small" tip="Preview report" onClick={() => preview(r)} />}
              {r.reportNo > 0 && <IconAction icon="pi-print" severity="success" size="small" tip="Print report" onClick={() => preview(r, undefined, true)} />}
              {r.reportNo > 0 && <IconAction icon="pi-download" severity="secondary" size="small" tip="Download PDF" onClick={() => save(r)} />}
              {can.approveReports && r.canRevoke && <Button label="Revoke approval" size="small" severity="danger" outlined onClick={() => setRevoking({ row: r, reason: "" })} />}
              <IconAction icon="pi-info-circle" severity="secondary" size="small" tip="History" onClick={() => openDetail(r)} />
            </div>
          )} />
        </DataTable>
      </div>

      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row, viewer.reportNo)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}`} autoPrint={!!viewer.autoPrint} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row, viewer.reportNo))} onHide={() => setViewer(null)} />}
      {choosing && designs && (
        <ReportDesignDialog row={choosing} designs={designs} selected={choice[rowKey(choosing)]} onSelect={(id) => pickDesign(choosing, id)} onHide={() => setChoosing(null)} />
      )}

      <Dialog header="Approval done - release" visible={!!approving} onHide={() => setApproving(null)} style={{ width: "32rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setApproving(null)} /><Button label="Approval was completed - release" icon="pi pi-check" disabled={!!busy} data-testid="confirm-release" onClick={async () => { const a = approving; setApproving(null); await release(a.row, a.note.trim() || undefined, a.pathologistCode || undefined); }} /></div>}>
        {approving && (
          <div className="space-y-3 text-sm">
            <p>Confirm that the hospital's manual approval of <strong>{approving.row.testName}</strong> (order {approving.row.orderNumber}, result version {approving.row.resultVersion}) has been completed.</p>
            <p className="text-xs text-gray-500">This records only who confirmed it and when. The PDF is then generated and published to reception automatically.</p>
            <div>
              <label className="block text-xs text-gray-500 mb-1">Pathologist (optional)</label>
              <Dropdown value={approving.pathologistCode} options={pathologists.map((p) => ({ label: p.name, value: p.code }))} onChange={(e) => setApproving({ ...approving, pathologistCode: e.value })} placeholder={pathologists.length ? "Who verified this report" : "No pathologists set up (ask the Administrator)"} className="w-full" showClear={!!approving.pathologistCode} data-testid="approval-pathologist" />
            </div>
            <InputText value={approving.note} onChange={(e) => setApproving({ ...approving, note: e.target.value })} placeholder="Optional note (e.g. reference of the paper approval)" className="w-full" maxLength={300} />
          </div>
        )}
      </Dialog>

      <Dialog header="Revoke approval" visible={!!revoking} onHide={() => setRevoking(null)} style={{ width: "30rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setRevoking(null)} /><Button label="Revoke" severity="danger" icon="pi pi-undo" disabled={!!busy || (revoking?.reason || "").trim().length < 3} onClick={async () => { const r = revoking; setRevoking(null); await act("revoke", r.row, () => lmApi.reports.revoke(r.row.transactionId, r.row.lineNo, r.reason.trim()), "Approval revoked"); }} /></div>}>
        {revoking && (
          <div className="space-y-3 text-sm">
            <p>Revoking returns this result to <em>awaiting manual approval</em>. The revoke and its reason stay in the history. A published report cannot be revoked: correct the result instead.</p>
            <InputText value={revoking.reason} onChange={(e) => setRevoking({ ...revoking, reason: e.target.value })} placeholder="Reason" className="w-full" maxLength={300} autoFocus />
          </div>
        )}
      </Dialog>

      <Dialog header={detail ? `${detail.row.testName} - order ${detail.row.orderNumber}` : ""} visible={!!detail} onHide={() => setDetail(null)} style={{ width: "40rem" }}>
        {detail && (
          <div className="space-y-3 text-sm">
            <div><strong>Reports generated</strong>
              {detail.data.versions.length === 0 ? <div className="text-gray-500">None yet.</div> : (
                <ul className="list-disc pl-5">{detail.data.versions.map((v) => (
                  <li key={v.reportNo}>Report {v.reportNo} for result v{v.resultVersion}, {fmtTime(v.generatedAt)} by {v.generatedBy?.name || "-"} ({v.pages} page{v.pages === 1 ? "" : "s"})
                    <Button label="View" size="small" text onClick={() => preview(detail.row, v.reportNo)} /></li>))}</ul>)}
            </div>
            <div><strong>Revocations</strong>
              {detail.data.revocations.length === 0 ? <div className="text-gray-500">None.</div> : <ul className="list-disc pl-5">{detail.data.revocations.map((r, i) => <li key={i}>{fmtTime(r.at)} by {r.by?.name || "-"}: {r.reason}</li>)}</ul>}
            </div>
            <div><strong>Earlier approvals replaced by a correction or revoked</strong>
              {detail.data.history.length === 0 ? <div className="text-gray-500">None.</div> : <ul className="list-disc pl-5">{detail.data.history.map((h, i) => <li key={i}>Result v{h.resultVersion}, was {h.stage}</li>)}</ul>}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
};
