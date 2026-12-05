import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Checkbox } from "primereact/checkbox";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../api/lmApi";
import { ACTION_LABEL, commonTypes, defaultPick, isSelectable, linesNeedingReplacement, sampleActions } from "../utils/sampleHelpers";
import { RESULT_STATUS, lineAction } from "../utils/resultHelpers";
import { ResultEntryDialog } from "./ResultEntryDialog";
import { CONFIG_STATUS, LINE_STATUS, SAMPLE_STATUS, orderStatusInfo } from "../utils/templateHelpers";
import { fmtDateTime } from "../utils/labFormat";
import { PaymentSummary, PaymentTag } from "./PaymentSummary";
import { pkr } from "../utils/priceListHelpers";
import { orderedByText, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";

const fmt = (iso) => fmtDateTime(iso, "");

/**
 * The technician's working view of one order: patient, assigned tests with their laboratory configuration status and
 * progress, the samples (collection and receipt are separate steps), registering a sample for one or several tests of
 * THIS order, rejecting and replacing, and printing the Code 128 label.
 */
export const OrderDetailDialog = ({ txId, onHide, can, onChanged }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState([]);              // selected line numbers
  const [typeCode, setTypeCode] = useState("");
  const [labelNumber, setLabelNumber] = useState("");     // the number on the tube sticker, typed by the technician (nothing is printed)
  const [replace, setReplace] = useState(null);          // { sampleId } when registering a replacement
  const [reject, setReject] = useState(null);            // { sample, reasonCode, note }
  const [reasons, setReasons] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [performedByCode, setPerformedByCode] = useState("");   // who performed/collected the test: mandatory, separate from the signed-in account
  const [payment, setPayment] = useState(null);          // read from HMS; shown separately from the laboratory status
  const [results, setResults] = useState({});             // lineNo -> { resultStatus, ready, currentVersion }: for the Enter result button of each test
  const [openResult, setOpenResult] = useState(null);    // lineNo whose result form is open on top of this dialog

  const load = useCallback(async () => {
    if (!txId) return;
    try { setDetail(await lmApi.orderDetail(txId)); setError(""); } catch (e) { setError(errorText(e, "Could not load this order.")); }
  }, [txId]);
  useEffect(() => { setPayment(null); if (txId) lmApi.orderPayment(txId).then(setPayment).catch(() => setPayment(null)); }, [txId]);
  useEffect(() => { setDetail(null); setPicked([]); setTypeCode(""); setPerformedByCode(""); setReplace(null); load(); }, [load]);
  useEffect(() => { if (can.edit) lmApi.config.list("rejection-reasons").then((r) => setReasons((r.rejectionReasons || []).filter((x) => x.active))).catch(() => {}); }, [can.edit]);
  useEffect(() => { if (can.create) lmApi.config.list("technicians").then((r) => setTechnicians((r.technicians || []).filter((x) => x.active))).catch(() => {}); }, [can.create]);

  const samples = detail?.samples || [];
  const lines = detail?.lines || [];
  const chosen = lines.filter((l) => picked.includes(l.lineNo));
  const types = useMemo(() => (detail ? commonTypes(chosen, samples) : []), [detail, picked]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (types.length === 1) setTypeCode(types[0]); else if (!types.includes(typeCode)) setTypeCode(""); }, [types]);   // eslint-disable-line react-hooks/exhaustive-deps
  const typeName = (code) => { for (const l of lines) { const r = l.test?.sampleRequirements.find((q) => q.sampleTypeCode === code); if (r) return r.sampleTypeName; } return code; };

  // The result state of each test, so the technician can go straight to result entry from here (no search on the Results page).
  const loadResults = useCallback(async (orderNumber) => {
    if (!orderNumber) return;
    try {
      const found = (await lmApi.results.search({ orderNumber })).find((o) => o.transactionId === txId);
      setResults(Object.fromEntries(((found && found.lines) || []).map((l) => [l.lineNo, l])));
    } catch (e) { setResults({}); }
  }, [txId]);
  useEffect(() => { if (detail && detail.order) loadResults(detail.order.hmsOrderNumber); }, [detail, loadResults]);
  // Every test that still needs a sample (and shares a sample type) is ticked when the order opens: a normal order is registered with ONE click.
  useEffect(() => { if (detail && !replace) setPicked(defaultPick(detail.lines, detail.samples, detail.canRegister && can.create)); }, [detail]);   // eslint-disable-line react-hooks/exhaustive-deps

  const afterChange = async () => { await load(); onChanged && onChanged(); };
  const register = async () => {
    setBusy(true);
    try {
      const label = labelNumber.replace(/\s+/g, "");
      const body = { sampleTypeCode: typeCode, lineNos: picked, performedByCode, ...(label ? { labelNumber: label } : {}), ...(replace ? { replacesSampleId: replace.sampleId } : {}) };
      // Register = received + processing in one action (when this account may), so result entry is open straight away.
      const out = can.edit ? await lmApi.registerSampleAndStart(txId, body) : { sample: await lmApi.registerSample(txId, body), advanced: false, note: null };
      const s = out.sample;
      showGlobalToast({ severity: out.note ? "warn" : "success", summary: out.advanced ? "Sample registered and processing" : "Sample registered", detail: out.note || `${s.labelNumber ? `Label ${s.labelNumber}` : s.sampleId} (${s.lines.map((l) => l.testCode).join(", ")})`, life: out.note ? 9000 : 4000 });
      setPicked([]); setTypeCode(""); setLabelNumber(""); setPerformedByCode(""); setReplace(null);
      await afterChange();
    } catch (e) { showGlobalToast({ severity: "error", summary: "Cannot register sample", detail: errorText(e), life: 7000 }); } finally { setBusy(false); }
  };

  const act = async (sample, action) => {
    setBusy(true);
    try { await lmApi.sampleAction(sample.sampleId, action); await afterChange(); }
    catch (e) { showGlobalToast({ severity: "error", summary: sample.sampleId, detail: errorText(e), life: 6000 }); } finally { setBusy(false); }
  };

  const doReject = async () => {
    setBusy(true);
    try { await lmApi.sampleAction(reject.sample.sampleId, "reject", { reasonCode: reject.reasonCode, note: reject.note }); setReject(null); await afterChange(); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Cannot reject", detail: errorText(e), life: 6000 }); } finally { setBusy(false); }
  };

  const startReplacement = (sample) => { setReplace({ sampleId: sample.sampleId }); setPicked(linesNeedingReplacement(sample, lines)); setTypeCode(sample.sampleTypeCode); setPerformedByCode(""); };

  const order = detail?.order;
  return (
    <Dialog header={order ? `Order ${order.hmsOrderNumber}` : "Order"} visible={!!txId} onHide={onHide} style={{ width: "92vw", maxWidth: "1100px" }}>
      {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm mb-3">{error}</div>}
      {!detail && !error && <div className="text-sm text-gray-500">Loading…</div>}
      {detail && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border rounded p-3">
            <div>
              <div className="font-semibold text-lg">{order.patient?.name || "Walk-in"}</div>
              <div className="text-sm text-gray-600">{order.patient?.patientRef || "no patient ID"}{order.patient?.age != null && order.patient?.age !== "" ? ` · ${order.patient.age} y` : ""}{order.patient?.gender ? ` · ${order.patient.gender}` : ""}</div>
            </div>
            <div className="text-sm text-gray-600 text-right">
              <div>Token {order.hmsTokenNumber ?? "-"} · ordered {fmt(order.orderedAt)}</div>
              <div title={orderedByTitle(order.orderedBy)}>Ordered by <span className="font-medium">{orderedByText(order.orderedBy)}</span></div>
              <div title={referredByTitle(order.referredBy)}>Referred by <span className="font-medium">{referredByText(order.referredBy)}</span></div>
              {(() => { const st = orderStatusInfo({ status: order.status, lines }); return <Tag value={st.label} severity={st.severity} />; })()}
              {order.reviewRequired && <div className="mt-1"><Tag value={`Needs review: ${order.reviewRequired.reason}`} severity="warning" /></div>}
            </div>
          </div>

          {!detail.canRegister && (
            <div className="p-3 rounded bg-amber-50 text-amber-800 text-sm">
              {order.status === "cancelled" ? "This order was cancelled in HMS. No samples can be registered." : "This is a walk-in visit. Register the patient in HMS first, then bill the test again; samples cannot be registered for a walk-in."}
            </div>
          )}

          <div>
            <h4 className="font-semibold mb-2">Assigned tests</h4>
            <table className="lab-table">
              <thead><tr><th className="w-8" /><th>Test</th><th>Configuration</th><th>Sample type</th><th className="lab-num">Price</th><th>Payment</th><th>Laboratory status</th><th>Samples</th><th /></tr></thead>
              <tbody>
                {lines.map((l) => {
                  const selectable = detail.canRegister && can.create && isSelectable(l, samples);
                  const st = LINE_STATUS[l.lineStatus] || { label: l.lineStatus, severity: "info" };
                  return (
                    <tr key={l.lineNo}>
                      <td><Checkbox disabled={!selectable} checked={picked.includes(l.lineNo)} onChange={(e) => setPicked((p) => (e.checked ? [...p, l.lineNo] : p.filter((n) => n !== l.lineNo)))} /></td>
                      <td>{l.name}{l.attributes && l.attributes.length ? <div className="flex flex-wrap gap-1 mt-0.5">{l.attributes.filter((a) => !/^comments?$/i.test(String(a.name || a.code || "").trim())).map((a) => <Tag key={a.code} value={a.name} severity="info" className="text-xs" />)}</div> : null}{l.test && l.test.name !== l.name ? <span className="text-xs text-gray-500"> ({l.test.code})</span> : l.test ? <span className="text-xs text-gray-500"> ({l.test.code})</span> : null}{l.matchedBy === "name" && <span className="text-xs text-amber-700"> matched by name</span>}</td>
                      <td><Tag value={CONFIG_STATUS[l.configStatus].label} severity={CONFIG_STATUS[l.configStatus].severity} /></td>
                      <td>{l.test ? l.test.sampleRequirements.map((r) => r.sampleTypeName).join(" + ") : "-"}</td>
                      <td className="lab-num whitespace-nowrap">{payment ? (() => { const p = payment.tests.find((x) => x.name === l.name); return p ? pkr(p.price) : "-"; })() : "-"}</td>
                      <td><PaymentTag payment={payment} /></td>
                      <td><Tag value={st.label} severity={st.severity} />{l.needsRecollection && <Tag className="ml-1" value="Recollect" severity="danger" />}</td>
                      <td className="font-mono text-xs whitespace-nowrap">{(l.sampleIds || []).join(", ")}</td>
                      <td className="text-right whitespace-nowrap">{(() => {
                        const r = results[l.lineNo]; if (!r) return null;
                        const act = lineAction(r, can); const rs = RESULT_STATUS[r.resultStatus] || RESULT_STATUS.none;
                        if (!act.enabled && r.resultStatus === "none") return <span className="text-xs text-gray-500 whitespace-nowrap" title={act.why}>{act.why ? "Needs a received sample" : ""}</span>;
                        return <span className="whitespace-nowrap">{r.resultStatus !== "none" && <Tag value={rs.label} severity={rs.severity} className="mr-2" />}<Button label={act.label} icon="pi pi-pencil" size="small" disabled={!act.enabled || order.status === "cancelled" && r.resultStatus === "none"} onClick={() => setOpenResult(l.lineNo)} data-testid={`enter-result-${l.lineNo}`} /></span>;
                      })()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {lines.some((l) => l.configStatus !== "configured") && <p className="text-xs text-amber-700 mt-1">A test that "needs configuration" cannot be sampled until the Administrator configures and activates it.</p>}
          </div>

          {can.create && detail.canRegister && (
            <div className="border rounded p-3 space-y-2 bg-gray-50">
              <h4 className="font-semibold">{replace ? `Register a replacement for ${replace.sampleId}` : "Register a sample"}</h4>
              <p className="text-xs text-gray-500">The tests are ticked for you; untick any that go in a different tube. {can.edit ? "The sample is marked received and processing as soon as it is registered, so you can enter the result straight away." : "One sample can serve several tests of this order."}</p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[14rem]">
                  <label className="block text-xs text-gray-500">Sample type</label>
                  <Dropdown value={typeCode} options={types.map((t) => ({ label: typeName(t), value: t }))} onChange={(e) => setTypeCode(e.value)} disabled={!picked.length} placeholder={picked.length ? (types.length ? "Choose" : "No common sample type") : "Tick tests first"} className="w-full" />
                </div>
                <div className="min-w-[14rem]">
                  <label className="block text-xs text-gray-500">Performed by</label>
                  <Dropdown value={performedByCode} options={technicians.map((t) => ({ label: t.name, value: t.code }))} onChange={(e) => setPerformedByCode(e.value)} placeholder={technicians.length ? "Choose who performed this test" : "No technicians set up (ask the Administrator)"} className="w-full" data-testid="sample-performed-by" />
                </div>
                <div className="min-w-[12rem]">
                  <label className="block text-xs text-gray-500" htmlFor="sample-label-number">Label number (optional)</label>
                  <InputText id="sample-label-number" value={labelNumber} onChange={(e) => setLabelNumber(e.target.value.toUpperCase())} maxLength={30} autoComplete="off" placeholder="number on the tube" className="w-full font-mono" data-testid="sample-label-number" />
                </div>
                <Button label="Register" icon="pi pi-plus" onClick={register} disabled={busy || !picked.length || !typeCode || !performedByCode} data-testid="register-sample" />
                {replace && <Button label="Cancel replacement" text onClick={() => { setReplace(null); setPicked([]); setTypeCode(""); setPerformedByCode(""); }} />}
              </div>
              {picked.length > 1 && !types.length && <p className="text-xs text-amber-700">The ticked tests do not share a sample type. Tick fewer tests, or register them separately.</p>}
            </div>
          )}

          <div>
            <h4 className="font-semibold mb-2">Samples</h4>
            {samples.length === 0 && <p className="text-sm text-gray-500">No samples registered for this order yet.</p>}
            <div className="space-y-2">
              {samples.map((s) => {
                const st = SAMPLE_STATUS[s.status];
                const acts = sampleActions(s, can);
                const needsReplacement = s.status === "rejected" && linesNeedingReplacement(s, lines).length > 0;
                return (
                  <div key={s.sampleId} className="border rounded p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2"><span className="font-mono font-semibold">{s.sampleId}</span>{s.labelNumber && <Tag value={`Label ${s.labelNumber}`} severity="info" data-testid={`label-${s.sampleId}`} />}<Tag value={st.label} severity={st.severity} /><span className="text-sm">{s.sampleTypeName}</span></div>
                      <div className="text-xs text-gray-600">Tests: {s.lines.map((l) => l.name).join(", ")}</div>
                      <div className="text-xs text-gray-500">Collected {fmt(s.collectedAt)} by {s.collectedBy?.name || "-"}{s.performedBy?.name ? ` · performed by ${s.performedBy.name}` : ""}{s.receivedAt ? ` · received ${fmt(s.receivedAt)} by ${s.receivedBy?.name || "-"}` : ""}{s.replacesSampleId ? ` · replaces ${s.replacesSampleId}` : ""}</div>
                      {s.rejection && <div className="text-xs text-red-700">Rejected: {s.rejection.reasonName}{s.rejection.note ? ` (${s.rejection.note})` : ""}</div>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {acts.map((a) => <Button key={a} label={ACTION_LABEL[a]} size="small" severity={a === "reject" ? "danger" : undefined} outlined={a === "reject"} disabled={busy} onClick={() => (a === "reject" ? setReject({ sample: s, reasonCode: "", note: "" }) : act(s, a))} />)}
                      {needsReplacement && can.create && detail.canRegister && <Button label="Register replacement" size="small" icon="pi pi-refresh" onClick={() => startReplacement(s)} />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <PaymentSummary payment={payment} />
        </div>
      )}

      {openResult !== null && <ResultEntryDialog txId={txId} lineNo={openResult} can={can} onHide={() => { setOpenResult(null); load(); }} onChanged={() => { onChanged && onChanged(); if (detail && detail.order) loadResults(detail.order.hmsOrderNumber); }} />}

      <Dialog header={`Reject ${reject?.sample?.sampleId || ""}`} visible={!!reject} onHide={() => setReject(null)} style={{ width: "28rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setReject(null)} /><Button label="Reject sample" severity="danger" icon="pi pi-times" onClick={doReject} disabled={!reject?.reasonCode || busy} /></div>}>
        {reject && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">The tests on this sample go back to "awaiting sample" and a replacement can be registered.</p>
            <Dropdown value={reject.reasonCode} options={reasons.map((r) => ({ label: r.name, value: r.code }))} onChange={(e) => setReject({ ...reject, reasonCode: e.value })} placeholder={reasons.length ? "Choose a reason" : "No rejection reasons set up (ask the Administrator)"} className="w-full" />
            <InputText value={reject.note} onChange={(e) => setReject({ ...reject, note: e.target.value })} placeholder="Note (optional)" className="w-full" maxLength={300} />
          </div>
        )}
      </Dialog>
    </Dialog>
  );
};
