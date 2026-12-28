import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONO = '"Consolas", "Courier New", monospace';
const rule = (style = "solid") => ({ borderTop: `1px ${style} #000`, margin: "6px 0" });

/**
 * FEE REFUND RECEIPT — the paper the patient signs when collecting money back on a fee transaction.
 *
 * Cash leaving the drawer must be legible to an auditor months later: which visit (receipt number),
 * how much was collected, what had already been refunded, what left the drawer NOW, why, and on whose
 * authority. Two signatures — the patient's and the authorising officer's — close it.
 *
 * Same conventions as the other thermal slips: narrow monospace receipt, inline styles only (it
 * prints from an offscreen window where stylesheets are not guaranteed to follow).
 */
export const FeeRefundReceipt = ({ refund, transaction, state, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!refund) return null;

  const tx = transaction || {};
  const collected = Number(state?.collected) || 0;
  const refundedBefore = Math.max(0, (Number(state?.refunded) || 0) - (Number(refund.amount) || 0));
  const remaining = Math.max(0, collected - refundedBefore - (Number(refund.amount) || 0));
  const when = refund.createdAt ? new Date(refund.createdAt) : new Date();
  const methodLabel = { cash: "Cash", bank_transfer: "Bank transfer", digital_wallet: "Digital wallet" }[refund.method] || refund.method || "Cash";

  const Row = ({ label, value, bold }) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontWeight: bold ? 800 : 400, fontSize: bold ? 12 : 11, margin: "2px 0" }}>
      <span>{label}</span><span style={{ textAlign: "right" }}>{value}</span>
    </div>
  );

  return (
    <div style={{ fontFamily: MONO, color: "#000", fontSize: 11, lineHeight: 1.35, width: "100%", maxWidth: 340, margin: "0 auto" }}>
      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 15, fontWeight: 800 }}>{settings?.clinicName || "Hospital"}</div>
        {settings?.clinicLocation ? <div style={{ fontSize: 10 }}>{settings.clinicLocation}</div> : null}
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.14em", marginTop: 3 }}>FEE REFUND</div>
      </div>
      <div style={rule()} />

      <Row label="Date" value={when.toLocaleString("en-PK", { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} />
      <Row label="Refund No." value={refund.refundId || "—"} />
      <Row label="Against receipt" value={refund.receiptNumber || tx.receiptNumber || "—"} />
      <div style={rule("dashed")} />

      <Row label="Patient" value={refund.patient_name || tx.patient_name || "—"} />
      <Row label="Patient ID" value={refund.patient_ref || tx.patient_ref || "—"} />
      <Row label="Service" value={refund.category?.name || tx.category?.name || "—"} />
      <div style={rule("dashed")} />

      <Row label="Collected on visit" value={pkr(collected)} />
      {refundedBefore > 0 ? <Row label="Previously refunded" value={pkr(refundedBefore)} /> : null}
      <Row label="REFUNDED NOW" value={pkr(refund.amount)} bold />
      <Row label={`Paid back by ${methodLabel.toLowerCase()}`} value={refund.paymentRef ? `Ref ${refund.paymentRef}` : " "} />
      {remaining > 0 ? <Row label="Still refundable" value={pkr(remaining)} /> : null}
      <div style={rule("dashed")} />

      <div style={{ fontSize: 10.5, marginTop: 2 }}>
        <span style={{ fontWeight: 700 }}>Reason: </span>{refund.reason || "—"}
      </div>
      <Row label="Authorised by" value={`${refund.refundedBy?.name || "—"}${refund.refundedBy?.role ? ` (${refund.refundedBy.role})` : ""}`} />

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 22, fontSize: 10.5 }}>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Patient</div></div>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Authorised by</div></div>
      </div>

      {settings?.receiptFooter ? <div style={{ fontSize: 10, textAlign: "center", fontWeight: 600, marginTop: 6 }}>{settings.receiptFooter}</div> : null}
      <SlipBrandFooter mono />
    </div>
  );
};

export default FeeRefundReceipt;
