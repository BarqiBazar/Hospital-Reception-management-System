import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { testLabel } from "@/utils/testLabel";
import { paymentSummary, PAYMENT_LABELS as STATUS_LABELS } from "@/utils/paymentSummary";
import { ReportQr } from "@/components/common/ReportQr";
import { labQrMode } from "@/utils/labReceiptQr";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const PAYMENT_LABELS = {
  cash: "Cash", bank_transfer: "Bank Transfer", digital_wallet: "Digital Wallet", health_card: "Health Card",
};

// Compact monospace "thermal receipt" look (modelled on the base clinic POS receipt). All styling is
// INLINE — the app prints this HTML in an offscreen window with no Tailwind, so classes wouldn't apply.
const MONO = '"Consolas", "Courier New", monospace';
const rule = (style = "solid") => ({ borderTop: `1px ${style} #000`, margin: "6px 0" });
const th = { fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", padding: "2px 4px", border: "1px solid #999" };
const td = { fontSize: 11, padding: "3px 4px", border: "1px solid #bbb" };
const sumTd = { fontSize: 11, padding: "2px 4px", border: "1px solid #999" };

/**
 * OPD fee RECEIPT — narrow, monospace, ruled sections with a bordered TRANSACTION SUMMARY, matching the
 * clinic POS receipt style. Accepts a `settings` override for the print-settings live preview.
 */
export const FeeReceipt = ({ transaction, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const fee = t.fee || {};
  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const contacts = [settings?.clinicContactNumber, settings?.clinicSecondContactNumber].filter(Boolean).join("  •  ");
  const logo = typeof settings?.logo === "string" && settings.logo.startsWith("data:") ? settings.logo : null;

  const items = [];
  if (Number(fee.base) > 0) items.push({ name: t.category?.name || "OPD Fee", amount: Number(fee.base) });
  (fee.tests || []).forEach((x) => items.push({ name: testLabel(x), amount: Number(x.price) || 0 }));
  if (!items.length && Number(t.grandTotal) > 0) items.push({ name: t.category?.name || "OPD Fee", amount: Number(t.grandTotal) });
  const subtotal = items.reduce((s, i) => s + i.amount, 0);
  const discount = Number(fee.discount) || 0;
  const total = Number(fee.total ?? t.grandTotal ?? subtotal);
  // A laboratory fee billed unpaid or part paid shows everything received so far and what is still owed.
  const summary = t.balance ? paymentSummary(t) : null;
  const paid = summary ? summary.amountPaid : Number(t.paidAmount ?? total);
  const remaining = summary ? summary.outstanding : 0;

  const dateStr = created.toLocaleString("en-PK", { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });

  return (
    <div style={{ fontFamily: MONO, color: "#000", fontSize: 11, lineHeight: 1.35, width: "100%", maxWidth: 340, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ textAlign: "center" }}>
        {logo ? <img src={logo} alt="" style={{ height: 56, width: 56, objectFit: "contain", margin: "0 auto 4px" }} /> : null}
        <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: "0.02em" }}>{settings?.clinicName || "Hospital"}</div>
        {settings?.clinicLocation ? <div style={{ fontSize: 10 }}>{settings.clinicLocation}</div> : null}
        {contacts ? <div style={{ fontSize: 10 }}>{contacts}</div> : null}
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.22em", marginTop: 3 }}>OPD FEE RECEIPT</div>
      </div>

      <div style={rule()} />

      {/* Date / Ref / Token */}
      <table style={{ width: "100%", fontSize: 10.5 }}>
        <tbody>
          <tr>
            <td style={{ textAlign: "left" }}>{dateStr}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>No: {t.receiptNumber || t.orderNumber}</td>
          </tr>
          <tr>
            <td style={{ textAlign: "left" }}>Token: <b>{t.tokenNumber ?? "—"}</b></td>
            <td style={{ textAlign: "right" }}>{t.opd?.name ? `OPD: ${t.opd.name}` : ""}</td>
          </tr>
        </tbody>
      </table>

      <div style={rule("dashed")} />

      {/* Patient */}
      <div style={{ fontSize: 11 }}>
        <div><b>Patient:</b> {t.patient_name || "Walk-in"}{t.patient_ref ? `  (ID: ${t.patient_ref})` : ""}</div>
        {t.patient_phone ? <div>Phone: {t.patient_phone}</div> : null}
        <div>Category: {t.category?.name || "—"}{t.doctor?.name ? `   ·   Dr: ${t.doctor.name}` : ""}</div>
        {t.healthCard?.number ? <div>Health Card: {t.healthCard.number}</div> : null}
      </div>

      <div style={{ height: 6 }} />

      {/* Charges */}
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 2 }}>Charges</div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "left" }}>Description</th>
            <th style={{ ...th, textAlign: "right", width: "34%" }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: "left" }}>{it.name}</td>
              <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pkr(it.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ height: 8 }} />

      {/* Transaction summary */}
      <div style={{ fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 2 }}>Transaction Summary</div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontVariantNumeric: "tabular-nums" }}>
        <tbody>
          <tr>
            <td style={{ ...sumTd, fontWeight: 600 }}>SUBTOTAL</td>
            <td style={{ ...sumTd, textAlign: "right", fontWeight: 600 }}>{pkr(subtotal)}</td>
          </tr>
          {discount > 0 ? (
            <tr>
              <td style={{ ...sumTd, fontWeight: 600 }}>DISCOUNT</td>
              <td style={{ ...sumTd, textAlign: "right", fontWeight: 600 }}>- {pkr(discount)}</td>
            </tr>
          ) : null}
          <tr>
            <td style={{ ...sumTd, fontWeight: 800, fontSize: 12 }}>GRAND TOTAL</td>
            <td style={{ ...sumTd, textAlign: "right", fontWeight: 800, fontSize: 12 }}>{pkr(total)}</td>
          </tr>
          <tr>
            <td style={{ ...sumTd, fontWeight: 600 }}>PAID</td>
            <td style={{ ...sumTd, textAlign: "right", fontWeight: 600 }}>{pkr(paid)}</td>
          </tr>
          {remaining > 0 ? (
            <tr>
              <td style={{ ...sumTd, fontWeight: 800 }}>REMAINING</td>
              <td style={{ ...sumTd, textAlign: "right", fontWeight: 800 }}>{pkr(remaining)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <div style={{ fontSize: 10.5, marginTop: 6, textAlign: "center" }}>
        Payment: <b>{PAYMENT_LABELS[t.paymentMethod] || t.paymentMethod || "Cash"}</b> &nbsp;·&nbsp;
        Status: <b style={{ textTransform: "uppercase" }}>{summary ? STATUS_LABELS[summary.status] : t.paymentStatus || "paid"}</b>
      </div>
      <div style={{ fontSize: 10, textAlign: "center" }}>Received by: {t.createdByUser?.name || "—"}</div>

      {/* Laboratory only, and only when the Super Admin chose the report code: this receipt never carried a patient ID code. */}
      {t._reportUrl && labQrMode(settings) === "report" ? <ReportQr url={t._reportUrl} size={128} fontSize={10} style={{ marginTop: 8 }} /> : null}

      <div style={rule("dashed")} />

      {/* Footer */}
      {settings?.receiptFooter ? <div style={{ fontSize: 10, textAlign: "center", fontWeight: 600 }}>{settings.receiptFooter}</div> : null}
      <div style={{ fontSize: 10, textAlign: "center" }}>Thank you for your visit.</div>
      <div style={{ fontSize: 9.5, textAlign: "center", color: "#555", marginTop: 3, fontStyle: "italic" }}>
        {settings?.invoiceFooter || "This is a computer-generated receipt."}
      </div>
      <SlipBrandFooter mono />
    </div>
  );
};
