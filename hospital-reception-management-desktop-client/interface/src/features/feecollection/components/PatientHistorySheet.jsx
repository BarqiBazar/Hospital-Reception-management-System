import { useSettings } from "@/hooks/useSettings";
import { SLIP_LOGO_LEFT, SLIP_LOGO_RIGHT } from "@/assets/slipLogos";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";
const auto = { color: "#64748b", fontStyle: "italic", fontWeight: 500 };

/**
 * PATIENT HISTORY SHEET — the Emergency slip (same government-form style as the Out-Door Patient Ticket):
 * B.No · Date/Time · Level · PT Name · S/O-D/O-W/O · Age/Sex · Address, plus the ER capture (mode of
 * arrival, brought-by, MLC), then a two-column Complaint/Diagnosis | Treatment area for the doctor.
 * Arrival time is the token's save time (createdAt). Emergency is free. `compact` = on-screen preview.
 */
export const PatientHistorySheet = ({ transaction, settings: settingsOverride, preview = false, compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;

  const s = compact
    ? { base: 10, line: 1.45, title: 13, badge: 10.5, lbl: 9.5, val: 10, minH: 14, area: 150, gap: 4, sec: 8.5, logo: 30 }
    : { base: 11, line: 1.5, title: 16, badge: 13, lbl: 10.5, val: 11, minH: 16, area: 420, gap: 4, sec: 9, logo: 46 };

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
  const timeStr = created.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });
  const sex = t.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const ageSex = [t.patient_age != null ? `${t.patient_age}` : "", sex].filter(Boolean).join(" / ");
  const broughtBy = [t.broughtByName, t.broughtByRelation].filter(Boolean).join(" · ");
  const autoHint = preview ? "assigned on register" : "";
  const rowGap = { display: "flex", gap: 16, marginBottom: s.gap };
  const fullPage = !compact;

  return (
    <div style={{
      fontFamily: SANS, color: "#111", width: "100%", maxWidth: "100%", margin: "0 auto",
      fontSize: s.base, lineHeight: s.line,
      ...(fullPage ? { minHeight: "100%", display: "flex", flexDirection: "column" } : {}),
    }}>
      {/* ===== TOP — header + fields ===== */}
      <div style={{ flexShrink: 0 }}>
        {/* Header — Govt of Pakistan emblems (grayscale) left & right of the title */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={SLIP_LOGO_LEFT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ fontSize: s.title, fontWeight: 800, letterSpacing: "0.1em" }}>PATIENT HISTORY SHEET</div>
            <div style={{ fontSize: s.sec, fontWeight: 600, color: "#333" }}>Government of Pakistan</div>
          </div>
          <img src={SLIP_LOGO_RIGHT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
        </div>
        <div style={{ textAlign: "center", marginTop: 2 }}>
          <div style={{ display: "inline-block", border: "2px solid #111", padding: compact ? "0px 12px" : "2px 20px", fontSize: s.badge, fontWeight: 800, letterSpacing: "0.06em" }}>EMERGENCY</div>
          {settings?.clinicName ? <div style={{ fontSize: s.lbl, fontWeight: 600, marginTop: 3 }}>{settings.clinicName}</div> : null}
        </div>
        <div style={{ borderTop: "2px solid #111", margin: `${compact ? 6 : 9}px 0` }} />

        <div style={rowGap}>
          <Field label="B. No.:" value={t.patient_ref || ""} placeholder={autoHint} w={1.4} />
          <Field label="Date:" value={dateStr} w={1} />
          <Field label="Time:" value={timeStr} w={0.9} />
        </div>
        <div style={rowGap}>
          <Field label="Serial No.:" value={t.tokenNumber != null ? `${t.tokenNumber}` : ""} placeholder={autoHint} w={1.4} />
          <Field label="Level:" value={t.emergencyLevel || ""} w={0.7} />
          <Field label="Mode of Arrival:" value={t.arrivalMode || ""} w={1.2} />
        </div>
        <div style={rowGap}><Field label="P.T. Name:" value={t.patient_name} /></div>
        <div style={rowGap}>
          <Field label="S/O · D/O · W/O:" value={t.patient_father} w={1.6} />
          <Field label="CNIC:" value={t.patient_cnic || ""} w={1.3} />
          <Field label="Age / Sex:" value={ageSex} w={1} />
        </div>
        <div style={rowGap}>
          <Field label="Address:" value={t.patient_district || settings?.clinicLocation || ""} w={2} />
          <Field label="Brought By:" value={broughtBy} w={1.6} />
        </div>
        {t.isMLC ? (
          <div style={rowGap}>
            <Field label="M.L.C.:" value="Yes" w={0.6} />
            <Field label="Police Station:" value={t.mlcStation || ""} w={1.6} />
            <Field label="Ref. No.:" value={t.mlcRef || ""} w={1.2} />
          </div>
        ) : null}
      </div>

      {/* ===== MIDDLE — Complaint/Diagnosis | Treatment, grows to fill the page ===== */}
      <div style={{ display: "flex", border: "2px solid #111", marginTop: 5, ...(fullPage ? { flex: 1 } : {}) }}>
        <div style={{ flex: 1, borderRight: "1.5px solid #111", display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: s.sec, fontWeight: 700, padding: "4px 7px", borderBottom: "1.5px solid #111", background: "#f1f5f9", flexShrink: 0 }}>Complaint / Diagnosis</div>
          <div style={{ ...(fullPage ? { flex: 1 } : { height: s.area }), backgroundImage: "repeating-linear-gradient(#fff, #fff 27px, #d7dde5 28px)" }} />
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: s.sec, fontWeight: 700, padding: "4px 7px", borderBottom: "1.5px solid #111", background: "#f1f5f9", flexShrink: 0 }}>Treatment</div>
          <div style={{ ...(fullPage ? { flex: 1 } : { height: s.area }), backgroundImage: "repeating-linear-gradient(#fff, #fff 27px, #d7dde5 28px)" }} />
        </div>
      </div>

      {/* ===== BOTTOM — category + footer ===== */}
      <div style={{ flexShrink: 0 }}>
        <div style={{ marginTop: s.gap + 2, fontSize: s.val, display: "flex", justifyContent: "space-between" }}>
          <span><b>Patient Category:</b> {t.patient_type || "—"}</span>
          <span style={{ fontWeight: 700 }}>Emergency — services &amp; tests free</span>
        </div>
        {settings?.receiptFooter ? (
          <div style={{ fontSize: s.sec, textAlign: "center", fontWeight: 600, marginTop: s.gap, borderTop: "1.5px solid #111", paddingTop: 5 }}>
            {settings.receiptFooter}
          </div>
        ) : null}
        <SlipBrandFooter compact={compact} />
      </div>
    </div>
  );
};
