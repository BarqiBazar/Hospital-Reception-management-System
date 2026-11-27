import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { paymentSummary, PAYMENT_LABELS } from "@/utils/paymentSummary";
import { submissionSummary } from "@/utils/submissionSummary";
import { testLabel } from "@/utils/testLabel";
import { tokenReferralLines } from "@/features/lm/utils/referredBy";
import { SlipShell, SlipHeader, KV, KVPair, QrRow, SerialRow, PatientBlock, scale } from "@/components/common/thermalSlip";
import { labQrValue } from "@/utils/labReceiptQr";

const th = { fontWeight: 800, textTransform: "uppercase", padding: "2px 4px", border: "1px solid #000" };
const td = { padding: "2px 4px", border: "1px solid #666" };

/**
 * LABORATORY RECEIPT — 80mm thermal roll, the same stock and layout family as the Out-Door Ticket and
 * the Patient History Sheet.
 *
 * Lists the ordered tests WITH the price charged for each (the snapshot stored on the transaction when it was billed, so a later
 * catalogue price change never alters a printed or reprinted token), then the payment summary (total, discount, net payable,
 * paid, remaining, status) and the receipt / cashier. Payment status and laboratory status are different things: the token shows
 * the laboratory status as it was AT ISSUE ("Not submitted"); the laboratory screens show the live one. No results are printed.
 * Carries ONE scannable QR beside the patient rows: the report download link or the patient ID, as the Super Admin chose
 * (utils/labReceiptQr).
 *
 * `compact` shrinks it for the on-screen preview; `preview` shows "on register" hints.
 */
