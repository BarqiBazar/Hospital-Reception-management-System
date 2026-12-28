import { useContext, useState } from "react";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;
const KIND_OPTIONS = [
  { label: "Invoice (we owe more)", value: "invoice" },
  { label: "Payment (we owe less)", value: "payment" },
  { label: "Adjustment (correction)", value: "adjustment" },
];
const KIND_META = {
  invoice: { label: "Invoice", severity: "danger" },
  payment: { label: "Payment", severity: "success" },
  adjustment: { label: "Adjustment", severity: "warning" },
};

/**
 * Super-Admin-only: the distributor's financial ledger (invoices raise what the hospital owes,
 * payments lower it). Never reachable by the pharmacist — see redactCost.js's handling of `ledger`
 * and `outstandingBalance`, and access.js's note that `pharmacy.purchase.*` has no staff grant.
 */
export const DistributorLedgerDialog = ({ visible, distributor, onHide, onSuccess }) => {
  const { addLedgerEntry, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [form, setForm] = useState({ kind: "invoice", amount: 0, note: "" });

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.amount) return;
    try {
      const res = await addLedgerEntry(distributor._id, form);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      setForm({ kind: "invoice", amount: 0, note: "" });
      onSuccess?.(res?.distributor);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to record entry", life: 4000 });
    }
  };

  // A real ledger carries a running balance, not just a bare list of entries — compute it in the order
  // the entries actually happened, then show newest-first like the rest of this entry's history.
  const ledger = (() => {
    const chronological = [...(distributor?.ledger || [])].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
    let running = 0;
    const withBalance = chronological.map((e) => { running += Number(e.delta) || 0; return { ...e, balanceAfter: running }; });
    return withBalance.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
  })();

  return (
    <Dialog visible={visible} style={{ width: "34rem" }} header={`Supplier Ledger — ${distributor?.title || ""}`}
      modal draggable={false} onHide={onHide}>
      <div className="flex items-center justify-between mb-4 p-3 rounded-lg" style={{ background: "#fff7ed" }}>
        <span className="text-sm text-gray-600">Outstanding balance (we owe)</span>
        <span className="text-xl font-bold" style={{ color: "#ea580c" }}>{fmtMoney(distributor?.outstandingBalance)}</span>
      </div>

      <form onSubmit={submit} className="flex flex-wrap items-end gap-3 mb-4 p-3 bg-gray-50 border border-gray-100 rounded-lg">
        <div className="w-44">
          <label className="block text-xs text-gray-500 mb-1">Type</label>
          <Dropdown value={form.kind} options={KIND_OPTIONS} onChange={(e) => set({ kind: e.value })} className="w-full" />
        </div>
        <div className="w-36">
          <label className="block text-xs text-gray-500 mb-1">Amount</label>
          <InputNumber value={form.amount} onValueChange={(e) => set({ amount: e.value ?? 0 })}
            mode="currency" currency="PKR" locale="en-PK" inputStyle={{ width: "100%", minWidth: 0 }} />
        </div>
        <div className="flex-1 min-w-[10rem]">
          <label className="block text-xs text-gray-500 mb-1">Note</label>
          <InputText value={form.note} onChange={(e) => set({ note: e.target.value })} className="w-full" />
        </div>
        <Button type="submit" label="Add" icon="pi pi-plus" loading={isLoading} disabled={!form.amount} />
      </form>

      <div className="text-sm font-semibold text-gray-600 mb-2">History</div>
      <DataTable value={ledger} size="small" stripedRows scrollable scrollHeight="16rem"
        emptyMessage="No ledger entries yet." className="border border-gray-100 rounded-lg overflow-hidden">
        <Column header="Type" body={(e) => <Tag severity={KIND_META[e.kind]?.severity} value={KIND_META[e.kind]?.label || e.kind} />} style={{ width: "7rem" }} />
        <Column header="Date" field="date" style={{ width: "7rem" }} />
        <Column header="Note" body={(e) => e.note || <span className="text-gray-300">—</span>} />
        <Column header="Amount" body={(e) => (
          <span className="tabular-nums font-semibold" style={{ color: e.delta > 0 ? "#dc2626" : "#16a34a" }}>
            {e.delta > 0 ? "+" : ""}{fmtMoney(e.delta)}
          </span>
        )} style={{ width: "7rem" }} />
        <Column header="Balance" body={(e) => <span className="tabular-nums">{fmtMoney(e.balanceAfter)}</span>} style={{ width: "7rem" }} />
      </DataTable>
    </Dialog>
  );
};
