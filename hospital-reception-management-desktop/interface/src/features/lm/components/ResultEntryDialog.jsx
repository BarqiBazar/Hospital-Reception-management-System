import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Checkbox } from "primereact/checkbox";
import { Tag } from "primereact/tag";
import { useNavigate } from "react-router-dom";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorCode, errorDetails, errorText } from "../api/lmApi";
import { FormRenderer } from "./FormRenderer";
import { designName } from "../utils/reportDesignHelpers";
import { fieldsOf } from "../utils/templateHelpers";
import { releaseReport, releaseSummary } from "../utils/releaseReport";
import { nextStep } from "../utils/reportHelpers";
import { RESULT_STATUS, missingRequired, realProblemCount, changedFields, defaultsFor, fmtTime, groupMessages, isDirty, submitReview, unchangedDefaults } from "../utils/resultHelpers";

/**
 * Result entry for ONE test line. The form is built automatically from the template and test settings the result is
 * pinned to (the technician chooses nothing). Rules shown here are enforced by the server:
 *  - results can be entered only after every required sample is received;
 *  - drafts may be incomplete and are saved MANUALLY (no autosave);
 *  - submission checks everything; configured hard limits block it; reference-range deviations are warnings;
 *  - a submitted result is READ-ONLY; the only way to change it is a correction with a reason, which creates a new
 *    version. Every earlier version stays available below.
 */
