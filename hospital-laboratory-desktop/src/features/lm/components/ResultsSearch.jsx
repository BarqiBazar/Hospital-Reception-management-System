import { useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { ResultEntryDialog } from "./ResultEntryDialog";
import { LINE_STATUS } from "../utils/templateHelpers";
import { RESULT_STATUS, currentMonthUtc, fmtTime, lineAction, validateTokenInputs } from "../utils/resultHelpers";

const MODES = [{ label: "Order number", value: "order" }, { label: "Patient ID", value: "patient" }, { label: "Token", value: "token" }];

/**
 * Result entry: find the patient's order by HMS order number, by patient ID, or by TOKEN (a monthly number per desk, so
 * the token search needs the token number, the desk and the month). Then press "Enter result" on a test: the right
 * form opens automatically. The technician never chooses a category, test or template.
 */
export const ResultsSearch = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [mode, setMode] = useState("order");
  const [orderNumber, setOrderNumber] = useState("");
  const [patientRef, setPatientRef] = useState("");
  const [token, setToken] = useState("");
  const [desk, setDesk] = useState("");
  const [month, setMonth] = useState(currentMonthUtc());
  const [desks, setDesks] = useState([]);
  const [tokenErrors, setTokenErrors] = useState({});
  const [orders, setOrders] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);                  // { txId, lineNo }
  const [last, setLast] = useState(null);
  const [waiting, setWaiting] = useState(null);            // work that is ready for result entry (no search needed)
  const loadWaiting = async () => { try { setWaiting(await lmApi.results.waiting()); } catch (e) { setWaiting([]); } };
  useEffect(() => { loadWaiting(); }, []);                 // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh("lm-reports", () => { loadWaiting(); });  // a sample registered or a result submitted anywhere updates the list by itself

  useEffect(() => { lmApi.results.desks().then(setDesks).catch(() => {}); }, []);

  const search = async (q = last) => {
    let query;
    if (q) query = q;
    else if (mode === "order") query = { orderNumber: orderNumber.trim() };
    else if (mode === "patient") query = { patientRef: patientRef.trim() };
    else {
      const v = validateTokenInputs({ token, desk, month });
      setTokenErrors(v.errors);
      if (!v.ok) return;
      query = { token: token.trim(), desk, month: month.trim() };
    }
    if (mode !== "token" && !Object.values(query).some(Boolean)) return;
    setBusy(true); setTokenErrors({});
    try { const found = await lmApi.results.search(query); setOrders(found); setLast(query); }
    catch (e) { setOrders(null); showGlobalToast({ severity: "warn", summary: "Search", detail: errorText(e), life: 6000 }); } finally { setBusy(false); }
  };

  const submitOnEnter = (e) => { if (e.key === "Enter") { setLast(null); search(null); } };

  return (
    <div className="p-4 space-y-4">
      <div>
        <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-pencil" style={{ color: "#2563eb" }} />Result Entry</h2>
        <p className="text-sm text-gray-500">Pick a test from the list below, or search for an order. Press Enter result: the correct form opens automatically.</p>
      </div>

      <div className="border rounded p-3 space-y-3">
        <SelectButton value={mode} options={MODES} onChange={(e) => { if (e.value) { setMode(e.value); setOrders(null); setLast(null); setTokenErrors({}); } }} />
        {mode === "order" && <div className="flex gap-2"><InputText value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} onKeyDown={submitOnEnter} placeholder="HMS order (receipt) number" className="w-72 font-mono" autoFocus /><Button label="Search" icon="pi pi-search" onClick={() => { setLast(null); search(null); }} loading={busy} disabled={!orderNumber.trim()} /></div>}
        {mode === "patient" && <div className="flex gap-2"><InputText value={patientRef} onChange={(e) => setPatientRef(e.target.value)} onKeyDown={submitOnEnter} placeholder="Patient ID, e.g. P-000123" className="w-72 font-mono" autoFocus /><Button label="Search" icon="pi pi-search" onClick={() => { setLast(null); search(null); }} loading={busy} disabled={!patientRef.trim()} /></div>}
        {mode === "token" && (
          <div className="space-y-2">
            <p className="text-xs text-gray-500">A token is a number that restarts every month at each desk, so the same number exists at many desks and in many months. Enter all three: the token number, the desk and the month (year-month, UTC).</p>
            <div className="flex flex-wrap items-start gap-3">
              <div><label className="block text-xs text-gray-500">Token number</label><InputText value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={submitOnEnter} className="w-32 font-mono" />{tokenErrors.token && <div className="text-xs text-red-700">{tokenErrors.token}</div>}</div>
              <div><label className="block text-xs text-gray-500">Desk</label><Dropdown value={desk} options={desks.map((d) => ({ label: `${d.name}${d.name !== d.deskId ? ` (${d.deskId})` : ""}`, value: d.deskId }))} onChange={(e) => setDesk(e.value)} placeholder="Choose the desk" className="w-64" />{tokenErrors.desk && <div className="text-xs text-red-700">{tokenErrors.desk}</div>}</div>
              <div><label className="block text-xs text-gray-500">Month (year-month)</label><InputText value={month} onChange={(e) => setMonth(e.target.value)} onKeyDown={submitOnEnter} className="w-32 font-mono" placeholder="2026-11" />{tokenErrors.month && <div className="text-xs text-red-700">{tokenErrors.month}</div>}</div>
              <div className="pt-4"><Button label="Search" icon="pi pi-search" onClick={() => { setLast(null); search(null); }} loading={busy} /></div>
            </div>
          </div>
        )}
      </div>

      {orders && orders.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">No order found.</div>}
      {orders === null && (
        <div className="flex items-center justify-between" data-testid="waiting-heading">
          <h3 className="font-semibold">Ready for result entry{waiting ? <span className="ml-2 px-2 py-0.5 rounded-full text-xs bg-gray-100 text-gray-700">{waiting.reduce((n, o) => n + o.lines.length, 0)} test{waiting.reduce((n, o) => n + o.lines.length, 0) === 1 ? "" : "s"}</span> : null}</h3>
          <Button label="Refresh" icon="pi pi-refresh" text size="small" onClick={loadWaiting} />
        </div>
      )}
      {orders === null && waiting && waiting.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">Nothing is waiting for a result. Register a sample from Lab Orders or Samples and it appears here.</div>}
      {(orders === null ? (waiting || []) : orders).map((o) => (
        <div key={o.transactionId} className="border rounded">
          <div className="flex flex-wrap items-start justify-between gap-2 p-3 bg-gray-50 rounded-t">
            <div>
              <div className="font-semibold">{o.patient?.name || "Walk-in"} <span className="text-sm font-normal text-gray-600">{o.patient?.patientRef || ""}</span></div>
              <div className="text-xs text-gray-600">Order <span className="font-mono">{o.orderNumber}</span> · token {o.token ?? "-"} · {o.deskName || o.deskId} · {fmtTime(o.orderedAt)}</div>
            </div>
            <div className="flex gap-1">
              <Tag value={{ received: "Received", in_progress: "In progress", cancelled: "Cancelled in HMS" }[o.status] || o.status} severity={o.status === "cancelled" ? "danger" : o.status === "in_progress" ? "warning" : "success"} />
              {o.reviewRequired && <Tag value="Needs review" severity="warning" title={o.reviewRequired.reason} />}
            </div>
          </div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-gray-500"><th className="px-3 py-1">Test</th><th>Samples</th><th>Result</th><th /></tr></thead>
            <tbody>
              {o.lines.map((l) => {
                const act = lineAction(l, can);
                const ls = LINE_STATUS[l.lineStatus] || { label: l.lineStatus, severity: "info" }; const rs = RESULT_STATUS[l.resultStatus];
                return (
                  <tr key={l.lineNo} className="border-t">
                    <td className="px-3 py-2">{l.name}</td>
                    <td><Tag value={ls.label} severity={ls.severity} /></td>
                    <td><Tag value={rs.label} severity={rs.severity} />{l.currentVersion > 0 ? <span className="text-xs text-gray-500 ml-2">v{l.currentVersion}</span> : null}</td>
                    <td className="text-right pr-3"><Button label={act.label} size="small" icon="pi pi-pencil" disabled={!act.enabled || o.status === "cancelled" && l.resultStatus === "none"} tooltip={act.why} onClick={() => setOpen({ txId: o.transactionId, lineNo: l.lineNo })} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      {open && <ResultEntryDialog txId={open.txId} lineNo={open.lineNo} can={can} onHide={() => { setOpen(null); if (orders !== null) search(); loadWaiting(); }} onChanged={() => { loadWaiting(); }} />}
    </div>
  );
};
