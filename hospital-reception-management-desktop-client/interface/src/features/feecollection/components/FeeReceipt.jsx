import { useSettings } from "@/hooks/useSettings";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const PAYMENT_LABELS = {
  cash: "Cash", bank_transfer: "Bank Transfer", digital_wallet: "Digital Wallet", health_card: "Health Card",
};

const LABEL = { fontSize: 10.5, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "#333" };

/**
 * OPD fee INVOICE — a real, professional invoice in black & white only (no colours). Hierarchy comes
 * from typography: uppercase labels, weight and size changes, and ruled sections. Uses a sans-serif face,
 * deliberately different from the prescription slip (which is serif), so the two documents read distinctly.
 */
export const FeeReceipt = ({ transaction, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const fee = t.fee || {};
  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const contacts = [settings?.clinicContactNumber, settings?.clinicSecondContactNumber].filter(Boolean).join("  ·  ");

  const items = [];
  if (Number(fee.base) > 0) items.push({ name: t.category?.name || "OPD Fee", amount: Number(fee.base) });
  (fee.tests || []).forEach((x) => items.push({ name: x.name, amount: Number(x.price) || 0 }));
  const subtotal = items.reduce((s, i) => s + i.amount, 0);
  const discount = Number(fee.discount) || 0;
  const total = fee.total ?? t.grandTotal;

  return (
    <div style={{ fontFamily: "Arial, Helvetica, sans-serif", color: "#000", fontSize: 13, lineHeight: 1.5, width: "100%" }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: "0.02em", textTransform: "uppercase", lineHeight: 1.15 }}>{settings?.clinicName || "Hospital"}</div>
          {settings?.clinicLocation ? <div style={{ fontSize: 12 }}>{settings.clinicLocation}</div> : null}
          {contacts ? <div style={{ fontSize: 12 }}>{contacts}</div> : null}
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: "0.2em" }}>INVOICE</div>
          <div style={{ fontSize: 12, marginTop: 6 }}>No: <b>{t.receiptNumber || t.orderNumber}</b></div>
          <div style={{ fontSize: 12 }}>Date: {created.toLocaleDateString()}</div>
          <div style={{ fontSize: 12 }}>Token: <b>{t.tokenNumber ?? "—"}</b></div>
        </div>
      </div>

      <div style={{ borderTop: "2px solid #000", margin: "12px 0" }} />

      {/* Bill to / details */}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 20 }}>
        <div style={{ minWidth: 0 }}>
          <div style={LABEL}>Bill To</div>
          <div style={{ fontSize: 15, fontWeight: 700 }}>{t.patient_name || "Walk-in"}</div>
          <div style={{ fontSize: 12, color: "#333" }}>
            {t.patient_ref ? `ID: ${t.patient_ref}` : ""}{t.patient_ref && t.patient_phone ? "  ·  " : ""}{t.patient_phone || ""}
          </div>
        </div>
        <div style={{ textAlign: "right", fontSize: 12 }}>
          {t.opd?.name ? <div>OPD: {t.opd.name}</div> : null}
          <div>Category: {t.category?.name || "—"}</div>
          {t.doctor?.name ? <div>Doctor: {t.doctor.name}</div> : null}
          {t.healthCard?.number ? <div>Health Card: {t.healthCard.number}</div> : null}
        </div>
      </div>

      {/* Line items */}
      <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 18 }}>
        <thead>
          <tr style={{ borderBottom: "1.5px solid #000" }}>
            <th style={{ ...LABEL, textAlign: "left", padding: "6px 0" }}>Description</th>
            <th style={{ ...LABEL, textAlign: "right", padding: "6px 0" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.length ? items.map((it, i) => (
            <tr key={i} style={{ borderBottom: "1px solid #ddd" }}>
              <td style={{ padding: "8px 0" }}>{it.name}</td>
              <td style={{ padding: "8px 0", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pkr(it.amount)}</td>
            </tr>
          )) : (
            <tr style={{ borderBottom: "1px solid #ddd" }}><td style={{ padding: "8px 0", color: "#555" }} colSpan={2}>—</td></tr>
          )}
        </tbody>
      </table>

      {/* Totals */}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
        <table style={{ minWidth: 240, fontVariantNumeric: "tabular-nums" }}>
          <tbody>
            <tr><td style={{ padding: "3px 0", color: "#333" }}>Subtotal</td><td style={{ textAlign: "right" }}>{pkr(subtotal)}</td></tr>
            {discount > 0 ? <tr><td style={{ padding: "3px 0", color: "#333" }}>Discount</td><td style={{ textAlign: "right" }}>- {pkr(discount)}</td></tr> : null}
            <tr style={{ borderTop: "2px solid #000" }}>
              <td style={{ padding: "8px 0", fontWeight: 800, fontSize: 15, textTransform: "uppercase", letterSpacing: "0.05em" }}>Total</td>
              <td style={{ padding: "8px 0", textAlign: "right", fontWeight: 800, fontSize: 19 }}>{pkr(total)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div style={{ borderTop: "1px solid #000", margin: "16px 0 8px" }} />

      {/* Meta */}
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, fontSize: 12 }}>
        <div>Payment: <b>{PAYMENT_LABELS[t.paymentMethod] || t.paymentMethod || "Cash"}</b> &nbsp;·&nbsp; Status: <b style={{ textTransform: "uppercase" }}>{t.paymentStatus || "paid"}</b></div>
        <div>Received by: <b>{t.createdByUser?.name || "—"}</b></div>
      </div>

      {settings?.receiptFooter ? (
        <div style={{ textAlign: "center", fontSize: 11, marginTop: 14, fontStyle: "italic", color: "#333" }}>{settings.receiptFooter}</div>
      ) : null}
      <div style={{ textAlign: "center", fontSize: 10.5, marginTop: 6, color: "#555" }}>
        {settings?.invoiceFooter || "This is a computer-generated invoice."}
      </div>
    </div>
  );
};