export const ResultEntryDialog = ({ txId, lineNo, can, onHide, onChanged }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [values, setValues] = useState({});
  const [saved, setSaved] = useState({});                  // the values as last saved on the server
  const [messages, setMessages] = useState({});
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(null);              // { kind: "submit" | "correction", warnings, notices, changes }
  const [reasonDlg, setReasonDlg] = useState(null);        // { reason }
  const [leaveDlg, setLeaveDlg] = useState(false);
  const navigate = useNavigate();
  const [relOpt, setRelOpt] = useState({ on: true, note: "" });   // the one-time confirmation that the manual approval was completed (review dialog)
  const [reportRow, setReportRow] = useState(null);                // the report's stage and flags for a submitted result (drives the release banner)
  const [releaseDlg, setReleaseDlg] = useState(null);              // { note }: the same confirmation, opened from the banner
  const [showMissing, setShowMissing] = useState([]);           // required fields still empty, highlighted after the technician tried to submit
  const [viewing, setViewing] = useState(null);            // an older version shown read-only
  const [design, setDesign] = useState(null);              // the order's outer report design state (presentation only)
  const checkSeq = useRef(0);
  const timer = useRef(null);

  const status = view?.result?.status || "none";
  const editable = !!view && !view.cancelled && (
    (status === "none" && view.canStart && can.enterResults)
    || (status === "draft" && can.enterResults)
    || (status === "correcting" && can.correctResults));
  const fields = useMemo(() => fieldsOf(view?.definition), [view]);
  const labels = useMemo(() => Object.fromEntries(fields.map((f) => [f.code, (view?.fieldConfig?.[f.code]?.label) || f.label || f.code])), [fields, view]);
  const dirty = editable && isDirty(saved, values);
  const entered = fields.filter((f) => { const v = values[f.code]; return v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && v.length === 0); }).length;
  const ordered = view?.line?.attributes || null;          // attributes the receptionist billed for this test (null = the whole test)

  const load = useCallback(async () => {
    try {
      const v = await lmApi.results.get(txId, lineNo);
      setView(v); setError(""); setMessages({}); setViewing(null); setShowMissing([]);
      const draft = v.result?.draft?.values;
      let initial = draft || {};
      let flags = {};
      // A brand-new result starts with the defaults the Super Admin configured for this test (never stored until saved; the review
      // before submitting lists every default left unchanged). An existing draft, a correction or a submitted result is never touched.
      if (!draft && !v.result && v.definition) initial = defaultsFor(fieldsOf(v.definition), v.fieldConfig);
      if (!draft && v.result?.status === "submitted" && v.result.currentVersion > 0) { const ver = await lmApi.results.version(txId, lineNo, v.result.currentVersion); initial = ver.values || {}; flags = groupMessages({ evaluations: ver.evaluations || [] }); }
      setValues(initial); setSaved(initial); setMessages(flags);
      return v;
    } catch (e) { setError(errorText(e, "Could not open this result.")); return null; }
  }, [txId, lineNo]);
  useEffect(() => { setView(null); load(); }, [load]);
  const loadDesign = useCallback(async () => { try { setDesign(await lmApi.reports.orderDesign(txId)); } catch (e) { setDesign(null); } }, [txId]);
  useEffect(() => { loadDesign(); }, [loadDesign]);

  // Live check: the SERVER validates (single source of truth); shown under each field while typing. Never blocks saving a draft.
  useEffect(() => {
    if (!editable) return undefined;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const seq = ++checkSeq.current;
      try { const c = await lmApi.results.check(txId, lineNo, values); if (seq === checkSeq.current) setMessages(groupMessages(c)); } catch (e) { /* a structurally impossible value is reported when saving */ }
    }, 500);
    return () => clearTimeout(timer.current);
  }, [values, editable, txId, lineNo]);

  const change = (code, v) => setValues((cur) => ({ ...cur, [code]: v }));
  const fail = (e, summary) => {
    const code = errorCode(e);
    if (code === "LMS_RESULT_INVALID") { setMessages(groupMessages(errorDetails(e) || {})); showGlobalToast({ severity: "error", summary: "Cannot submit", detail: errorText(e), life: 7000 }); return; }
    showGlobalToast({ severity: "error", summary, detail: errorText(e), life: 7000 });
    if (code === "LMS_STALE_DRAFT" || code === "LMS_RESULT_LOCKED") load();
  };

  const saveDraft = async () => {
    setBusy(true);
    try {
      const correcting = status === "correcting";
      const call = correcting ? lmApi.results.saveCorrection : lmApi.results.saveDraft;
      const out = await call(txId, lineNo, values, view.result?.rev);
      setSaved(out.result.draft.values); setMessages(groupMessages(out));
      setView((v) => ({ ...v, result: out.result }));
      const real = (out.errors || []).filter((e) => e.kind !== "required").length; const empty = (out.errors || []).length - real;
      const left = out.canSubmit ? "Ready to submit." : real ? `${real} problem${real === 1 ? "" : "s"} to fix before submitting.` : `${empty} required value${empty === 1 ? "" : "s"} still to fill before submitting.`;
      showGlobalToast({ severity: "success", summary: correcting ? "Correction draft saved" : "Draft saved", detail: left, life: 3500 });
      onChanged && onChanged();
      return out;
    } catch (e) { fail(e, "Could not save"); return null; } finally { setBusy(false); }
  };

  /** Save first (so the server validates exactly what is on screen), then show the review. */
  const openReview = async () => {
    const out = dirty || status === "none" ? await saveDraft() : { errors: [], warnings: [], notices: [], canSubmit: true, ...(await lmApi.results.check(txId, lineNo, values)) };
    if (!out) return;
    setMessages(groupMessages(out));
    if (out.errors && out.errors.length) {
      const real = out.errors.filter((e) => e.kind !== "required");
      const empty = out.errors.filter((e) => e.kind === "required");
      if (real.length) { showGlobalToast({ severity: "warn", summary: "Fix the problems first", detail: `${real.length} problem${real.length === 1 ? "" : "s"} must be fixed before this can be submitted.`, life: 6000 }); return; }
      // Only values that are still empty: ask kindly, highlight them and take the technician to the first one.
      setShowMissing(empty.map((e) => e.fieldCode));
      const names = empty.slice(0, 4).map((e) => e.label || labels[e.fieldCode] || e.fieldCode).join(", ");
      showGlobalToast({ severity: "info", summary: "A few values are still needed", detail: `${names}${empty.length > 4 ? ` and ${empty.length - 4} more` : ""}.`, life: 6000 });
      setTimeout(() => {
        const el = document.querySelector('[data-needs-value="true"]');
        if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); const i = el.querySelector("input:not([disabled]), textarea"); if (i) i.focus(); }
      }, 150);
      return;
    }
    const base = status === "correcting" ? await lmApi.results.version(txId, lineNo, view.result.currentVersion) : null;
    setReview({ kind: status === "correcting" ? "correction" : "submit", warnings: out.warnings || [], notices: out.notices || [], changes: base ? changedFields(base.values, values, labels) : [], defaults: unchangedDefaults(fields, view.fieldConfig, values, labels) });
    setRelOpt({ on: true, note: "" });
  };

  const loadReport = useCallback(async () => {
    if (!can.approveReports) { setReportRow(null); return; }
    try { setReportRow((await lmApi.reports.get(txId, lineNo)).report); } catch (e) { setReportRow(null); }
  }, [txId, lineNo, can.approveReports]);
  useEffect(() => { if (status === "submitted") loadReport(); else setReportRow(null); }, [status, view?.result?.currentVersion, loadReport]);   // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * "Approval done - release": record the manual approval, generate the PDF and publish it. Each step is the ordinary call (own lock, journal and audit
   * entry); it stops at the first failure and tells the technician what is left. The tick-box that precedes it is the person confirming the approval.
   */
  const runRelease = async ({ resultVersion, stage, note }) => {
    const r = await releaseReport({ api: lmApi.reports, txId, lineNo, resultVersion, stage, note: note || undefined, design: undefined }); // the server applies the Administrator default (or the order's earlier saved design)
    const m = releaseSummary(r, r.error ? errorText(r.error) : "");
    showGlobalToast({ severity: m.severity, summary: m.summary, detail: m.detail, life: r.ok ? 3500 : 12000 });
    onChanged && onChanged();
    await loadReport();
    return r;
  };

  const confirmSubmit = async (andRelease = false) => {
    setBusy(true);
    try {
      const rev = (await lmApi.results.get(txId, lineNo)).result.rev;      // the revision just saved
      const out = review.kind === "correction" ? await lmApi.results.submitCorrection(txId, lineNo, rev) : await lmApi.results.submit(txId, lineNo, rev);
      const note = relOpt.note.trim();
      setReview(null);
      showGlobalToast({ severity: "success", summary: review.kind === "correction" ? "Correction submitted" : "Result submitted", detail: `Version ${out.version.version}`, life: 4000 });
      await load(); onChanged && onChanged();
      if (andRelease) await runRelease({ resultVersion: out.version.version, stage: "awaiting_approval", note });
    } catch (e) { setReview(null); fail(e, "Could not submit"); } finally { setBusy(false); }
  };

  const startCorrection = async () => {
    setBusy(true);
    try { await lmApi.results.startCorrection(txId, lineNo, reasonDlg.reason, view.result.rev); setReasonDlg(null); await load(); onChanged && onChanged(); }
    catch (e) { fail(e, "Could not start the correction"); } finally { setBusy(false); }
  };
  const discardCorrection = async () => {
    setBusy(true);
    try { await lmApi.results.discardCorrection(txId, lineNo, view.result.rev); await load(); onChanged && onChanged(); showGlobalToast({ severity: "info", summary: "Correction discarded", detail: "The submitted result is unchanged.", life: 3500 }); }
    catch (e) { fail(e, "Could not discard"); } finally { setBusy(false); }
  };
  const openVersion = async (n) => {
    try { setViewing(await lmApi.results.version(txId, lineNo, n)); } catch (e) { fail(e, "Could not open the version"); }
  };

  const requestClose = () => { if (dirty) setLeaveDlg(true); else onHide(); };
  const o = view?.order; const p = o?.patient;
  // The report design is set by the Administrator (default design); technicians are never asked to pick one.
  const errorCount = realProblemCount(messages);
  const emptyRequired = missingRequired(messages, fields).length;

  return (
    <Dialog header={view ? `${view.line.name} - order ${o.orderNumber}` : "Result"} visible onHide={requestClose} style={{ width: "94vw", maxWidth: "1100px" }}>
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm mb-3">{error}</div>}
      {!view && !error && <div className="text-sm text-gray-500">Loading…</div>}
      {view && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border rounded p-3">
            <div>
              <div className="font-semibold">{p?.name || "Walk-in"}</div>
              <div className="text-sm text-gray-600">{p?.patientRef || "no patient ID"}{view.patientBasis.age != null && view.patientBasis.age !== "" ? ` · ${view.patientBasis.age} y` : " · age not recorded"}{view.patientBasis.gender ? ` · ${view.patientBasis.gender}` : " · gender not recorded"}</div>
              {view.test && <div className="text-xs text-gray-500 mt-1">Test {view.test.code} v{view.test.version} · template {view.test.templateCode} v{view.test.templateVersion}</div>}
            </div>
            <div className="text-right text-sm">
              <Tag value={RESULT_STATUS[status].label} severity={RESULT_STATUS[status].severity} />
              {view.result?.currentVersion > 0 && <div className="text-xs text-gray-500 mt-1">Current version {view.result.currentVersion}{view.result.submittedAt ? ` · submitted ${fmtTime(view.result.submittedAt)} by ${view.result.submittedBy?.name || "-"}` : ""}</div>}
              <div className="text-xs text-gray-500">Token {o.token ?? "-"} · {o.deskName || o.deskId}</div>
            </div>
          </div>

          {ordered && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3" style={{ borderColor: "#bfdbfe", background: "#eff6ff" }} data-testid="ordered-attributes">
              <span className="text-sm font-semibold text-blue-900"><i className="pi pi-list mr-1" />Ordered attributes</span>
              {ordered.filter((a) => !/^comments?$/i.test(String(a.name || a.code || "").trim())).map((a) => <Tag key={a.code} value={a.name} severity="info" />)}
              <span className="text-xs text-blue-800 ml-auto">Only the results for these attributes are entered{fields.length ? ` · ${entered} of ${fields.length} fields filled` : ""}.</span>
            </div>
          )}
          {!ordered && fields.length > 0 && editable && <div className="text-xs text-gray-500">{entered} of {fields.length} fields filled</div>}

          {design && !view.cancelled && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-gray-600" data-testid="report-design-banner">
              <i className="pi pi-palette" style={{ color: "#1a52a0" }} /> Report design: <strong>{designName(design.designs, design.design)}</strong>
            </div>
          )}
          {<>
          {view.cancelled && <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">This order was cancelled in HMS. Nothing can be entered or changed.</div>}
          {o.reviewRequired && <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">HMS changed this order after work started: {o.reviewRequired.reason}. Check with reception before relying on it.</div>}
          {view.configProblem && <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">{view.configProblem}</div>}
          {!view.cancelled && status === "none" && !view.readiness.ready && <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">{view.readiness.reason} Results can be entered only after every required sample for this test is received.</div>}
          {status === "correcting" && (
            <div className="p-3 rounded bg-blue-50 text-blue-900 text-sm">
              Correcting version {view.result.correction ? view.result.draft?.basedOnVersion : ""}. Reason: <strong>{view.result.correction?.reason}</strong>. Submitting creates version {view.result.currentVersion + 1}; the earlier versions stay unchanged.
            </div>
          )}
          {status === "submitted" && can.approveReports && reportRow && nextStep(reportRow, can) && !view.cancelled && (
            <div className="p-3 rounded border text-sm flex flex-wrap items-center gap-3" style={{ borderColor: "#bfdbfe", background: "#eff6ff" }} data-testid="release-banner">
              <i className="pi pi-send" style={{ color: "#1a52a0" }} />
              <span className="flex-1 min-w-[14rem]">{reportRow.canApprove ? "Submitted. This report is waiting for the manual approval to be recorded and released to reception." : "The release stopped half-way (" + (reportRow.stage === "generated" ? "PDF generated, not yet published" : "approval recorded, PDF not generated") + ")."}</span>
              {reportRow.canApprove
                ? <Button label="Approval done - release" icon="pi pi-check-circle" size="small" onClick={() => setReleaseDlg({ note: "" })} disabled={busy} data-testid="banner-release" />
                : <Button label="Finish release" icon="pi pi-send" size="small" onClick={async () => { setBusy(true); try { await runRelease({ resultVersion: reportRow.resultVersion, stage: reportRow.stage }); } finally { setBusy(false); } }} disabled={busy} data-testid="banner-finish" />}
              <Button label="Go to Reports" icon="pi pi-external-link" size="small" text onClick={() => { onHide(); navigate("/lms/reports"); }} />
            </div>
          )}
          {status === "submitted" && <div className="p-3 rounded bg-gray-50 text-gray-700 text-sm">This result is submitted and read-only. To change it, start a correction (a reason is required); that creates a new version.</div>}

          {view.definition && (view.result || view.canStart || view.readiness.ready) && (
            <FormRenderer definition={view.definition} fieldConfig={view.fieldConfig} values={viewing ? viewing.values : values} onChange={change} readOnly={!!viewing || !editable} entry autoFocus messages={viewing ? {} : messages} highlightMissing={showMissing} />
          )}
          {viewing && (
            <div className="p-3 rounded bg-blue-50 text-blue-900 text-sm flex items-center justify-between">
              <span>Showing version {viewing.version} (read-only){viewing.reason ? ` - correction reason: ${viewing.reason}` : ""}. {viewing.warnings?.length ? `${viewing.warnings.length} value(s) were outside the reference range.` : ""}</span>
              <Button label="Back to current" text size="small" onClick={() => setViewing(null)} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {editable && <Button label={status === "correcting" ? "Save correction draft" : "Save draft"} icon="pi pi-save" outlined onClick={saveDraft} disabled={busy || !dirty} />}
            {editable && <Button label={status === "correcting" ? "Review and submit correction" : "Review and submit"} icon="pi pi-check" onClick={openReview} disabled={busy} />}
            {status === "correcting" && can.correctResults && <Button label="Discard correction" icon="pi pi-times" severity="danger" text onClick={discardCorrection} disabled={busy} />}
            {status === "submitted" && can.correctResults && !view.cancelled && <Button label="Correct result" icon="pi pi-pencil" severity="secondary" outlined onClick={() => setReasonDlg({ reason: "" })} disabled={busy} />}
            {editable && dirty && <span className="text-xs text-amber-700">Unsaved changes</span>}
            {editable && errorCount > 0 && <span className="text-xs text-red-700">{errorCount} problem{errorCount === 1 ? "" : "s"} to fix before submitting (a draft can still be saved)</span>}
            {editable && errorCount === 0 && emptyRequired > 0 && <span className="text-xs text-gray-500">{emptyRequired} required value{emptyRequired === 1 ? "" : "s"} still empty</span>}
          </div>

          {view.versions.length > 0 && (
            <div>
              <h4 className="font-semibold mb-2">Version history</h4>
              <table className="lab-table">
                <thead><tr><th>Version</th><th>Submitted</th><th>By</th><th>Reason</th><th>Changed fields</th><th>Reference-range notes</th><th /></tr></thead>
                <tbody>
                  {[...view.versions].reverse().map((v) => (
                    <tr key={v.version}>
                      <td className="font-semibold">v{v.version}{v.version === view.result.currentVersion ? " (current)" : ""}</td>
                      <td>{fmtTime(v.submittedAt)}</td><td>{v.submittedBy?.name || "-"}</td><td>{v.reason || "-"}</td><td>{v.version === 1 ? "-" : v.changedFields}</td><td>{v.warnings}</td>
                      <td className="text-right"><Button label="View" size="small" text onClick={() => openVersion(v.version)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          </>}
        </div>
      )}

      <Dialog header={review?.kind === "correction" ? "Submit correction" : "Submit result"} visible={!!review} onHide={() => setReview(null)} style={{ width: "34rem" }}
        footer={<div className="flex flex-wrap justify-end gap-2"><Button label="Back" text onClick={() => setReview(null)} /><Button label={review?.kind === "correction" ? "Submit correction" : "Submit result"} icon="pi pi-check" outlined={can.approveReports} onClick={() => confirmSubmit(false)} disabled={busy} data-testid="submit-only" />{can.approveReports && <Button label="Submit and release to reception" icon="pi pi-send" onClick={() => confirmSubmit(true)} disabled={busy || !relOpt.on} data-testid="submit-release" tooltip={relOpt.on ? undefined : "Tick that the manual approval was completed first"} tooltipOptions={{ showOnDisabled: true }} />}</div>}>
        {review && (
          <div className="space-y-3 text-sm">
            <p>{submitReview(review).summary}</p>
            {review.warnings.length > 0 && <ul className="list-disc pl-5 text-amber-800">{review.warnings.map((w, i) => <li key={i}><strong>{w.label}</strong> {w.value}: {w.message}</li>)}</ul>}
            {review.notices.length > 0 && <ul className="list-disc pl-5 text-gray-600">{review.notices.map((n, i) => <li key={i}><strong>{n.label}</strong>: {n.message}</li>)}</ul>}
            {review.kind === "submit" && review.defaults && review.defaults.length > 0 && (
              <div className="p-2 rounded bg-amber-50 text-amber-900" data-testid="unchanged-defaults">
                <div className="font-medium">Still showing the pre-selected default. Confirm you observed {review.defaults.length === 1 ? "this finding" : "these findings"}:</div>
                <ul className="list-disc pl-5">{review.defaults.map((d) => <li key={d.code}><strong>{d.label}</strong>: {d.value}</li>)}</ul>
                <div className="text-xs mt-1">If any is different, press Back and change it.</div>
              </div>
            )}
            {review.kind === "correction" && (
              <div>
                <div className="font-medium mb-1">Changes from version {view.result.currentVersion}:</div>
                <ul className="list-disc pl-5">{review.changes.map((c) => <li key={c.code}>{c.label}: {c.from} → {c.to}</li>)}</ul>
                {review.changes.length === 0 && <div className="text-red-700">No value was changed, so there is nothing to submit.</div>}
              </div>
            )}
            {can.approveReports && (
              <div className="p-2 rounded border space-y-2" style={{ borderColor: "#bfdbfe", background: "#f8fbff" }} data-testid="release-confirm">
                <label className="flex items-start gap-2 cursor-pointer"><Checkbox inputId="rel-on" checked={relOpt.on} onChange={(e) => setRelOpt((o) => ({ ...o, on: !!e.checked }))} /><span>The hospital&apos;s <strong>manual approval was completed</strong>. Release this report to reception after submitting. <span className="text-xs text-gray-500">(This only records who confirmed it and when; approval itself happens outside the software.)</span></span></label>
                {relOpt.on && <InputText value={relOpt.note} onChange={(e) => setRelOpt((o) => ({ ...o, note: e.target.value }))} placeholder="Optional note (e.g. reference of the paper approval)" className="w-full" maxLength={300} />}
              </div>
            )}
            <p className="text-xs text-gray-500">After submitting, the result becomes read-only. {review.kind === "correction" ? "The earlier version is kept." : "A later change needs a correction with a reason."}</p>
          </div>
        )}
      </Dialog>

      <Dialog header="Approval done - release" visible={!!releaseDlg} onHide={() => setReleaseDlg(null)} style={{ width: "32rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setReleaseDlg(null)} /><Button label="Approval was completed - release" icon="pi pi-check" disabled={busy} data-testid="banner-confirm" onClick={async () => { const d = releaseDlg; setReleaseDlg(null); setBusy(true); try { await runRelease({ resultVersion: reportRow.resultVersion, stage: reportRow.stage, note: d.note.trim() }); } finally { setBusy(false); } }} /></div>}>
        {releaseDlg && reportRow && (
          <div className="space-y-3 text-sm">
            <p>Confirm that the hospital&apos;s manual approval of <strong>{view?.line?.name}</strong> (result version {reportRow.resultVersion}) has been completed.</p>
            <p className="text-xs text-gray-500">This records only who confirmed it and when. It is not a signature. The PDF is then generated and published to reception automatically.</p>
            <InputText value={releaseDlg.note} onChange={(e) => setReleaseDlg({ note: e.target.value })} placeholder="Optional note (e.g. reference of the paper approval)" className="w-full" maxLength={300} autoFocus />
          </div>
        )}
      </Dialog>

      <Dialog header="Start a correction" visible={!!reasonDlg} onHide={() => setReasonDlg(null)} style={{ width: "30rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setReasonDlg(null)} /><Button label="Start correction" icon="pi pi-pencil" onClick={startCorrection} disabled={busy || (reasonDlg?.reason || "").trim().length < 3} /></div>}>
        {reasonDlg && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">A correction creates a new version. The submitted version and its history are kept. A reason is required.</p>
            <InputText value={reasonDlg.reason} onChange={(e) => setReasonDlg({ reason: e.target.value })} placeholder="Reason for the correction" className="w-full" maxLength={300} autoFocus />
          </div>
        )}
      </Dialog>

      <Dialog header="Unsaved changes" visible={leaveDlg} onHide={() => setLeaveDlg(false)} style={{ width: "28rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Keep editing" text onClick={() => setLeaveDlg(false)} /><Button label="Discard changes" severity="danger" onClick={() => { setLeaveDlg(false); onHide(); }} /></div>}>
        <p className="text-sm">You have changes that are not saved. Drafts are saved only when you press <strong>Save draft</strong>.</p>
      </Dialog>
    </Dialog>
  );
};
