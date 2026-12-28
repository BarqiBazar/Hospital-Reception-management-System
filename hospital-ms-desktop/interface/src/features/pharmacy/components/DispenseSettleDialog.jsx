import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

/** Record a payment against a private-hospital dispense's outstanding balance (khata settlement). */
export const DispenseSettleDialog = ({ visible, dispense, onHide, onSuccess }) => {
  const { settleDispense, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");

  useEffect(() => { if (visible && dispense) { setAmount(dispense.amountDue || 0); setMethod("cash"); setNote(""); } }, [visible, dispense]);

  const submit = async () => {
    if (!amount || amount <= 0) return;
    try {
      const res = await settleDispense(dispense._id, { amount, method, note });
      showGlobalToast({ severity: "success", summary: "Payment recorded", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to record payment", life: 4000 });
    }
  };

  if (!dispense) return null;
  return (
    <Dialog visible={visible} style={{ width: "26rem" }} header={`Settle Dues — ${dispense.patientName}`} modal draggable={false} onHide={onHide}>
      <div className="text-sm text-gray-500 mb-3">Currently due: <span className="font-semibold text-gray-700">{fmtMoney(dispense.amountDue)}</span></div>
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="settleAmount">Amount</label>
          <InputNumber id="settleAmount" value={amount} onValueChange={(e) => setAmount(e.value ?? 0)} min={0} max={dispense.amountDue}
            mode="currency" currency="PKR" locale="en-PK" />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="settleMethod">Method</label>
          <Dropdown id="settleMethod" value={method} onChange={(e) => setMethod(e.value)}
            options={[{ label: "Cash", value: "cash" }, { label: "Bank Transfer", value: "bank_transfer" }, { label: "Digital Wallet", value: "digital_wallet" }]} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="settleNote">Note</label>
          <InputText id="settleNote" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={onHide} />
          <Button type="button" label="Record Payment" icon="pi pi-check" loading={isLoading} disabled={!amount} size="small" onClick={submit} />
        </div>
      </div>
    </Dialog>
  );
};
