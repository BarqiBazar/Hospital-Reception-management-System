import { useState, useEffect, useRef, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { Message } from "primereact/message";

import { transactionApi } from "../api/transactionApi";
import { FeeRefundReceipt } from "./FeeRefundReceipt";
import { printElement } from "@/utils/printReceipt";
import { newRequestId } from "@/utils/idempotency";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const METHODS = [
  { label: "Cash", value: "cash" },
  { label: "Bank transfer", value: "bank_transfer" },
  { label: "Digital wallet", value: "digital_wallet" },
];

/**
 * REFUND a fee transaction — Accountant / MS / Super Admin only (the server enforces it again).
 *
 * The dialog loads the transaction's live refund state from the server (collected, already refunded,
 * refundable) so the operator always sees the authoritative headroom, allows a partial or full
 * amount within it, requires a reason, confirms, then records the refund and offers the printed
 * refund receipt the patient signs.
 *
 * Duplicate safety mirrors fee collection: a synchronous in-flight lock plus an idempotency key per
 * dialog session, so a double-click or a retried request can never pay out twice.
 */
export const RefundDialog = ({ transaction, onHide }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [state, setState] = useState(null); // { collected, refunded, refundable, refunds[] }
  const [loading, setLoading] = useState(false);
  const [amount, setAmount] = useState(null);
  const [method, setMethod] = useState("cash");
  const [paymentRef, setPaymentRef] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null); // the recorded refund (success view)

  const lockRef = useRef(false);
  const requestIdRef = useRef(newRequestId());
  const receiptRef = useRef(null);

  // A fresh dialog session per transaction: reload headroom, reset the form and the idempotency key.
  useEffect(() => {
    if (!transaction?._id) return;
    setState(null); setAmount(null); setMethod("cash"); setPaymentRef("");
    setReason(""); setConfirming(false); setDone(null);
    requestIdRef.current = newRequestId();
    setLoading(true);
    transactionApi
      .getRefunds(transaction._id)
      .then((r) => {
        setState(r);
        setAmount(r?.refundable > 0 ? r.refundable : null); // default: full remaining refund
      })
      .catch(() => setState({ collected: 0, refunded: 0, refundable: 0, refunds: [] }))
      .finally(() => setLoading(false));
  }, [transaction?._id]);

  const refundable = Number(state?.refundable) || 0;
  const amt = Number(amount) || 0;
  const reasonOk = reason.trim().length > 0;
  const amountOk = amt > 0 && amt <= refundable;
  const canSubmit = !saving && !loading && amountOk && reasonOk;

  const submit = async () => {
    if (!canSubmit || lockRef.current) return;
    lockRef.current = true;
    setSaving(true);
    try {
      const r = await transactionApi.createRefund(transaction._id, {
        amount: amt,
        reason: reason.trim(),
        method,
        paymentRef: method !== "cash" ? paymentRef.trim() : "",
        clientRequestId: requestIdRef.current,
      });
      requestIdRef.current = newRequestId();
      setDone(r?.refund || null);
      setState((s) => ({
        ...(s || {}),
        refunded: (Number(s?.refunded) || 0) + amt,
        refundable: Math.max(0, refundable - amt),
      }));
      showGlobalToast({ severity: "success", summary: "Refund recorded", detail: `${pkr(amt)} · ${r?.refund?.refundId || ""}`, life: 3500 });
    } catch (err) {
      const data = err?.response?.data;
      showGlobalToast({ severity: "error", summary: "Refund failed", detail: data?.message || "Could not record the refund.", life: 5000 });
      // Refresh headroom — a concurrent refund may have changed it.
      try { setState(await transactionApi.getRefunds(transaction._id)); } catch { /* keep old */ }
      setConfirming(false);
    } finally {
      setSaving(false);
      lockRef.current = false;
    }
  };

  const printReceipt = () => {
    if (receiptRef.current) printElement(receiptRef.current, "Refund Receipt");
  };

  const Line = ({ label, value, strong }) => (
    <div className="flex justify-between text-sm py-0.5" style={strong ? { fontWeight: 700 } : undefined}>
      <span className="text-gray-600" style={strong ? { color: "#111" } : undefined}>{label}</span>
      <span>{value}</span>
    </div>
  );

  return (
    <Dialog
      header={done ? "Refund recorded" : "Refund fee"}
      visible={!!transaction}
      style={{ width: "30rem", maxWidth: "95vw" }}
      modal
      onHide={() => { if (!saving) onHide(); }}
    >
      {!transaction ? null : done ? (
        // ---- Success: the receipt the patient signs, ready to print.
        <div className="flex flex-col gap-3">
          <Message severity="success" text={`${pkr(done.amount)} refunded against ${done.receiptNumber || "this visit"} (${done.refundId}).`} />
          <div className="border rounded p-3 bg-white overflow-auto" style={{ maxHeight: "45vh" }}>
            <div ref={receiptRef}>
              <FeeRefundReceipt refund={done} transaction={transaction} state={state} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button label="Close" outlined onClick={onHide} />
            <Button label="Print receipt" icon="pi pi-print" onClick={printReceipt} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* What this transaction holds — the authoritative numbers from the server. */}
          <div className="border rounded p-3 bg-gray-50">
            <Line label="Patient" value={`${transaction.patient_name || "Walk-in"}${transaction.patient_ref ? ` · ${transaction.patient_ref}` : ""}`} />
            <Line label="Receipt" value={transaction.receiptNumber || transaction.orderNumber || "—"} />
            <Line label="Service" value={transaction.category?.name || "—"} />
            <div className="my-1 border-t" />
            <Line label="Collected at desk" value={loading ? "…" : pkr(state?.collected)} />
            <Line label="Already refunded" value={loading ? "…" : pkr(state?.refunded)} />
            <Line label="Refundable" value={loading ? "…" : pkr(refundable)} strong />
          </div>

          {!loading && refundable <= 0 ? (
            <Message severity="warn" text="Nothing is refundable on this transaction — the collected amount has already been fully refunded (or nothing was collected at the desk)." />
          ) : (
            <>
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-medium mb-1">Refund amount *</label>
                  <InputNumber
                    value={amount}
                    onValueChange={(e) => setAmount(e.value)}
                    min={0} max={refundable}
                    mode="currency" currency="PKR" locale="en-PK"
                    className="w-full" inputClassName="w-full"
                    disabled={saving}
                  />
                </div>
                <div style={{ width: "10rem" }}>
                  <label className="block text-xs font-medium mb-1">Paid back by</label>
                  <Dropdown value={method} options={METHODS} onChange={(e) => setMethod(e.value)} className="w-full" disabled={saving} />
                </div>
              </div>
              {method !== "cash" && (
                <div>
                  <label className="block text-xs font-medium mb-1">Transfer / slip reference</label>
                  <InputText value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} className="w-full" placeholder="e.g. transaction id on the slip" disabled={saving} />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium mb-1">Reason *</label>
                <InputTextarea
                  value={reason} onChange={(e) => setReason(e.target.value)}
                  rows={2} autoResize className="w-full"
                  placeholder="Why is this money being returned? (kept on the record and the audit trail)"
                  disabled={saving}
                />
              </div>

              {confirming ? (
                <Message severity="warn" text={`Hand back ${pkr(amt)} to ${transaction.patient_name || "the patient"}? This is recorded permanently and printed for signature.`} />
              ) : null}

              <div className="flex justify-end gap-2">
                <Button label="Cancel" outlined severity="secondary" onClick={onHide} disabled={saving} />
                {confirming ? (
                  <Button label={`Confirm refund ${pkr(amt)}`} icon="pi pi-check" severity="danger" loading={saving} disabled={!canSubmit} onClick={submit} />
                ) : (
                  <Button label="Record refund" icon="pi pi-replay" severity="danger" outlined disabled={!canSubmit} onClick={() => setConfirming(true)} />
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default RefundDialog;
