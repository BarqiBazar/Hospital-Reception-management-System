import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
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
 * Lists the ordered tests by name only — no per-test price and no payment summary, the same rule every
 * other slip in this system follows (see the note on {@link SlipShell}'s fee block): money is the
 * receptionist's business, shown on their screen in UnifiedCollectionForm, never printed on paper the
 * patient carries. The token carries no laboratory status (the laboratory screens show it). No results
 * are printed.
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

      {/* Test names only — no price, no payment summary. That is the receptionist's business, on their
          screen in UnifiedCollectionForm, not on paper the patient carries. No results. */}
      <div style={{ fontSize: s.xs, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", margin: "5px 0 2px" }}>
        Tests Ordered
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: s.sm }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "center", width: 22 }}>#</th>
            <th style={{ ...th, textAlign: "left" }}>Test</th>
          </tr>
        </thead>
        <tbody>
          {tests.length ? tests.map((x, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: "center" }}>{i + 1}</td>
              <td style={{ ...td, textAlign: "left" }}>{testLabel(x)}</td>
            </tr>
          )) : (
            <tr><td style={{ ...td, textAlign: "center", color: "#666" }} colSpan={2}>No tests selected</td></tr>
          )}
        </tbody>
      </table>
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 4, color: "#444" }}>
        results collected at the laboratory
      </div>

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
