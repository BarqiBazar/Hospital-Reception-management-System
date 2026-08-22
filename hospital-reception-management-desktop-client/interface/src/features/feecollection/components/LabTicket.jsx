import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, KV, KVPair, QrRow, SerialRow, PatientBlock, scale } from "@/components/common/thermalSlip";

const th = { fontWeight: 800, textTransform: "uppercase", padding: "2px 4px", border: "1px solid #000" };
const td = { padding: "2px 4px", border: "1px solid #666" };

/**
 * LABORATORY RECEIPT — 80mm thermal roll, the same stock and layout family as the Out-Door Ticket and
 * the Patient History Sheet.
 *
 * It is a government hospital hand-off: it lists ONLY the ordered test names — no results, and no fees
 * on the patient copy (test prices stay on the transaction and are shown to the receptionist on-screen
 * only). Now also carries the scannable patient-ID QR, so a lab slip pulls the patient up like any
 * other ticket.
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

      <QrRow value={t.patient_ref} s={s}>
        <PatientBlock t={t} settings={settings} s={s} />
      </QrRow>

      {/* Tests — NAMES ONLY. No results column, no prices on the patient copy. */}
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
              <td style={{ ...td, textAlign: "left" }}>{x.name}</td>
            </tr>
          )) : (
            <tr><td style={{ ...td, textAlign: "center", color: "#666" }} colSpan={2}>No tests selected</td></tr>
          )}
        </tbody>
      </table>
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 4, color: "#444" }}>
        {tests.length} test{tests.length === 1 ? "" : "s"} ordered · results collected at the laboratory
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
