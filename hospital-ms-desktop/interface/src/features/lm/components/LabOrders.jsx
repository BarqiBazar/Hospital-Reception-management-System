import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "primereact/button";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { OrderDetailDialog } from "./OrderDetailDialog";
import { classifyQuery, knownTotal } from "../utils/lmSearch";
import { PaymentTag } from "./PaymentSummary";
import { pkr } from "../utils/priceListHelpers";
import { orderedByName, orderedByRole, accountCodeOf, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";
import { orderStatusInfo } from "../utils/templateHelpers";
import { fmtDateTime } from "../utils/labFormat";
import { IconAction, LabTableHeader, RefreshButton, TABLE_PROPS, withSerial } from "./LabPage";

const STATUS_OPTIONS = [
  { label: "All orders", value: "all" },
  { label: "Awaiting sample", value: "received" },
  { label: "Sample registered", value: "in_progress" },
  { label: "Cancelled in HMS", value: "cancelled" },
];

/**
 * Laboratory worklist: orders that HMS billed and sent to the Laboratory module. Read-only in this phase.
 * `canSync` (Super Admin) adds a button that re-examines recent HMS laboratory transactions.
 */
export const LabOrders = ({ canSync = false, can = {} }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [params] = useSearchParams();                    // a dashboard link opens this page already filtered (?status=received) or on one order (?q=T-5-2026)
  const [search, setSearch] = useState(params.get("q") || "");
  const [status, setStatus] = useState(STATUS_OPTIONS.some((o) => o.value !== "all" && o.value === params.get("status")) ? params.get("status") : "all");
  const [error, setError] = useState("");
  const [total, setTotal] = useState(undefined);        // all orders (only known for the unfiltered list)
  const [first, setFirst] = useState(0);                 // paging as in Patients: the server returns only the rows of the page on screen
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [openTx, setOpenTx] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const q = search.trim();
      // "P-000123" is a patient id; anything else is treated as an HMS order (receipt) number.
      const filters = { status: ["received", "in_progress", "cancelled"].includes(status) ? status : undefined, limit: rowsPerPage, skip: first };
      const found = classifyQuery(q);                // an order number, or else a patient ID
      if (found) { if (found.kind === "patient") filters.patientRef = found.value; else filters.orderNumber = found.value; }
      const rows = await lmApi.listOrders(filters);
      setOrders(rows); setTotal(rows.total);
    } catch (e) {
      setOrders([]);
      setError(errorText(e, "Could not load laboratory orders."));
    } finally {
      setLoading(false);
    }
  }, [search, status, first, rowsPerPage]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(["lm-reports", "transactions"], load);      // a new bill from reception, or any sample / result / report change, shows by itself

  const sync = async () => {
    setLoading(true);
    try {
      const r = await lmApi.reconcile(7);
      showGlobalToast({ severity: "success", summary: "Synchronised with HMS", detail: `${r.created} new, ${r.cancelled} cancelled, ${r.duplicate} already up to date.`, life: 4000 });
      await load();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Sync failed", detail: errorText(e), life: 4000 });
      setLoading(false);
    }
  };

  const testsBody = (o) => (
    <div className="flex flex-wrap gap-1">{(o.tests || []).map((t) => {
      const attrs = (t.attributes || []).filter((a) => !/^comments?$/i.test(String(a.name || a.code || "").trim()));   // the Comments field is not an attribute
      return <Tag key={`${o._id}-${t.lineNo}`} value={attrs.length ? `${t.name} · ${attrs.length} attribute${attrs.length === 1 ? "" : "s"}` : t.name} severity="info" title={attrs.length ? attrs.map((a) => a.name).join(", ") : undefined} />;
    })}</div>
  );
  // The HMS account (receptionist) that created the order: name, short account id; full id / username / role on hover.
  const orderedByBody = (o) => (
    <div title={orderedByTitle(o.orderedBy)}>
      <div className="font-medium">{orderedByName(o.orderedBy)}</div>
      {o.orderedBy?.accountId && <div className="text-xs text-gray-500"><span className="font-mono">ID {accountCodeOf(o.orderedBy)}</span>{orderedByRole(o.orderedBy) ? ` · ${orderedByRole(o.orderedBy)}` : ""}</div>}
    </div>
  );
  const patientBody = (o) => (
    <div>
      <div className="font-medium">{o.patient?.name || "Walk-in"}</div>
      <div className="text-xs text-gray-500">{o.patient?.patientRef || (o.walkIn ? "Walk-in (no patient id)" : "")}{o.patient?.age != null && o.patient?.age !== "" ? ` · ${o.patient.age}y` : ""}{o.patient?.gender ? ` · ${o.patient.gender}` : ""}</div>
    </div>
  );
  const statusBody = (o) => {
    const st = orderStatusInfo(o);
    return (
    <div className="flex flex-col gap-1">
      <Tag value={st.label} severity={st.severity} />
      {o.reviewRequired && <Tag value="Needs review" severity="warning" title={o.reviewRequired.reason} />}
    </div>
    );
  };

  const rows = useMemo(() => orders.map((o, i) => ({ ...o, _sn: first + i + 1 })), [orders, first]);
  const header = (
    <LabTableHeader title="Laboratory Orders" subtitle="Orders billed in HMS and received by the laboratory. Click an order to see its tests and register samples." count={total ?? (first + orders.length)} countLabel="Orders"
      actions={<>
        {canSync && <Button icon="pi pi-sync" label="Sync from HMS" size="small" severity="secondary" outlined onClick={sync} loading={loading} tooltip="Re-check the last 7 days of laboratory fees" />}
        <RefreshButton onClick={load} loading={loading} />
        <DebouncedSearch onSearch={(v) => { setFirst(0); setSearch(v); }} initialValue={search} placeholder="Search by order number or patient ID" minWidth="19rem" />
      </>}
      filters={<Dropdown value={status} options={STATUS_OPTIONS} onChange={(e) => { setFirst(0); setStatus(e.value ?? ""); }} placeholder="All orders" aria-label="Filter by status" style={{ minWidth: "12rem" }} />} />
  );

  return (
    <div className="card">
      {error && <div className="p-3 m-3 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
      <DataTable value={rows} header={header} loading={loading} emptyMessage="No laboratory orders found." dataKey="_id" selectionMode="single" onRowClick={(e) => setOpenTx(e.data.hmsTransactionId)} {...TABLE_PROPS}
        lazy first={first} rows={rowsPerPage} totalRecords={knownTotal(total, first, orders.length, rowsPerPage)} onPage={(e) => { setFirst(e.first); setRowsPerPage(e.rows); }}>
        <Column field="_sn" header="S. No" />
        <Column header="Order No." body={(o) => <span className="font-mono whitespace-nowrap">{o.hmsOrderNumber || "-"}</span>} />
        <Column header="Token" body={(o) => o.hmsTokenNumber ?? "-"} />
        <Column header="Patient" body={patientBody} style={{ minWidth: "11rem" }} />
        <Column header="Assigned tests" body={testsBody} style={{ minWidth: "12rem" }} />
        <Column header="Ordered by" body={orderedByBody} />
        <Column header="Referred by" body={(o) => <span className="whitespace-nowrap" title={referredByTitle(o.referredBy)}>{referredByText(o.referredBy)}</span>} />
        <Column header="Ordered" body={(o) => <span className="whitespace-nowrap">{fmtDateTime(o.orderedAt)}</span>} />
        <Column header="Payment" body={(o) => (
          <div className="flex flex-col gap-1"><PaymentTag payment={o.payment} />
            {o.payment && <div className="text-xs text-gray-500">{pkr(o.payment.netPayable)} · paid {pkr(o.payment.amountPaid)}{o.payment.outstanding > 0 ? <span className="text-red-700"> · due {pkr(o.payment.outstanding)}</span> : null}</div>}</div>)} />
        <Column header="Laboratory status" body={statusBody} />
        <Column header="Actions" body={(o) => <IconAction icon="pi-eye" tip="Open order" onClick={() => setOpenTx(o.hmsTransactionId)} />} />
      </DataTable>
      <OrderDetailDialog txId={openTx} onHide={() => setOpenTx(null)} can={can} onChanged={load} />
    </div>
  );
};
