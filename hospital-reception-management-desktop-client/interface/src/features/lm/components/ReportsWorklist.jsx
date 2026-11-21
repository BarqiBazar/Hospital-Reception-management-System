import { useCallback, useContext, useEffect, useState } from "react";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useSearchParams } from "react-router-dom";
import { orderedByName, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../api/lmApi";
import { STAGES, WORK_TABS, approvalText, downloadBlob, nextStep, pdfName } from "../utils/reportHelpers";
import { releaseReport, releaseSummary } from "../utils/releaseReport";
import { PdfViewerDialog } from "./PdfViewerDialog";
import { fmtTime } from "../utils/resultHelpers";
import { designName, rowKey } from "../utils/reportDesignHelpers";
import { ReportDesignDialog } from "./ReportDesignDialog";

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
  const [orderNumber, setOrderNumber] = useState("");
  const [patientRef, setPatientRef] = useState("");
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const [approving, setApproving] = useState(null);     // { row, note }
  const [revoking, setRevoking] = useState(null);       // { row, reason }
  const [detail, setDetail] = useState(null);           // { row, data }
  const [designs, setDesigns] = useState(null);         // { defaultDesign, designs: [{ id, name, summary }] }
  const [choice, setChoice] = useState({});             // design chosen per report line (used when the PDF is generated)
  const [choosing, setChoosing] = useState(null);       // the row whose design is being chosen
  const [viewer, setViewer] = useState(null);           // { blob, row, reportNo }: the report shown in the app

  const searching = !!(orderNumber.trim() || patientRef.trim());
  const load = useCallback(async () => {
    try {
      if (searching) { setRows(await lmApi.reports.worklist({ stage: "all", orderNumber: orderNumber.trim(), patientRef: patientRef.trim() })); setCounts(null); return; }
      // Both tabs are fetched so the tab labels carry live counts; the page shows the active one.
      const [waiting, approved] = await Promise.all(WORK_TABS.map((t) => lmApi.reports.worklist({ stage: t.stage })));
      setCounts({ waiting: waiting.length, approved: approved.length });
      setRows(tab === "waiting" ? waiting : approved);
    } catch (e) { setRows([]); showGlobalToast({ severity: "warn", summary: "Reports", detail: errorText(e), life: 6000 }); }
  }, [tab, searching, orderNumber, patientRef, showGlobalToast]);
  useEffect(() => { load(); }, [tab]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh("lm-reports", () => load());
  useEffect(() => { (async () => { try { setDesigns(await lmApi.reports.designs()); } catch (e) { setDesigns(null); } })(); }, []);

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
  const release = async (row, note) => {
    setBusy(`release:${row.transactionId}:${row.lineNo}`);
    try {
      const r = await releaseReport({ api: lmApi.reports, txId: row.transactionId, lineNo: row.lineNo, resultVersion: row.resultVersion, stage: row.stage, note, design: choice[rowKey(row)] });
      const m = releaseSummary(r, r.error ? errorText(r.error) : "");
      showGlobalToast({ severity: m.severity, summary: m.summary, detail: m.detail, life: r.ok ? 3500 : 12000 });
    } finally { setBusy(""); await load(); }
  };

  const step = (row) => {
    const n = nextStep(row, can);
    if (!n) return null;
    const run = n.key === "release" ? () => setApproving({ row, note: "" }) : () => release(row, undefined);
    return <Button label={n.label} icon={n.icon} size="small" onClick={run} disabled={!!busy} data-testid={`step-${n.key}`} />;
  };

  const preview = async (row, reportNo) => {
    try { setViewer({ blob: await lmApi.reports.file(row.transactionId, row.lineNo, reportNo), row, reportNo }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not open the report", detail: errorText(e), life: 6000 }); }
  };
  const save = async (row, reportNo) => {
    try { downloadBlob(await lmApi.reports.file(row.transactionId, row.lineNo, reportNo), pdfName(row, reportNo)); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Could not download", detail: errorText(e), life: 6000 }); }
  };
  const openDetail = async (row) => { try { setDetail({ row, data: await lmApi.reports.get(row.transactionId, row.lineNo) }); } catch (e) { showGlobalToast({ severity: "error", summary: "Report", detail: errorText(e), life: 6000 }); } };

  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-file-pdf" style={{ color: "#2563eb" }} />Laboratory Reports</h2>
        <p className="text-sm text-gray-500">One click after the manual approval: it is recorded, the PDF is made and published to reception. Approval itself happens outside this software.</p>
      </div>
      <div className="border rounded p-3 space-y-3">
        <div role="tablist" aria-label="Report tabs" className="flex gap-2" data-testid="report-tabs">
          {WORK_TABS.map((t) => {
            const on = !searching && tab === t.value;
            return (
              <button key={t.value} type="button" role="tab" aria-selected={on} data-testid={`tab-${t.value}`}
                onClick={() => { setOrderNumber(""); setPatientRef(""); setTab(t.value); if (tab === t.value) load(); }}
                className={`px-4 py-2 rounded-lg border text-sm font-semibold ${on ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"}`}>
                {t.label}{counts ? <span className={`ml-2 px-2 py-0.5 rounded-full text-xs ${on ? "bg-white text-blue-700" : "bg-gray-100 text-gray-700"}`}>{counts[t.value]}</span> : null}
              </button>
            );
          })}
          {searching && <span className="self-center text-xs text-gray-500">Search results from both tabs</span>}
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <InputText value={orderNumber} onChange={(e) => { setOrderNumber(e.target.value); setPatientRef(""); }} onKeyDown={(e) => e.key === "Enter" && load()} placeholder="HMS order number" className="w-56 font-mono" />
          <InputText value={patientRef} onChange={(e) => { setPatientRef(e.target.value); setOrderNumber(""); }} onKeyDown={(e) => e.key === "Enter" && load()} placeholder="Patient ID" className="w-48 font-mono" />
          <Button label="Search" icon="pi pi-search" onClick={load} disabled={!orderNumber.trim() && !patientRef.trim()} />
          <Button label="Refresh" icon="pi pi-refresh" text onClick={load} />
        </div>
      </div>

      {rows && rows.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">{searching ? "Nothing found." : tab === "waiting" ? "Nothing is waiting for approval." : "No approved reports yet."}</div>}
      {rows && rows.length > 0 && (
        <table className="w-full text-sm border rounded">
          <thead><tr className="text-left text-xs text-gray-500 bg-gray-50"><th className="p-2">Order</th><th>Patient</th><th>Ordered by</th><th>Referred by</th><th>Test</th><th>Result</th><th>Report</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const st = STAGES[r.stage] || { label: r.stage, severity: "info" };
              return (
                <tr key={`${r.transactionId}:${r.lineNo}`} className="border-t align-top">
                  <td className="p-2 font-mono">{r.orderNumber}<div className="text-xs text-gray-500">token {r.token ?? "-"}</div></td>
                  <td>{r.patient?.name || "Walk-in"}<div className="text-xs text-gray-500">{r.patient?.patientRef || ""}</div></td>
                  <td title={orderedByTitle(r.orderedBy)}>{orderedByName(r.orderedBy)}</td>
                  <td title={referredByTitle(r.referredBy)}>{referredByText(r.referredBy)}</td>
                  <td>{r.testName}</td>
                  <td>v{r.resultVersion}{r.correctionOpen ? <div className="text-xs text-amber-700">correction open</div> : null}</td>
                  <td>
                    <Tag value={st.label} severity={st.severity} />
                    {r.outdated && <div className="text-xs text-amber-700 mt-1">The earlier report was replaced; this corrected result needs a new approval.</div>}
                    {r.orderStatus === "cancelled" && <div className="text-xs text-red-700 mt-1">Order cancelled in HMS</div>}
                    {r.approval && <div className="text-xs text-gray-500 mt-1">{approvalText(r.approval)} {fmtTime(r.approval.at)}</div>}
                  </td>
                  <td className="text-right p-2 space-x-1 whitespace-nowrap">
                    {step(r)}
                    {designs && designs.designs.length > 0 && r.stage !== "published" && r.stage !== "viewed" && r.stage !== "confirmed" && <Button icon="pi pi-palette" size="small" text aria-label="Choose report design" onClick={() => openChooser(r)} tooltip={choice[rowKey(r)] ? `Selected: ${designName(designs.designs, choice[rowKey(r)])}` : "Preview this report in another layout"} />}
                    {r.reportNo > 0 && <Button label="Preview" icon="pi pi-eye" size="small" text onClick={() => preview(r)} />}
                    {r.reportNo > 0 && <Button icon="pi pi-download" size="small" text tooltip="Download PDF" onClick={() => save(r)} />}
                    {can.approveReports && r.canRevoke && <Button label="Revoke approval" size="small" text severity="danger" onClick={() => setRevoking({ row: r, reason: "" })} />}
                    <Button icon="pi pi-info-circle" size="small" text tooltip="History" onClick={() => openDetail(r)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {viewer && <PdfViewerDialog blob={viewer.blob} filename={pdfName(viewer.row, viewer.reportNo)} title={`${viewer.row.testName} - order ${viewer.row.orderNumber}`} onDownload={() => downloadBlob(viewer.blob, pdfName(viewer.row, viewer.reportNo))} onHide={() => setViewer(null)} />}
      {choosing && designs && (
        <ReportDesignDialog row={choosing} designs={designs} selected={choice[rowKey(choosing)]} onSelect={(id) => pickDesign(choosing, id)} onHide={() => setChoosing(null)} />
      )}

      <Dialog header="Approval done - release" visible={!!approving} onHide={() => setApproving(null)} style={{ width: "32rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setApproving(null)} /><Button label="Approval was completed - release" icon="pi pi-check" disabled={!!busy} data-testid="confirm-release" onClick={async () => { const a = approving; setApproving(null); await release(a.row, a.note.trim() || undefined); }} /></div>}>
        {approving && (
          <div className="space-y-3 text-sm">
            <p>Confirm that the hospital's manual approval of <strong>{approving.row.testName}</strong> (order {approving.row.orderNumber}, result version {approving.row.resultVersion}) has been completed.</p>
            <p className="text-xs text-gray-500">This records only who confirmed it and when. It is not a signature and holds no pathologist information. The PDF is then generated and published to reception automatically.</p>
            <InputText value={approving.note} onChange={(e) => setApproving({ ...approving, note: e.target.value })} placeholder="Optional note (e.g. reference of the paper approval)" className="w-full" maxLength={300} autoFocus />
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
    </div>
  );
};
