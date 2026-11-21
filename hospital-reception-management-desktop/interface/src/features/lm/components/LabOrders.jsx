import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { SearchInput } from "./SearchInput";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { OrderDetailDialog } from "./OrderDetailDialog";
import { PaymentTag } from "./PaymentSummary";
import { pkr } from "../utils/priceListHelpers";
import { orderedByName, orderedByRole, accountCodeOf, orderedByTitle } from "../utils/orderedBy";
import { referredByText, referredByTitle } from "../utils/referredBy";

const STATUS_OPTIONS = [
  { label: "All orders", value: "" },
  { label: "Received", value: "received" },
  { label: "In progress", value: "in_progress" },
  { label: "Cancelled in HMS", value: "cancelled" },
];

const fmt = (iso) => {
  if (!iso) return "-";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString();
};

/**
 * Laboratory worklist: orders that HMS billed and sent to the Laboratory module. Read-only in this phase.
 * `canSync` (Super Admin) adds a button that re-examines recent HMS laboratory transactions.
 */
export const LabOrders = ({ canSync = false, can = {} }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [openTx, setOpenTx] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const q = search.trim();
      // "P-000123" is a patient id; anything else is treated as an HMS order (receipt) number.
      const filters = { status: status || undefined, limit: 100 };
      if (q) { if (/^P-/i.test(q)) filters.patientRef = q.toUpperCase(); else filters.orderNumber = q; }
      setOrders(await lmApi.listOrders(filters));
    } catch (e) {
      setOrders([]);
      setError(errorText(e, "Could not load laboratory orders."));
    } finally {
      setLoading(false);
    }
  }, [search, status]);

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
    <div className="flex flex-wrap gap-1">{(o.tests || []).map((t) => <Tag key={`${o._id}-${t.lineNo}`} value={t.attributes && t.attributes.length ? `${t.name} · ${t.attributes.length} attribute${t.attributes.length === 1 ? "" : "s"}` : t.name} severity="info" title={t.attributes && t.attributes.length ? t.attributes.map((a) => a.name).join(", ") : undefined} />)}</div>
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
  const statusBody = (o) => (
    <div className="flex flex-col gap-1">
      <Tag value={{ received: "Received", in_progress: "In progress", cancelled: "Cancelled in HMS" }[o.status] || o.status} severity={o.status === "cancelled" ? "danger" : o.status === "in_progress" ? "warning" : "success"} />
      {o.reviewRequired && <Tag value="Needs review" severity="warning" title={o.reviewRequired.reason} />}
    </div>
  );

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-end gap-3 justify-between">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-flask" style={{ color: "#2563eb" }} />Laboratory Orders</h2>
          <p className="text-sm text-gray-500">Orders billed in HMS and received by the laboratory. Patients are registered in HMS only.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Order number or patient id (P-…)" width="19rem" />
          <Dropdown value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.value)} placeholder="All orders" aria-label="Filter by status" className="w-48" />
          <Button icon="pi pi-refresh" label="Refresh" outlined onClick={load} loading={loading} />
          {canSync && <Button icon="pi pi-sync" label="Sync from HMS" severity="secondary" onClick={sync} loading={loading} tooltip="Re-check the last 7 days of laboratory fees" />}
        </div>
      </div>

      {error && <div className="p-3 rounded bg-red-50 text-red-700 text-sm">{error}</div>}

      <DataTable value={orders} size="small" stripedRows loading={loading} emptyMessage="No laboratory orders yet." dataKey="_id" paginator rows={20} selectionMode="single" onRowClick={(e) => setOpenTx(e.data.hmsTransactionId)}>
        <Column header="Order No." body={(o) => <span className="font-mono">{o.hmsOrderNumber || "-"}</span>} style={{ width: "9rem" }} />
        <Column header="Token" body={(o) => o.hmsTokenNumber ?? "-"} style={{ width: "5rem" }} />
        <Column header="Patient" body={patientBody} />
        <Column header="Assigned tests" body={testsBody} />
        <Column header="Ordered by" body={orderedByBody} style={{ width: "12rem" }} />
        <Column header="Referred by" body={(o) => <span title={referredByTitle(o.referredBy)}>{referredByText(o.referredBy)}</span>} style={{ width: "13rem" }} />
        <Column header="Ordered" body={(o) => fmt(o.orderedAt)} style={{ width: "13rem" }} />
        <Column header="Payment" style={{ width: "13rem" }} body={(o) => (
          <div className="flex flex-col gap-1"><PaymentTag payment={o.payment} />
            {o.payment && <div className="text-xs text-gray-500">{pkr(o.payment.netPayable)} · paid {pkr(o.payment.amountPaid)}{o.payment.outstanding > 0 ? <span className="text-red-700"> · due {pkr(o.payment.outstanding)}</span> : null}</div>}</div>)} />
        <Column header="Laboratory status" body={statusBody} style={{ width: "11rem" }} />
      </DataTable>
      <p className="text-xs text-gray-500">Click an order to see its tests and register samples.</p>
      <OrderDetailDialog txId={openTx} onHide={() => setOpenTx(null)} can={can} onChanged={load} />
    </div>
  );
};
