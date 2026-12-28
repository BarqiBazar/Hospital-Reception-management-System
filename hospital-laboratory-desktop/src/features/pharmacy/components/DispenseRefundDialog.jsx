import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

/** Return some or all of a dispense's items to stock — government: stock only; private: stock + money,
 * at the price the patient actually paid, never today's price (see refundDispense's own comment). */
export const DispenseRefundDialog = ({ visible, dispense, onHide, onSuccess }) => {
  const { refundDispense, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  // Keyed by the item's position in dispense.items, not stock_id — a dispense can carry more than one
  // line for the SAME batch (e.g. "1 pack" + "5 loose tablets" sold in one visit), and stock_id alone
  // can't tell those two lines apart.
  const [qtyByIndex, setQtyByIndex] = useState({});
  const [reason, setReason] = useState("");

  useEffect(() => { if (visible) { setQtyByIndex({}); setReason(""); } }, [visible, dispense]);

  const remainingOf = (item) => {
    const remainingUnits = item.qtyUnits - (item.refundedQtyUnits || 0);
    return item.unit === "piece" ? remainingUnits : remainingUnits / (item.packing || 1);
  };

  const submit = async () => {
    const items = Object.entries(qtyByIndex)
      .map(([itemIndex, qty]) => ({ itemIndex: Number(itemIndex), qty: Number(qty) || 0 }))
      .filter((i) => i.qty > 0)
      .map((i) => ({ ...i, unit: dispense.items[i.itemIndex]?.unit }));
    if (items.length === 0) {
      showGlobalToast({ severity: "warn", summary: "Nothing selected", detail: "Enter a quantity for at least one medicine.", life: 3000 });
      return;
    }
    try {
      const res = await refundDispense(dispense._id, { items, reason });
      showGlobalToast({ severity: "success", summary: "Refunded", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to process refund", life: 4000 });
    }
  };

  if (!dispense) return null;
  return (
    <Dialog visible={visible} style={{ width: "32rem" }} header={`Refund / Return to Stock — ${dispense.patientName}`}
      modal draggable={false} onHide={onHide}>
      <div className="text-sm text-gray-500 mb-3">
        Select how much of each medicine is being returned. Stock goes back into its original batch
        {dispense.hospitalType === "private" ? ", and the amount charged for it is refunded." : "."}
      </div>
      <table className="w-full text-sm mb-3">
        <thead>
          <tr className="text-left text-xs text-gray-400">
            <th className="pb-1">Medicine</th>
            <th className="pb-1">Dispensed</th>
            <th className="pb-1">Remaining</th>
            <th className="pb-1">Refund Qty</th>
          </tr>
        </thead>
        <tbody>
          {dispense.items.map((it, idx) => {
            const remaining = remainingOf(it);
            return (
              <tr key={idx} className="border-t border-gray-100">
                <td className="py-2">{it.productName}<div className="text-xs text-gray-400">Batch {it.batchNumber}</div></td>
                <td className="py-2">{it.qty} {it.unit === "piece" ? "piece(s)" : "pack(s)"}</td>
                <td className="py-2">{remaining}</td>
                <td className="py-2">
                  <InputNumber value={qtyByIndex[idx] ?? 0} min={0} max={remaining} disabled={remaining <= 0}
                    onValueChange={(e) => setQtyByIndex((m) => ({ ...m, [idx]: e.value ?? 0 }))}
                    inputStyle={{ width: "100%", minWidth: 0 }} className="w-24" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex flex-col gap-2 mb-4">
        <label htmlFor="refundReason">Reason</label>
        <InputText id="refundReason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. patient didn't need it" />
      </div>
      <div className="flex gap-2 justify-end">
        <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={onHide} />
        <Button type="button" label="Process Refund" icon="pi pi-undo" severity="danger" loading={isLoading} size="small" onClick={submit} />
      </div>
    </Dialog>
  );
};
