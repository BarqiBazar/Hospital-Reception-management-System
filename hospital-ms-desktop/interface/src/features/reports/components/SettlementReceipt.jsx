import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const MONO = '"Consolas", "Courier New", monospace';
const rule = (style = "solid") => ({ borderTop: `1px ${style} #000`, margin: "6px 0" });

/**
 * CASH SETTLEMENT RECEIPT — the acknowledgement slip printed when an employee pays back (settles) an
 * amount they owed. Narrow monospace receipt, inline styles (prints in an offscreen window). It records
 * who paid, how much, and the balance before/after — the audit trail a government hospital needs.
 */
export const SettlementReceipt = ({ data, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!data) return null;
  const { staffName, amount, balanceBefore, balanceAfter, note, receivedBy, date, kind } = data;
  const when = date ? new Date(date) : new Date();
  const dateStr = when.toLocaleString("en-PK", { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
  const title = kind === "adjustment" ? "LEDGER ADJUSTMENT" : kind === "handover" ? "CASH HANDOVER RECEIPT" : "CASH SETTLEMENT RECEIPT";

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
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.14em", marginTop: 3 }}>{title}</div>
      </div>
      <div style={rule()} />
      <Row label="Date" value={dateStr} />
      <Row label="Employee" value={staffName || "—"} />
      <div style={rule("dashed")} />
      <Row label="Amount received" value={pkr(amount)} bold />
      {balanceBefore != null ? <Row label="Balance before" value={balanceBefore > 0.5 ? `${pkr(balanceBefore)} owed` : (balanceBefore < -0.5 ? `${pkr(-balanceBefore)} credit` : "Clear")} /> : null}
      {balanceAfter != null ? <Row label="Balance after" value={balanceAfter > 0.5 ? `${pkr(balanceAfter)} owed` : (balanceAfter < -0.5 ? `${pkr(-balanceAfter)} credit` : "Clear")} bold /> : null}
      {note ? <div style={{ fontSize: 10.5, marginTop: 4 }}>Note: {note}</div> : null}
      <div style={rule("dashed")} />
      <Row label="Received by" value={receivedBy || "—"} />
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 22, fontSize: 10.5 }}>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Employee</div></div>
        <div style={{ textAlign: "center", flex: 1 }}><div style={{ borderTop: "1px solid #000", margin: "0 10px", paddingTop: 3 }}>Accountant</div></div>
      </div>
      {settings?.receiptFooter ? <div style={{ fontSize: 10, textAlign: "center", fontWeight: 600, marginTop: 6 }}>{settings.receiptFooter}</div> : null}
      <SlipBrandFooter mono />
    </div>
  );
};

export default SettlementReceipt;
