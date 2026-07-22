import { useSettings } from "@/hooks/useSettings";
import { SLIP_LOGO_LEFT, SLIP_LOGO_RIGHT } from "@/assets/slipLogos";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";
const auto = { color: "#64748b", fontStyle: "italic", fontWeight: 500 };

/**
 * LABORATORY TEST SLIP — same government-form style as the Out-Door Patient Ticket. Shows the patient
 * (found by ID at the Lab desk), the selected tests with their prices, and the total. Full A4 page for
 * print; `compact` shrinks it for the on-screen preview.
 */
export const LabTicket = ({ transaction, settings: settingsOverride, preview = false, compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;

  const s = compact
    ? { base: 10, line: 1.45, title: 12.5, badge: 10.5, lbl: 9.5, val: 10, minH: 14, gap: 4, sec: 8.5, logo: 30, cell: "5px 7px" }
    : { base: 11, line: 1.5, title: 16, badge: 12.5, lbl: 10.5, val: 11, minH: 16, gap: 4, sec: 9, logo: 46, cell: "6px 9px" };

  const lbl = { fontSize: s.lbl, fontWeight: 700, whiteSpace: "nowrap", color: "#111" };
  const val = { borderBottom: "1px solid #111", flex: 1, minHeight: s.minH, padding: "0 5px", fontWeight: 600, fontSize: s.val };
  const Field = ({ label, value, placeholder, w }) => (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 6, flex: w || 1 }}>
      <span style={lbl}>{label}</span>
      <span style={{ ...val, ...(value ? {} : (placeholder ? auto : {})) }}>{value || placeholder || " "}</span>
    </div>
  );

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const dateStr = created.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
  const sex = t.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const autoHint = preview ? "assigned on register" : "";
  const rowGap = { display: "flex", gap: 16, marginBottom: s.gap };
  const fullPage = !compact;

  const tests = Array.isArray(t.fee?.tests) ? t.fee.tests : [];
  const total = Number(t.grandTotal ?? t.fee?.total ?? tests.reduce((a, x) => a + (Number(x.price) || 0), 0)) || 0;
  const th = { border: "1px solid #111", padding: s.cell, fontSize: s.sec, fontWeight: 700, background: "#f1f5f9" };
  const td = { border: "1px solid #111", padding: s.cell, fontSize: s.val };

  return (
    <div style={{
      fontFamily: SANS, color: "#111", width: "100%", maxWidth: "100%", margin: "0 auto",
      fontSize: s.base, lineHeight: s.line,
      ...(fullPage ? { minHeight: "100%", display: "flex", flexDirection: "column" } : {}),
    }}>
      {/* TOP — header + patient */}
      <div style={{ flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={SLIP_LOGO_LEFT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ fontSize: s.title, fontWeight: 800, letterSpacing: "0.1em" }}>LABORATORY TEST SLIP</div>
            <div style={{ fontSize: s.sec, fontWeight: 600, color: "#333" }}>Government of Pakistan</div>
          </div>
          <img src={SLIP_LOGO_RIGHT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
        </div>
        <div style={{ textAlign: "center", marginTop: 2 }}>
          <div style={{ display: "inline-block", border: "2px solid #111", padding: compact ? "0px 12px" : "2px 20px", fontSize: s.badge, fontWeight: 800, letterSpacing: "0.06em" }}>LABORATORY OPD</div>
          {settings?.clinicName ? <div style={{ fontSize: s.lbl, fontWeight: 600, marginTop: 3 }}>{settings.clinicName}</div> : null}
        </div>
        <div style={{ borderTop: "2px solid #111", margin: `${compact ? 6 : 9}px 0` }} />

        <div style={rowGap}>
          <Field label="District:" value={t.patient_district || settings?.clinicLocation || ""} />
          <Field label="Patient ID:" value={t.patient_ref || ""} placeholder={autoHint} />
        </div>
        <div style={rowGap}>
          <Field label="Name:" value={t.patient_name} w={2.2} />
          <Field label="Age:" value={t.patient_age != null ? `${t.patient_age}` : ""} w={0.7} />
          <Field label="Sex:" value={sex} w={0.8} />
        </div>
        <div style={rowGap}>
          <Field label="Father's / Husband's Name:" value={t.patient_father} w={2} />
          <Field label="CNIC:" value={t.patient_cnic || ""} w={1.5} />
        </div>
        <div style={rowGap}>
          <Field label="Lab No.:" value={t.tokenNumber != null ? `${t.tokenNumber}` : ""} placeholder={autoHint} />
          <Field label="Date:" value={dateStr} w={0.9} />
        </div>
      </div>

      {/* MIDDLE — tests table grows to fill */}
      <div style={{ marginTop: 6, ...(fullPage ? { flex: 1, display: "flex", flexDirection: "column" } : {}) }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ ...th, width: 34, textAlign: "center" }}>#</th>
              <th style={{ ...th, textAlign: "left" }}>Test</th>
              <th style={{ ...th, textAlign: "right", width: 120 }}>Price</th>
            </tr>
          </thead>
          <tbody>
            {tests.length ? tests.map((x, i) => (
              <tr key={i}>
                <td style={{ ...td, textAlign: "center" }}>{i + 1}</td>
                <td style={{ ...td, textAlign: "left" }}>{x.name}</td>
                <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{pkr(x.price)}</td>
              </tr>
            )) : (
              <tr><td style={{ ...td, textAlign: "center", color: "#94a3b8" }} colSpan={3}>No tests selected</td></tr>
            )}
            <tr>
              <td style={{ ...td, fontWeight: 800, background: "#f9fafb" }} colSpan={2}>TOTAL</td>
              <td style={{ ...td, fontWeight: 800, textAlign: "right", background: "#f9fafb", fontVariantNumeric: "tabular-nums" }}>{pkr(total)}</td>
            </tr>
          </tbody>
        </table>
        {fullPage && <div style={{ flex: 1 }} />}
      </div>

      {/* BOTTOM — category + footer */}
      <div style={{ flexShrink: 0 }}>
        <div style={{ marginTop: s.gap + 2, fontSize: s.val }}>
          <b>Patient Category:</b> {t.patient_type || "—"}
        </div>
        {settings?.receiptFooter ? (
          <div style={{ fontSize: s.sec, textAlign: "center", fontWeight: 600, marginTop: s.gap, borderTop: "1.5px solid #111", paddingTop: 5 }}>
            {settings.receiptFooter}
          </div>
        ) : null}
      </div>
    </div>
  );
};
