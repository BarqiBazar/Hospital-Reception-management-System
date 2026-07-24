import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

// Compact monospace "thermal receipt" look (same family as the OPD FeeReceipt). All styling is INLINE —
// the app prints this HTML in an offscreen window with no Tailwind, so classes would not apply.
const MONO = '"Consolas", "Courier New", monospace';
const rule = (style = "solid") => ({ borderTop: `1px ${style} #000`, margin: "6px 0" });
const th = { fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", padding: "2px 4px", border: "1px solid #999" };
const td = { fontSize: 11, padding: "3px 4px", border: "1px solid #bbb" };

/**
 * LABORATORY RECEIPT — narrow, monospace receipt (NOT the A4 government slip). It is a government
 * hospital hand-off: it lists ONLY the ordered test names — no results, and no fees on the patient
 * copy (test prices stay on the transaction and are shown to the receptionist on-screen only).
 * `compact` shrinks it for the on-screen preview; `preview` shows "assigned on register" hints.
 */
export const LabTicket = ({ transaction, settings: settingsOverride, preview = false, compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const dateStr = created.toLocaleString("en-PK", { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true });
  const sex = t.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const autoHint = preview ? "on register" : "—";
  const contacts = [settings?.clinicContactNumber, settings?.clinicSecondContactNumber].filter(Boolean).join("  •  ");
  const logo = typeof settings?.logo === "string" && settings.logo.startsWith("data:") ? settings.logo : null;

  const tests = Array.isArray(t.fee?.tests) ? t.fee.tests : [];
  const base = compact ? 0.94 : 1; // gentle shrink for the small preview

  return (
    <div style={{ fontFamily: MONO, color: "#000", fontSize: 11 * base, lineHeight: 1.35, width: "100%", maxWidth: 340, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ textAlign: "center" }}>
        {logo ? <img src={logo} alt="" style={{ height: 54, width: 54, objectFit: "contain", margin: "0 auto 4px" }} /> : null}
        <div style={{ fontSize: 15 * base, fontWeight: 800, letterSpacing: "0.02em" }}>{settings?.clinicName || "Hospital"}</div>
        {settings?.clinicLocation ? <div style={{ fontSize: 10 * base }}>{settings.clinicLocation}</div> : null}
        {contacts ? <div style={{ fontSize: 10 * base }}>{contacts}</div> : null}
        <div style={{ fontSize: 11 * base, fontWeight: 700, letterSpacing: "0.22em", marginTop: 3 }}>LABORATORY RECEIPT</div>
      </div>

      <div style={rule()} />

      {/* Date / Receipt / Lab No. */}
      <table style={{ width: "100%", fontSize: 10.5 * base }}>
        <tbody>
          <tr>
            <td style={{ textAlign: "left" }}>{dateStr}</td>
            <td style={{ textAlign: "right", fontWeight: 700 }}>No: {t.receiptNumber || t.orderNumber || "—"}</td>
          </tr>
          <tr>
            <td style={{ textAlign: "left" }}>Lab No: <b>{t.tokenNumber ?? autoHint}</b></td>
            <td style={{ textAlign: "right" }}>Date: {created.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" })}</td>
          </tr>
        </tbody>
      </table>

      <div style={rule("dashed")} />

      {/* Patient */}
      <div style={{ fontSize: 11 * base }}>
        <div><b>Patient:</b> {t.patient_name || "—"}{t.patient_ref ? `  (ID: ${t.patient_ref})` : (preview ? "  (ID: on register)" : "")}</div>
        <div>
          {t.patient_age != null ? `Age: ${t.patient_age}` : ""}
          {sex ? `${t.patient_age != null ? "   ·   " : ""}Sex: ${sex}` : ""}
        </div>
        {t.patient_father ? <div>S/O · D/O · W/O: {t.patient_father}</div> : null}
        {t.patient_cnic ? <div>CNIC: {t.patient_cnic}</div> : null}
        <div>Category: {t.patient_type || "—"}</div>
      </div>

      <div style={{ height: 6 }} />

      {/* Tests — NAMES ONLY. No results column, no prices on the patient copy. */}
      <div style={{ fontSize: 10 * base, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 2 }}>Tests Ordered</div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...th, textAlign: "center", width: 30 }}>#</th>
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
            <tr><td style={{ ...td, textAlign: "center", color: "#94a3b8" }} colSpan={2}>No tests selected</td></tr>
          )}
        </tbody>
      </table>

      <div style={{ fontSize: 10 * base, textAlign: "center", marginTop: 6, color: "#555" }}>
        {tests.length} test{tests.length === 1 ? "" : "s"} ordered · results collected at the laboratory
      </div>

      <div style={rule("dashed")} />

      {/* Footer */}
      {settings?.receiptFooter ? <div style={{ fontSize: 10 * base, textAlign: "center", fontWeight: 600 }}>{settings.receiptFooter}</div> : null}
      <SlipBrandFooter mono compact={compact} />
    </div>
  );
};
