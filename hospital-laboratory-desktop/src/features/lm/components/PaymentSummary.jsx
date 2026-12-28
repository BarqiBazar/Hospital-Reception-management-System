import { Tag } from "primereact/tag";

export const PAYMENT_TAG = {
  paid: { label: "PAID", severity: "success" }, partial: { label: "PARTIALLY PAID", severity: "warning" }, unpaid: { label: "UNPAID", severity: "danger" },
  covered: { label: "COVERED (HEALTH CARD)", severity: "info" }, free: { label: "NO CHARGE", severity: "secondary" }, refunded: { label: "REFUNDED", severity: "secondary" }, voided: { label: "VOIDED", severity: "secondary" },
};

/** The payment status tag only. Laboratory (sample/order) status is a separate tag elsewhere and is never mixed with this. */
export const PaymentTag = ({ payment }) => {
  if (!payment) return <span className="text-xs text-gray-400">not available</span>;
  const t = PAYMENT_TAG[payment.status] || { label: payment.status, severity: "info" };
  return <Tag value={t.label} severity={t.severity} />;
};

/**
 * Whether an order is paid, read from the HMS transaction (the laboratory stores none of it). Test
 * prices and amounts collected are reception's business, shown on their own screen there — never here.
 */
export const PaymentSummary = ({ payment }) => {
  if (!payment) return <div className="text-sm text-gray-500">Payment details are not available for this order.</div>;
  return (
    <div className="border rounded p-3" data-testid="payment-summary">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold m-0">Payment</h4><PaymentTag payment={payment} />{payment.receiptNumber && <span className="text-xs text-gray-500">Receipt {payment.receiptNumber}</span>}
      </div>
    </div>
  );
};
