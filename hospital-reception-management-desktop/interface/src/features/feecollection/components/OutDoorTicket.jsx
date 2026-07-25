import { QRCodeSVG } from "qrcode.react";
import { useSettings } from "@/hooks/useSettings";
import { SLIP_LOGO_LEFT, SLIP_LOGO_RIGHT } from "@/assets/slipLogos";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
// Inline styles only — printed in an offscreen window with no Tailwind.
const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";
const auto = { color: "#64748b", fontStyle: "italic", fontWeight: 500 }; // "assigned on register" hint

/**
 * OUT-DOOR PATIENT TICKET — matches the printed government form.
 *  - `compact` shrinks it for the on-screen preview (fits without scrolling).
 *  - `preview` shows the auto-assigned fields (CRP No / Serial No) as hints before saving.
 */
export const OutDoorTicket = ({ transaction, settings: settingsOverride, preview = false, compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;

  // Size tokens — compact for preview, full for print.
  const s = compact
    ? { base: 10, line: 1.45, title: 12.5, badge: 10.5, lbl: 9.5, val: 10, minH: 14, clinic: 150, gap: 4, sec: 8.5, logo: 30, qr: 60, qrCap: 7 }
    : { base: 11, line: 1.5, title: 16, badge: 12.5, lbl: 10.5, val: 11, minH: 16, clinic: 460, gap: 4, sec: 9, logo: 46, qr: 90, qrCap: 8.5 };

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
  const isSpecialist = t.category?.code === "specialist";
  const opdName = t.opd?.name || (isSpecialist ? "Specialist OPD" : "General OPD");
  // The consulting doctor line: General OPD is seen by the General Consultant; Specialist OPD shows the
  // selected specialty (+ typed doctor name, when present).
  const consultant = isSpecialist
    ? [t.category?.name || "Specialist", t.doctor?.name ? `Dr. ${t.doctor.name}` : ""].filter(Boolean).join(" · ")
    : "General Consultant";
  const sex = t.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const isHealth = /health/i.test(t.patient_type || "");
  const isService = /service/i.test(t.patient_type || "");
  const autoHint = preview ? "assigned on register" : "";
  const rowGap = { display: "flex", gap: 16, marginBottom: s.gap };
  // When printing (not the compact on-screen preview) the ticket fills the whole A4 page:
  // header on top, the clinical area grows to fill the middle, category + footer pinned to the bottom.
  const fullPage = !compact;

  return (
    <div style={{
      fontFamily: SANS, color: "#111", width: "100%", maxWidth: compact ? "100%" : "100%",
      margin: "0 auto", fontSize: s.base, lineHeight: s.line,
      ...(fullPage ? { minHeight: "100%", display: "flex", flexDirection: "column" } : {}),
    }}>
      {/* ===== TOP — header + patient fields ===== */}
      <div style={{ flexShrink: 0 }}>
        {/* Header — Govt of Pakistan emblems (grayscale) left & right of the title */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={SLIP_LOGO_LEFT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ fontSize: s.title, fontWeight: 800, letterSpacing: "0.1em" }}>OUT-DOOR PATIENT TICKET</div>
            <div style={{ fontSize: s.sec, fontWeight: 600, color: "#333" }}>Government of Pakistan</div>
          </div>
          <img src={SLIP_LOGO_RIGHT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
        </div>
        <div style={{ textAlign: "center", marginTop: 2 }}>
          <div style={{ display: "inline-block", border: "2px solid #111", padding: compact ? "0px 12px" : "2px 20px", fontSize: s.badge, fontWeight: 800, letterSpacing: "0.06em" }}>{opdName.toUpperCase()}</div>
          <div style={{ fontSize: s.lbl, fontWeight: 600, marginTop: 3 }}>{consultant}</div>
        </div>
        <div style={{ borderTop: "2px solid #111", margin: `${compact ? 6 : 9}px 0` }} />

        {/* Patient details (left) beside a scannable Patient-ID card (right). The QR encodes the
            patient's ID — scanning it on a later visit auto-loads them at any desk. Hidden for a
            walk-in with no ID yet. */}
        <div style={{ display: "flex", gap: 14, alignItems: "stretch" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={rowGap}><Field label="Sent To:" value="" /></div>
            <div style={rowGap}>
              <Field label="District:" value={t.patient_district || settings?.clinicLocation || ""} />
              <Field label="CRP. No.:" value={t.patient_ref || ""} placeholder={autoHint} />
            </div>
            <div style={rowGap}><Field label="Facility Name:" value={settings?.clinicName || ""} /></div>
            <div style={rowGap}>
              <Field label="Name:" value={t.patient_name} w={2.2} />
              <Field label="Age:" value={t.patient_age != null ? `${t.patient_age}` : ""} w={0.7} />
              <Field label="Sex:" value={sex} w={0.8} />
            </div>
            <div style={rowGap}>
              <Field label="Father's / Husband's Name:" value={t.patient_father} w={2} />
              <Field label="CNIC:" value={t.patient_cnic || ""} w={1.4} />
            </div>
            <div style={{ ...rowGap, marginBottom: 0 }}>
              <Field label="Monthly OPD Serial No.:" value={t.tokenNumber != null ? `${t.tokenNumber}` : ""} placeholder={autoHint} />
              <Field label="Date:" value={dateStr} w={0.9} />
            </div>
          </div>
          {t.patient_ref ? (
            <div style={{
              flexShrink: 0, width: s.qr + (compact ? 14 : 20), alignSelf: "stretch", background: "#fff",
              border: "1.5px solid #111", borderRadius: 4, padding: compact ? "4px 5px" : "6px 8px",
              display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 3,
            }}>
              <div style={{ fontSize: s.qrCap, fontWeight: 800, letterSpacing: "0.1em" }}>PATIENT ID</div>
              <QRCodeSVG value={`${t.patient_ref}`} size={s.qr} level="M" marginSize={1} />
              <div style={{ fontSize: s.val, fontWeight: 800, letterSpacing: "0.02em" }}>{t.patient_ref}</div>
              <div style={{ fontSize: s.qrCap, color: "#475569", fontWeight: 600 }}>Scan on next visit</div>
            </div>
          ) : null}
        </div>
        <div style={{ ...rowGap, marginTop: s.gap, marginBottom: 3 }}><Field label="Provisional Diagnosis:" value="" /></div>
      </div>

      {/* ===== MIDDLE — clinical area grows to fill the remaining page ===== */}
      <div style={{ border: "2px solid #111", marginTop: 5, ...(fullPage ? { flex: 1, display: "flex", flexDirection: "column" } : {}) }}>
        <div style={{ fontSize: s.sec, fontWeight: 700, padding: "4px 7px", borderBottom: "1.5px solid #111", background: "#f1f5f9", flexShrink: 0 }}>
          Clinical Findings / Investigations / Treatment / Referral / Test Findings
        </div>
        <div style={{ ...(fullPage ? { flex: 1 } : { height: s.clinic }), backgroundImage: "repeating-linear-gradient(#fff, #fff 27px, #d7dde5 28px)" }} />
      </div>

      {/* ===== BOTTOM — patient category + footer, pinned to the page bottom ===== */}
      <div style={{ flexShrink: 0 }}>
        {/* No fee is printed on the ticket — the fee is shown only on-screen in the "Amount to collect" panel. */}
        <div style={{ fontSize: s.val, marginTop: s.gap + 2 }}>
          <div><b>Patient Category:</b> {t.patient_type || "—"}</div>
          {(isService || isHealth) ? (
            <>
              <div>{isHealth ? "Health" : "Service"} Card #: <b>{t.patient_card || "—"}</b></div>
              {(t.patient_card_holder || t.patient_card_relation) ? (
                <div>
                  Card Holder: <b>{t.patient_card_holder || "—"}</b>
                  {t.patient_card_relation ? <> · Relation: <b>{t.patient_card_relation}</b></> : null}
                </div>
              ) : null}
            </>
          ) : null}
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