export const LabTicket = ({ transaction, settings: settingsOverride, preview = false, compact = false, fill = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const s = scale(compact);

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const dateStr = created.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = created.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });
  const autoHint = preview ? "on register" : "";
  const tests = Array.isArray(t.fee?.tests) ? t.fee.tests : [];
  const pay = paymentSummary(t);
  const sub = submissionSummary(tests, t._submission);
  const money = (n) => Number(n || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 });

  return (
    <SlipShell compact={compact} fill={fill}>
      <SlipHeader settings={settings} badge="LABORATORY" s={s} />

      <SerialRow label="Lab No:" value={t.tokenNumber != null ? `${t.tokenNumber}` : null}
        placeholder={autoHint || "--"} s={s}
        right={<KV label="Date:" value={`${dateStr} ${timeStr}`} s={s} />} />
      <KVPair s={s}
        left={<KV label="ID:" value={t.patient_ref || ""} placeholder={autoHint} s={s} />}
        right={<KV label="Receipt:" value={t.receiptNumber || t.orderNumber || ""} placeholder={autoHint} s={s} />} />

      <QrRow value={labQrValue(t, settings)} s={s}>
        <PatientBlock t={t} settings={settings} s={s} />
      </QrRow>

      {/* Who referred the patient: the referring doctor's name and, for an outside referral, the hospital's name. Full width (below the
          QR row) so a long hospital name is never squeezed beside the code. Printed from the same lines as the raw receipt printer. */}
      {tokenReferralLines(t.referredBy).map((l) => <KV key={l.label} label={l.label} value={l.value} s={s} />)}

      {/* Tests with the price charged for each (snapshot taken when billed). No results. */}
      <div style={{ fontSize: s.xs, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", margin: "5px 0 2px" }}>
        Tests Ordered
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: s.sm }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "center", width: 22 }}>#</th>
            <th style={{ ...th, textAlign: "left" }}>Test</th>
            <th style={{ ...th, textAlign: "right", width: 58 }}>PKR</th>
          </tr>
        </thead>
        <tbody>
          {tests.length ? tests.map((x, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: "center" }}>{i + 1}</td>
              <td style={{ ...td, textAlign: "left" }}>{testLabel(x)}</td>
              <td style={{ ...td, textAlign: "right" }}>{money(x.price)}</td>
            </tr>
          )) : (
            <tr><td style={{ ...td, textAlign: "center", color: "#666" }} colSpan={3}>No tests selected</td></tr>
          )}
        </tbody>
      </table>
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 4, color: "#444" }}>
        {tests.length} test{tests.length === 1 ? "" : "s"} ordered · results collected at the laboratory
      </div>

      {pay && !preview && (
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: s.sm, marginTop: 4 }}>
          <tbody>
            {[["Total test charges", pay.totalCharges], ["Discount", pay.discount], ["Net payable", pay.netPayable],
              ...(pay.coveredByProgramme > 0 ? [["Covered by Health Card", pay.coveredByProgramme]] : []),
              ["Amount paid", pay.amountPaid], ["Remaining balance", pay.outstanding]].map(([k, v]) => (
              <tr key={k}><td style={{ ...td, fontWeight: k === "Net payable" || k === "Remaining balance" ? 800 : 400 }}>{k}</td><td style={{ ...td, textAlign: "right", fontWeight: k === "Net payable" || k === "Remaining balance" ? 800 : 400 }}>PKR {money(v)}</td></tr>
            ))}
            <tr><td style={{ ...td, fontWeight: 800 }}>Payment status</td><td style={{ ...td, textAlign: "right", fontWeight: 800, textTransform: "uppercase" }}>{PAYMENT_LABELS[pay.status] || pay.status}</td></tr>
          </tbody>
        </table>
      )}
      {!preview && tests.length > 0 && (
        <>
          {[["Submitted tests", sub.submitted, sub.submittedValue], ["Non-submitted tests", sub.notSubmitted, sub.notSubmittedValue]].map(([title, list, value]) => (
            <div key={title} style={{ marginTop: 5 }}>
              <div style={{ fontSize: s.xs, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em" }}>{title} ({list.length})</div>
              {list.length ? (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: s.sm }}><tbody>
                  {list.map((x, i) => (<tr key={i}><td style={td}>{x.name}{x.group ? <span style={{ color: "#555" }}> · {x.group}</span> : null}{x.submittedAt ? <div style={{ fontSize: s.xs, color: "#555" }}>{new Date(x.submittedAt).toLocaleString("en-PK", { dateStyle: "short", timeStyle: "short" })}</div> : null}</td><td style={{ ...td, textAlign: "right", width: 58 }}>{money(x.price)}</td></tr>))}
                  <tr><td style={{ ...td, fontWeight: 800 }}>Total value</td><td style={{ ...td, textAlign: "right", fontWeight: 800 }}>{money(value)}</td></tr>
                </tbody></table>
              ) : <div style={{ fontSize: s.xs, color: "#666" }}>None</div>}
            </div>
          ))}
          <div style={{ fontSize: s.xs, marginTop: 3 }}>Total {sub.totalTests} · Submitted {sub.submittedCount} (PKR {money(sub.submittedValue)}) · Not submitted {sub.notSubmittedCount} (PKR {money(sub.notSubmittedValue)}){sub.live ? "" : " · status at issue"}</div>
        </>
      )}
      {pay && !preview && (pay.receivedBy || t.paymentRef) ? (
        <div style={{ fontSize: s.xs, marginTop: 2 }}>{pay.receivedBy ? `Received by: ${pay.receivedBy}` : ""}{pay.receivedBy && t.paymentRef ? " · " : ""}{t.paymentRef ? `Ref: ${t.paymentRef}` : ""}</div>
      ) : null}


      {settings?.receiptFooter ? (
        <div style={{ fontSize: s.xs, textAlign: "center", fontWeight: 600, marginTop: 2 }}>{settings.receiptFooter}</div>
      ) : null}
      {/* The QR is only useful if the patient still has the slip on the next visit. */}
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 2 }}>
        Please keep this slip for your next visit
      </div>
      <SlipBrandFooter mono compact={compact} oneLine />
    </SlipShell>
  );
};
