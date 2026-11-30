import { useContext, useEffect, useMemo, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { SearchInput } from "./SearchInput";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { ResultEntryDialog } from "./ResultEntryDialog";
import { LINE_STATUS } from "../utils/templateHelpers";
import { RESULT_STATUS, currentMonthUtc, fmtTime, lineAction, validateTokenInputs } from "../utils/resultHelpers";
import { LabTableHeader, LabTabs, RefreshButton, TABLE_PROPS, withSerial } from "./LabPage";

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

  // One row per test (an order with two tests is two rows), so the list reads like every other laboratory list.
  const source = orders === null ? (waiting || []) : orders;
  const tableRows = useMemo(() => withSerial(source.flatMap((o) => o.lines.map((l) => ({ o, l, key: `${o.transactionId}:${l.lineNo}` })))), [source]);
  const runSearch = () => { setLast(null); search(null); };
  const header = (
    <LabTableHeader title="Laboratory Results" subtitle="Pick a test from the list, or search for an order. Press Enter result: the correct form opens automatically."
      count={tableRows.length} countLabel={orders === null ? "Ready for result entry" : "Tests found"}
      actions={<RefreshButton onClick={() => { loadWaiting(); if (orders !== null) search(); }} loading={busy} />}
      filters={<>
        <LabTabs label="Search by" tabs={MODES} value={mode} onChange={(v) => { setMode(v); setOrders(null); setLast(null); setTokenErrors({}); }} />
        {mode === "order" && <><SearchInput value={orderNumber} onChange={setOrderNumber} onKeyDown={submitOnEnter} placeholder="HMS order (receipt) number" width="19rem" className="font-mono" autoFocus /><Button label="Search" icon="pi pi-search" size="small" onClick={runSearch} loading={busy} disabled={!orderNumber.trim()} /></>}
        {mode === "patient" && <><SearchInput value={patientRef} onChange={setPatientRef} onKeyDown={submitOnEnter} placeholder="Patient ID, e.g. THQ-KH-AAA-0001" width="21rem" className="font-mono" autoFocus /><Button label="Search" icon="pi pi-search" size="small" onClick={runSearch} loading={busy} disabled={!patientRef.trim()} /></>}
        {mode === "token" && <>
          <div><InputText value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={submitOnEnter} placeholder="Token number" className="w-36 font-mono" aria-label="Token number" />{tokenErrors.token && <div className="text-xs text-red-700">{tokenErrors.token}</div>}</div>
          <div><Dropdown value={desk} options={desks.map((d) => ({ label: `${d.name}${d.name !== d.deskId ? ` (${d.deskId})` : ""}`, value: d.deskId }))} onChange={(e) => setDesk(e.value)} placeholder="Choose the desk" style={{ minWidth: "14rem" }} aria-label="Desk" />{tokenErrors.desk && <div className="text-xs text-red-700">{tokenErrors.desk}</div>}</div>
          <div><InputText value={month} onChange={(e) => setMonth(e.target.value)} onKeyDown={submitOnEnter} className="w-32 font-mono" placeholder="2026-11" aria-label="Month (year-month)" />{tokenErrors.month && <div className="text-xs text-red-700">{tokenErrors.month}</div>}</div>
          <Button label="Search" icon="pi pi-search" size="small" onClick={runSearch} loading={busy} />
          <span className="text-xs text-gray-500">A token restarts every month at each desk, so enter the token, the desk and the month (year-month, UTC).</span>
        </>}
      </>} />
  );

  return (
    <>
      <div className="card">
        <DataTable value={tableRows} header={header} dataKey="key" emptyMessage={orders === null ? "Nothing is waiting for a result. Register a sample from Lab Orders or Samples and it appears here." : "No order found."} {...TABLE_PROPS}>
          <Column field="_sn" header="S. No" />
          <Column header="Order No." body={({ o }) => <span className="font-mono">{o.orderNumber}</span>} />
          <Column header="Token" body={({ o }) => o.token ?? "-"} />
          <Column header="Patient" style={{ minWidth: "11rem" }} body={({ o }) => (
            <div>
              <div className="font-medium">{o.patient?.name || "Walk-in"}</div>
              <div className="text-xs text-gray-500">{o.patient?.patientRef || ""}</div>
              {o.status === "cancelled" && <Tag value="Cancelled in HMS" severity="danger" />}
              {o.reviewRequired && <Tag value="Needs review" severity="warning" title={o.reviewRequired.reason} />}
            </div>)} />
          <Column header="Test" body={({ l }) => l.name} />
          <Column header="Sample" body={({ l }) => { const ls = LINE_STATUS[l.lineStatus] || { label: l.lineStatus, severity: "info" }; return <Tag value={ls.label} severity={ls.severity} />; }} />
          <Column header="Result" body={({ l }) => { const rs = RESULT_STATUS[l.resultStatus]; return <div className="flex items-center gap-2"><Tag value={rs.label} severity={rs.severity} />{l.currentVersion > 0 ? <span className="text-xs text-gray-500">v{l.currentVersion}</span> : null}</div>; }} />
          <Column header="Desk" body={({ o }) => o.deskName || o.deskId} />
          <Column header="Ordered" body={({ o }) => <span className="whitespace-nowrap">{fmtTime(o.orderedAt)}</span>} />
          <Column header="Actions" body={({ o, l }) => {
            const act = lineAction(l, can);
            return <Button label={act.label} size="small" icon="pi pi-pencil" disabled={!act.enabled || (o.status === "cancelled" && l.resultStatus === "none")} tooltip={act.why} tooltipOptions={{ showOnDisabled: true }} onClick={() => setOpen({ txId: o.transactionId, lineNo: l.lineNo })} data-testid={`enter-result-${o.orderNumber}-${l.lineNo}`} />;
          }} />
        </DataTable>
      </div>

      {open && <ResultEntryDialog txId={open.txId} lineNo={open.lineNo} can={can} onHide={() => { setOpen(null); if (orders !== null) search(); loadWaiting(); }} onChanged={() => { loadWaiting(); }} />}
    </>
  );
};
