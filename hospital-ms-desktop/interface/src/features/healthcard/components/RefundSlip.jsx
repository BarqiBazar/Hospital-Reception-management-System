import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONO = '"Consolas", "Courier New", monospace';
const rule = (style = "solid") => ({ borderTop: `1px ${style} #000`, margin: "6px 0" });
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/**
 * HEALTH CARD REFUND SLIP — the paper the patient signs when they collect money back.
 *
 * This is cash leaving the drawer for a visit that was already paid for once, so the slip has to make
 * the whole story legible to anyone auditing it months later: which visit, which card, why the patient
 * paid in the first place (the card was not active), what the scheme eventually paid, and what was
 * handed over. Two signatures — the patient's and the accountant's — close it.
 *
 * Narrow monospace receipt with inline styles: it prints from an offscreen window, where stylesheets
 * are not guaranteed to follow.
 */
export const RefundSlip = ({ claim, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!claim) return null;

  const paid = Number(claim.amount) || 0;
  const received = Number(claim.receipt?.amount) || 0;
  const handed = Number(claim.refund?.amount) || Math.min(paid, received);
  const absorbed = Number(claim.refund?.absorbed) || 0;
  const when = claim.refund?.paidAt ? new Date(claim.refund.paidAt) : new Date();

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
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.14em", marginTop: 3 }}>HEALTH CARD REFUND</div>
      </div>
      <div style={rule()} />

      <Row label="Date" value={when.toLocaleString("en-PK", { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })} />
      <Row label="Refund slip" value={claim.refund?.slipRef || "—"} />
      <Row label="Claim" value={claim.claimRef || "—"} />
      <div style={rule("dashed")} />

      <Row label="Patient" value={claim.patient?.name || "—"} />
      <Row label="Patient ID" value={claim.patient?.patient_id || "—"} />
      <Row label="Card No." value={claim.card?.number || "—"} />
      <div style={rule("dashed")} />

      <Row label="Visit" value={`${claim.serviceName || claim.service || "—"} · ${fmtDate(claim.visitDate)}`} />
      <Row label="Receipt" value={claim.receiptNumber || "—"} />
      {/* Why they paid at all — the sentence that makes this slip make sense to an auditor. */}
      <div style={{ fontSize: 10.5, marginTop: 4 }}>
        The card was not active on the day of the visit, so the patient paid {pkr(paid)} at the desk. The hospital
        claimed it from the programme on the patient's behalf.
      </div>
      <div style={rule("dashed")} />

      <Row label="Paid by patient" value={pkr(paid)} />
      <Row label="Received from programme" value={pkr(received)} />
      {absorbed > 0 ? <Row label="Absorbed by hospital" value={pkr(absorbed)} /> : null}
      <Row label="REFUNDED IN CASH" value={pkr(handed)} bold />
      <div style={rule("dashed")} />
      <Row label="Paid out by" value={claim.refund?.by || "—"} />

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 22, fontSize: 10.5 }}>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Patient</div></div>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Accountant</div></div>
      </div>

      {settings?.receiptFooter ? <div style={{ fontSize: 10, textAlign: "center", fontWeight: 600, marginTop: 6 }}>{settings.receiptFooter}</div> : null}
      <SlipBrandFooter mono />
    </div>
  );
};

export default RefundSlip;
