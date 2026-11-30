import { useState, useEffect, useRef, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { SelectButton } from "primereact/selectbutton";
import { feeCollectionApi } from "../api/feeCollectionApi";
import { ReceiptModal } from "./ReceiptModal";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { TENDER_METHODS } from "@/features/settings/utils/patientBilling";
import { paymentSummary, PAYMENT_LABELS } from "@/utils/paymentSummary";
import { outstandingOf } from "@/utils/balance";
import { newRequestId } from "@/utils/idempotency";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const Line = ({ label, value, strong, ink }) => (
  <div className="flex items-center justify-between text-sm py-0.5">
    <span className="text-gray-600">{label}</span>
    <span className={strong ? "text-lg font-extrabold" : "font-semibold"} style={{ color: ink }}>{value}</span>
  </div>
);

/**
 * Collect the outstanding balance of a laboratory visit, then print the updated slip.
 *
 * Opened for a given visit (`transaction`), or with none: the desk types the receipt number printed on the patient's slip,
 * which finds a visit billed by any account. `onClose(collected)` tells the caller whether to reload.
 */
export const CollectBalanceDialog = ({ visible, transaction = null, onClose }) => {
  const { showGlobalToast } = useContext(GlobalToastContext) || {};
  const [receipt, setReceipt] = useState("");
  const [found, setFound] = useState(null);       // search results (null = not searched)
  const [txn, setTxn] = useState(null);
  const [amount, setAmount] = useState(null);
  const [method, setMethod] = useState("cash");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(null);          // the updated visit, once money was recorded (opens the slip)
  const collectedRef = useRef(false);
  const requestIdRef = useRef(newRequestId());     // one key per payment: a retry of the same one is recorded once
  const lockRef = useRef(false);

  const choose = (t) => {
    setTxn(t);
    setAmount(t ? outstandingOf(t) || null : null);
    setMethod("cash"); setRef("");
    requestIdRef.current = newRequestId();
  };

  useEffect(() => {
    if (!visible) return;
    setReceipt(""); setFound(null); setPaid(null); collectedRef.current = false;
    choose(transaction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, transaction?._id]);

  const fail = (e, fallback) => showGlobalToast?.({ severity: "error", summary: "Error", detail: e?.response?.data?.message || fallback, life: 4500 });

  const search = async () => {
    if (!receipt.trim()) return;
    setBusy(true);
    try {
      const r = await feeCollectionApi.findByReceipt(receipt.trim());
      const list = r?.transactions || [];
      setFound(list);
      const due = list.filter((t) => outstandingOf(t) > 0);
      choose(due.length === 1 && list.length === 1 ? due[0] : null);
    } catch (e) { fail(e, "Could not search for that receipt."); }
    finally { setBusy(false); }
  };

  const due = outstandingOf(txn);
  const valid = Number(amount) > 0 && Number(amount) <= due;

  const submit = async () => {
    if (!txn || !valid || lockRef.current) return;
    lockRef.current = true; setBusy(true);
    try {
      const r = await feeCollectionApi.collect(txn._id, { amount: Number(amount), method, paymentRef: ref.trim(), clientRequestId: requestIdRef.current });
      collectedRef.current = true;
      const updated = r.transaction;
      showGlobalToast?.({ severity: "success", summary: "Payment recorded", detail: `${pkr(amount)} received · remaining ${pkr(outstandingOf(updated))}`, life: 3500 });
      setPaid(updated);
    } catch (e) {
      fail(e, "Could not record the payment.");
      // The balance may have changed at another desk: show what is stored now.
      try {
        const again = await feeCollectionApi.findByReceipt(txn.receiptNumber);
        const fresh = (again?.transactions || []).find((t) => t._id === txn._id);
        if (fresh && outstandingOf(fresh) !== due) choose(fresh);
      } catch { /* keep what is on screen */ }
    } finally { lockRef.current = false; setBusy(false); }
  };

  const close = () => onClose?.(collectedRef.current);
  const summary = txn ? paymentSummary(txn) : null;

  if (visible && paid) {
    return <ReceiptModal visible transaction={paid} title="Payment recorded — print the updated slip" onClose={close} onDone={close} />;
  }

  return (
    <Dialog visible={visible} onHide={close} modal draggable={false} style={{ width: "34rem", maxWidth: "96vw" }}
      header={<span className="flex items-center gap-2"><i className="pi pi-wallet" style={{ color: "#2563eb" }} /> Collect laboratory balance</span>}>
      {!transaction && (
        <div className="flex gap-2 mb-3">
          <InputText autoFocus value={receipt} onChange={(e) => setReceipt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); search(); } }}
            placeholder="Receipt number on the patient's slip (T-…)" className="flex-1" aria-label="Receipt number" />
          <Button label="Find" icon="pi pi-search" onClick={search} loading={busy && !txn} />
        </div>
      )}

      {!transaction && found && !found.length && <p className="text-sm text-gray-500">No laboratory visit you can collect for has that receipt number.</p>}
      {!transaction && found && !!found.length && !txn && (
        <div className="space-y-2">
          {found.map((t) => (
            <button key={t._id} type="button" disabled={!outstandingOf(t)} onClick={() => choose(t)}
              className="w-full text-left rounded-lg border p-3 flex items-center justify-between hover:bg-blue-50 disabled:opacity-60" style={{ borderColor: "#e2e8f0" }}>
              <span><b>{t.patient_name}</b> <span className="text-gray-400">· {t.receiptNumber}</span></span>
              <span className="text-sm">{outstandingOf(t) > 0 ? `Due ${pkr(outstandingOf(t))}` : PAYMENT_LABELS[paymentSummary(t).status]}</span>
            </button>
          ))}
        </div>
      )}

      {txn && summary && (
        <div>
          <div className="rounded-lg border p-3 mb-3" style={{ borderColor: "#e2e8f0" }}>
            <div className="font-semibold">{txn.patient_name} <span className="text-gray-400 font-normal">· {txn.receiptNumber}</span></div>
            <div className="text-xs text-gray-500 mb-2">{summary.tests.map((t) => t.name).join(", ") || "Laboratory"}</div>
            <Line label="Bill" value={pkr(summary.netPayable)} />
            {summary.coveredByProgramme > 0 && <Line label="Card programme pays" value={pkr(summary.coveredByProgramme)} ink="#0369a1" />}
            <Line label="Received so far" value={pkr(summary.amountPaid)} />
            <Line label="Remaining" value={pkr(due)} strong ink={due > 0 ? "#b45309" : "#15803d"} />
          </div>

          {due > 0 ? (
            <>
              <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="collect-amount">Amount received now</label>
              <InputNumber inputId="collect-amount" value={amount} onChange={(e) => setAmount(e.value)} min={0} max={due}
                maxFractionDigits={2} prefix="PKR " className="w-full" inputClassName="w-full" />
              <div className="mt-2">
                <SelectButton value={method} options={TENDER_METHODS} optionLabel="label" optionValue="value" onChange={(e) => e.value && setMethod(e.value)}
                  pt={{ root: { className: "grid grid-cols-4 gap-1" }, button: { className: "justify-center text-center py-1.5 text-xs leading-tight" } }} />
              </div>
              {method !== "cash" && <InputText value={ref} onChange={(e) => setRef(e.target.value)} maxLength={40} className="w-full mt-2" placeholder="Card slip / transfer reference" />}
              <div className="flex justify-end gap-2 mt-4">
                <Button label="Cancel" text onClick={close} />
                <Button label={valid ? `Receive ${pkr(amount)}` : "Receive payment"} icon="pi pi-check" onClick={submit} disabled={!valid} loading={busy} />
              </div>
            </>
          ) : (
            <p className="text-sm text-gray-500">Nothing is outstanding on this visit.</p>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default CollectBalanceDialog;
