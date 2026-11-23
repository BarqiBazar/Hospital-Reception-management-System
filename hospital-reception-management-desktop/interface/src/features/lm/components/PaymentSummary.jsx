import { useState } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { pkr } from "../utils/priceListHelpers";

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
 * What the patient was charged and paid for an order, read from the HMS transaction (the laboratory stores none of it).
 * Prices are the snapshot taken when the visit was billed. Payment is per order: HMS records one settlement per visit.
 */
export const PaymentSummary = ({ payment }) => {
  const [open, setOpen] = useState(false);          // the per-test / per-attribute breakdown is long: one summary line first, the detail on request
  if (!payment) return <div className="text-sm text-gray-500">Payment details are not available for this order.</div>;
  const rows = [["Total test charges", payment.totalCharges], ["Discount", payment.discount], ["Net payable", payment.netPayable], ...(payment.coveredByProgramme > 0 ? [["Covered by Health Card programme", payment.coveredByProgramme]] : []), ["Amount paid", payment.amountPaid], ["Remaining balance", payment.outstanding]];
  return (
    <div className="border rounded p-3 space-y-2" data-testid="payment-summary">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold m-0">Payment</h4><PaymentTag payment={payment} />{payment.receiptNumber && <span className="text-xs text-gray-500">Receipt {payment.receiptNumber}</span>}
        <span className="text-sm text-gray-700 ml-2">Net payable {pkr(payment.netPayable)} · paid {pkr(payment.amountPaid)}{payment.outstanding > 0 ? <span className="font-semibold text-red-700"> · balance {pkr(payment.outstanding)}</span> : null}</span>
        <Button label={open ? "Hide details" : "Show details"} icon={open ? "pi pi-chevron-up" : "pi pi-chevron-down"} size="small" text className="ml-auto" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="payment-toggle" />
      </div>
      {open && <>
      <div className="grid md:grid-cols-2 gap-4">
        <table className="lab-table"><thead><tr><th>Test</th><th className="lab-num">Price (PKR)</th></tr></thead>
          <tbody>{payment.tests.flatMap((t, i) => [
            <tr key={i}><td className="font-medium">{t.name}</td><td className="lab-num">{pkr(t.price).replace("PKR ", "")}</td></tr>,
            ...(t.attributes || []).map((a, j) => <tr key={`${i}-${j}`} className="text-sm text-gray-600"><td className="pl-6">↳ {a.name}</td><td className="lab-num">{pkr(a.price).replace("PKR ", "")}</td></tr>),
            // The snapshot of how the line was priced when it was billed: later price or percentage changes never alter it.
            ...(t.pricing ? [<tr key={`${i}-p`} className="text-xs text-gray-600" data-testid="pricing-note"><td className="pl-6" colSpan={2}>Selected {pkr(t.pricing.selectedTotal)} · full test {pkr(t.pricing.fullPrice)} · minimum {t.pricing.minPercent}% = {pkr(t.pricing.minPrice)}{t.pricing.minimumApplied ? " — minimum price applied" : ""}</td></tr>] : []),
          ])}</tbody></table>
        <table className="lab-table lab-table-quiet"><tbody>{rows.map(([k, v]) => <tr key={k} className={k === "Remaining balance" && v > 0 ? "font-semibold text-red-700" : ""}><td>{k}</td><td className="lab-num">{pkr(v)}</td></tr>)}</tbody></table>
      </div>
      <p className="text-xs text-gray-500 m-0">Prices are those charged when the visit was billed. Payment status applies to the whole order.</p>
      </>}
    </div>
  );
};
