import { useSettings } from "@/hooks/useSettings";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const PAYMENT_LABELS = {
  cash: "Cash", bank_transfer: "Bank Transfer", digital_wallet: "Digital Wallet", health_card: "Health Card",
};

// Urdu runs — RTL, isolated, in a font stack that carries Urdu glyphs (Chromium falls back per-char).
const U = { fontFamily: "'Noto Nastaliq Urdu','Jameel Noori Nastaleeq','Segoe UI','Arial',sans-serif", direction: "rtl", unicodeBidi: "isolate", fontSize: "1.08em" };
const Ur = ({ children }) => <span style={U}>{children}</span>;

/**
 * OPD PRESCRIPTION SLIP — a serif doctor's pad (black & white) that FILLS the full A4 page: the ruled
 * writing area grows to push the footer to the bottom. Bilingual (English + Urdu) labels where useful.
 */
export const PrescriptionSlip = ({ transaction, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const fee = t.fee || {};
  const created = t.createdAt ? new Date(t.createdAt) : new Date();

  const hospital = settings?.clinicName || "Hospital";
  const location = settings?.clinicLocation || "";
  const contacts = [settings?.clinicContactNumber, settings?.clinicSecondContactNumber].filter(Boolean).join("  ·  ");
  const doctorName = t.doctor?.name || "";
  const doctorSpec = t.doctor?.specialization || "";
  const total = fee.total ?? t.grandTotal;

  const cap = { fontSize: 10, fontWeight: 700, letterSpacing: "0.16em", textTransform: "uppercase", color: "#444" };

  return (
    <div style={{ width: "100%", boxSizing: "border-box", minHeight: "250mm", display: "flex", flexDirection: "column", fontFamily: "Georgia, 'Times New Roman', serif", color: "#111" }}>
      {/* ===== TOP (header + patient) ===== */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 23, fontWeight: 800, lineHeight: 1.1, letterSpacing: "-0.01em" }}>{hospital}</div>
            {location ? <div style={{ fontSize: 12.5, color: "#374151" }}>{location}</div> : null}
            {contacts ? <div style={{ fontSize: 12, color: "#4b5563" }}>{contacts}</div> : null}
            {doctorName ? (
              <div style={{ fontSize: 14.5, fontWeight: 700, marginTop: 6 }}>
                {doctorName}{doctorSpec ? <span style={{ fontWeight: 400, fontStyle: "italic", color: "#4b5563" }}> — {doctorSpec}</span> : null}
              </div>
            ) : null}
          </div>
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div style={cap}>Prescription · <Ur>نسخہ</Ur></div>
            <div style={{ fontSize: 12, marginTop: 6 }}>Token / <Ur>ٹوکن</Ur>: <b style={{ fontSize: 15 }}>{t.tokenNumber ?? "—"}</b></div>
            <div style={{ fontSize: 12 }}>No: {t.receiptNumber || t.orderNumber}</div>
            <div style={{ fontSize: 12 }}>{created.toLocaleDateString()}</div>
          </div>
        </div>

        <div style={{ borderBottom: "3px double #111", margin: "9px 0" }} />

        {/* PATIENT */}
        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "2px 24px", fontSize: 14 }}>
          <span><span style={{ color: "#6b7280" }}>Patient / <Ur>مریض</Ur>: </span><b>{t.patient_name || "Walk-in"}</b></span>
          {t.patient_ref ? <span><span style={{ color: "#6b7280" }}>ID: </span><b>{t.patient_ref}</b></span> : null}
          {t.patient_phone ? <span><span style={{ color: "#6b7280" }}>Phone / <Ur>فون</Ur>: </span><b>{t.patient_phone}</b></span> : null}
        </div>
        <div style={{ fontSize: 12, color: "#374151", marginTop: 3 }}>
          {t.opd?.name ? `${t.opd.name}  ·  ` : ""}{t.category?.name || ""}{t.healthCard?.number ? `  ·  Health Card: ${t.healthCard.number}` : ""}
        </div>

        <div style={{ borderBottom: "1px solid #9ca3af", margin: "9px 0 4px" }} />

        {/* Rx heading */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span style={{ fontSize: 18, fontWeight: 800 }}>℞ <span style={{ ...U, fontSize: "0.8em", fontWeight: 400 }}>نسخہ</span></span>
          <span style={{ fontSize: 10, color: "#9ca3af" }}>Doctor to write below · <Ur>ڈاکٹر یہاں لکھیں</Ur></span>
        </div>
      </div>

      {/* ===== BODY — ruled writing area that GROWS to fill the page ===== */}
      <div style={{ flex: 1, minHeight: 180, marginTop: 6, backgroundImage: "repeating-linear-gradient(transparent, transparent 31px, #e5e7eb 31px, #e5e7eb 32px)" }} />

      {/* ===== FOOTER (pinned to bottom) ===== */}
      <div>
        <div style={{ borderTop: "3px double #111", margin: "9px 0 6px" }} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", fontSize: 12 }}>
          <div>
            <div><span style={{ color: "#6b7280" }}>Patient / <Ur>مریض</Ur>: </span><b>{t.patient_name || "Walk-in"}</b> &nbsp; <span style={{ color: "#6b7280" }}>Token: </span><b>{t.tokenNumber ?? "—"}</b></div>
            <div style={{ color: "#4b5563" }}>{hospital}{location ? ` — ${location}` : ""}</div>
            {(settings?.emergencyText || contacts) ? (
              <div style={{ color: "#4b5563" }}>
                {settings?.emergencyText || <>In emergency / <Ur>ایمرجنسی</Ur> contact: {contacts}</>}
              </div>
            ) : null}
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ borderTop: "1px solid #111", width: "10rem", margin: "1.75rem auto 0" }} />
            <div style={{ fontSize: 11, marginTop: 3, fontStyle: "italic" }}>
              {doctorName ? `Dr. ${doctorName}` : (settings?.signatureLabel || "Doctor's Signature")} · <Ur>دستخطِ ڈاکٹر</Ur>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginTop: 8, paddingTop: 4, borderTop: "1px dashed #9ca3af" }}>
          <span>Fee / <Ur>فیس</Ur>: <b>{pkr(total)}</b> · {PAYMENT_LABELS[t.paymentMethod] || t.paymentMethod || "Cash"} · <span style={{ textTransform: "uppercase" }}>{t.paymentStatus || "paid"}</span></span>
          <span style={{ color: "#6b7280" }}>Received by / <Ur>وصول کنندہ</Ur>: {t.createdByUser?.name || "—"}</span>
        </div>
        {(settings?.slipFooter || settings?.receiptFooter) ? (
          <div style={{ textAlign: "center", fontSize: 11, fontStyle: "italic", marginTop: 4 }}>{settings?.slipFooter || settings?.receiptFooter}</div>
        ) : null}
      </div>
    </div>
  );
};
