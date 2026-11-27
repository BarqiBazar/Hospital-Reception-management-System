import { QRCodeSVG } from "qrcode.react";
import { AJK_HEALTH_LOGO, AJK_STATE_LOGO } from "@/assets/ajkLogos";
import { paymentSummary, PAYMENT_LABELS } from "@/utils/paymentSummary";
import { submissionSummary } from "@/utils/submissionSummary";
import { testLabel } from "@/utils/testLabel";
import { referredByText } from "@/features/lm/utils/referredBy";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { labQrMode, labQrValue } from "@/utils/labReceiptQr";

/**
 * PageSlip — the A5/A4 form of the reception slips (Out-Door Ticket / Patient History Sheet /
 * Laboratory Receipt), DESIGNED for a sheet: a bordered, label-and-value form in a small sans face
 * with a compact QR — the layout of a government form, not a till receipt. The thermal components
 * stay untouched for the roll; this is the page document the page pipeline prints when the
 * operator (or the desk's configured policy) selects A5 or A4 instead of Thermal.
 *
 * Styling is INLINE ONLY (rendered statically into the offscreen print window — no Tailwind).
 * Pure props, no hooks: the print path renders it with renderToStaticMarkup outside any provider.
 *
 *  - `format`        "a5" | "a4" — its own type scale each; A4 is clamped to a form column.
 *  - `fill`          the sheet's content box dictates the height: the writing area absorbs the
 *                    leftover and the footer sits at the bottom of the page.
 *  - `writingInches` only its >0/0 meaning matters here (the sheet, not inches, sets the height).
 *  - `preview`       shows "on register" hints for the fields assigned on save.
 */
const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";

// Small readable text, a compact (still phone-scannable, version-1) QR, hairline padding — but the
// form SPANS THE WHOLE SHEET (maxWidthMm 0): the content box is the page's printable area, so an A4
// slip uses the full width, not a column floating in the middle of the sheet. A4 gets slightly
// larger type and a bigger QR to suit the bigger paper.
const TOKENS = {
  a5: { base: 9.5, sm: 8.5, lbl: 8, title: 12, badge: 10.5, logo: 30, qr: 48, pad: "3px 6px", gap: 6, maxWidthMm: 0 },
  a4: { base: 11.5, sm: 9.5, lbl: 9, title: 15, badge: 12.5, logo: 40, qr: 66, pad: "4px 9px", gap: 9, maxWidthMm: 0 },
};

const fmtDate = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
const fmtTime = (d) => d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });

export const PageSlip = ({ transaction: t, settings, format = "a5", fill = true, writingInches = 8, preview = false }) => {
  if (!t) return null;
  const s = TOKENS[format] || TOKENS.a5;
  const code = t.category?.code;
  const isER = code === "emergency";
  const isLab = code === "laboratory";
  const isSpecialist = code === "specialist";

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const opdName = isER ? "EMERGENCY" : isLab ? "LABORATORY" : (t.opd?.name || (isSpecialist ? "Specialist OPD" : "General OPD")).toUpperCase();
  const sub = isER
    ? (t.emergencyLevel ? `TRIAGE ${t.emergencyLevel}` : "")
    : isSpecialist
      ? [t.category?.name || "Specialist", t.doctor?.name ? `Dr. ${t.doctor.name}` : ""].filter(Boolean).join(" — ")
      : "";
  const refLabel = isER ? "B. No" : isLab ? "Lab ID" : "CRP No";
  const serialLabel = isLab ? "Lab No" : "Serial";
  const autoHint = preview ? "on register" : "—";
  const sex = t.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const isHealth = /health/i.test(t.patient_type || "");
  const isService = /service/i.test(t.patient_type || "");
  const broughtBy = [t.broughtByName, t.broughtByRelation].filter(Boolean).join(" — ");
  const tests = Array.isArray(t.fee?.tests) ? t.fee.tests : [];
  const showEmblems = settings?.slipLogos !== false;
  const authority = settings?.receiptHeaderLine || settings?.receiptFooter || "";
  // The one QR on the sheet. On a laboratory receipt it holds what the Super Admin chose (utils/labReceiptQr), in the
  // same box and size; the small line under it names what it is.
  const reportCode = isLab && labQrMode(settings) === "report";
  const qrValue = isLab ? labQrValue(t, settings) : t.patient_ref;
  const qrCaption = reportCode ? (qrValue ? "REPORT" : "") : t.patient_ref;

  // ---- form cells: shaded small-caps label, roomy value — the whole slip is built from these.
  const lbl = {
    border: "1px solid #111", padding: s.pad, fontSize: s.lbl, fontWeight: 700, background: "#f2f2f2",
    textTransform: "uppercase", letterSpacing: "0.04em", whiteSpace: "nowrap", width: "1%",
  };
  const val = { border: "1px solid #111", padding: s.pad, fontSize: s.base, fontWeight: 600, wordBreak: "break-word" };
  const hint = (v) => (v || v === 0 ? {} : { color: "#666", fontStyle: "italic", fontWeight: 400 });
  const V = (v) => (v || v === 0 ? `${v}` : autoHint);
  // Auto table layout: the nowrap label cells take their natural width, the value cells share the
  // rest, and long values wrap inside their cell instead of pushing the form past the sheet.
  const table = { width: "100%", borderCollapse: "collapse" };

  const row2 = (l1, v1, l2, v2) => (
    <tr>
      <td style={lbl}>{l1}</td><td style={{ ...val, ...hint(v1) }}>{V(v1)}</td>
      <td style={lbl}>{l2}</td><td style={{ ...val, ...hint(v2) }}>{V(v2)}</td>
    </tr>
  );
  const rowWide = (l, v) => (
    <tr>
      <td style={lbl}>{l}</td><td style={{ ...val, ...hint(v) }} colSpan={3}>{V(v)}</td>
    </tr>
  );

  return (
    <div style={{
      fontFamily: SANS, color: "#000", width: "100%", lineHeight: 1.3, boxSizing: "border-box",
      ...(s.maxWidthMm ? { maxWidth: `${s.maxWidthMm}mm` } : null), margin: "0 auto",
      ...(fill ? { height: "100%", display: "flex", flexDirection: "column" } : null),
    }}>
      {/* ---- Letterhead: authority · emblem — identity — emblem · desk badge ---- */}
      {authority ? (
        <div style={{ textAlign: "center", fontSize: s.sm, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          {authority}
        </div>
      ) : null}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 2 }}>
        {showEmblems ? <img src={AJK_HEALTH_LOGO} alt="" style={{ height: s.logo, width: s.logo, objectFit: "contain", flexShrink: 0 }} /> : null}
        <div style={{ flex: 1, minWidth: 0, textAlign: "center" }}>
          <div style={{ fontSize: s.title, fontWeight: 800, lineHeight: 1.15 }}>{settings?.clinicName || "Hospital"}</div>
          <div style={{ fontSize: s.sm, fontWeight: 600 }}>
            {[settings?.clinicLocation, settings?.clinicContactNumber].filter(Boolean).join("  ·  ")}
          </div>
        </div>
        {showEmblems ? <img src={AJK_STATE_LOGO} alt="" style={{ height: s.logo, width: s.logo, objectFit: "contain", flexShrink: 0 }} /> : null}
      </div>
      <div style={{ textAlign: "center", margin: "3px 0 4px" }}>
        <span style={{
          display: "inline-block", border: "1.5px solid #111", padding: "1px 14px",
          fontSize: s.badge, fontWeight: 800, letterSpacing: "0.08em",
        }}>{opdName}</span>
        {sub ? <div style={{ fontSize: s.sm, fontWeight: 600, marginTop: 1 }}>{sub}</div> : null}
      </div>

      {/* ---- Visit strip: serial / date / ref / receipt — one bordered band ---- */}
      <table style={table}>
        <tbody>
          {row2(serialLabel, t.tokenNumber, "Date", `${fmtDate(created)}  ${fmtTime(created)}`)}
          {row2(refLabel, t.patient_ref, "Receipt", t.receiptNumber || t.orderNumber)}
        </tbody>
      </table>

      {/* ---- Patient details beside a COMPACT QR (phone-scannable) ---- */}
      <div style={{ display: "flex", gap: s.gap, marginTop: s.gap, alignItems: "stretch" }}>
        <table style={{ ...table, flex: 1 }}>
          <tbody>
            {rowWide("Name", t.patient_name)}
            {rowWide("S-D-W/o", t.patient_father)}
            {row2("Age", t.patient_age != null ? `${t.patient_age}` : "", "Sex", sex)}
            {row2("District", t.patient_district || settings?.clinicLocation || "", "Category", t.patient_type)}
            {t.patient_cnic ? rowWide("CNIC", t.patient_cnic) : null}
            {(isService || isHealth) ? rowWide(`${isHealth ? "Health" : "Service"} Card #`, t.patient_card) : null}
            {(isService || isHealth) && t.patient_card_relation && !/^self$/i.test(t.patient_card_relation)
              ? rowWide("Card holder", `${t.patient_card_holder || ""}${t.patient_card_holder ? " — " : ""}patient is ${t.patient_card_relation}`)
              : null}
            {t.claimRef ? rowWide("Voucher No.", t.claimRef) : null}
            {isER ? row2("Arrival", t.arrivalMode, "Brought by", broughtBy) : null}
          </tbody>
        </table>
        <div style={{
          border: "1px solid #111", padding: 4, display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center", gap: 2, flexShrink: 0,
        }}>
          {qrValue
            ? <QRCodeSVG value={`${qrValue}`} size={s.qr} level="M" marginSize={0} />
            : <div style={{ width: s.qr, height: s.qr, border: "1px dashed #999" }} />}
          <div style={{ fontSize: s.lbl, fontWeight: 700, letterSpacing: "0.02em", ...(qrCaption ? {} : { color: "#666", fontStyle: "italic" }) }}>
            {qrCaption || autoHint}
          </div>
        </div>
      </div>

      {/* ---- Medico-legal case — boxed so it cannot be missed ---- */}
      {isER && t.isMLC ? (
        <div style={{ border: "2px solid #111", marginTop: s.gap }}>
          <div style={{ fontSize: s.sm, fontWeight: 800, letterSpacing: "0.08em", textAlign: "center", padding: "1px 0", borderBottom: "1px solid #111" }}>
            MEDICO-LEGAL CASE
          </div>
          <table style={table}><tbody>{row2("Station", t.mlcStation, "Ref No", t.mlcRef)}</tbody></table>
        </div>
      ) : null}

      {/* ---- Laboratory: ordered tests with the price charged for each, and the payment summary. No results. ---- */}
      {isLab ? (
        <div style={{ marginTop: s.gap }}>
          <table style={table}>
            <thead>
              <tr>
                <th style={{ ...lbl, width: 26, textAlign: "center" }}>#</th>
                <th style={{ ...lbl, width: "auto", textAlign: "left" }}>Tests ordered</th>
                <th style={{ ...lbl, width: 80, textAlign: "right" }}>Price (PKR)</th>
              </tr>
            </thead>
            <tbody>
              {tests.length ? tests.map((x, i) => (
                <tr key={i}>
                  <td style={{ ...val, textAlign: "center", fontWeight: 400 }}>{i + 1}</td>
                  <td style={val}>{testLabel(x)}</td>
                  <td style={{ ...val, textAlign: "right" }}>{Number(x?.price || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}</td>
                </tr>
              )) : (
                <tr><td style={{ ...val, textAlign: "center", color: "#666", fontStyle: "italic", fontWeight: 400 }} colSpan={3}>No tests selected</td></tr>
              )}
            </tbody>
          </table>
          <div style={{ fontSize: s.sm, textAlign: "center", marginTop: 2, color: "#333" }}>
            {tests.length} test{tests.length === 1 ? "" : "s"} ordered · results collected at the laboratory
          </div>
          {(() => {
            const sub = submissionSummary(tests, t._submission);
            const m = (n) => `PKR ${Number(n || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
            return (
              <table style={{ ...table, marginTop: 3 }}>
                <thead><tr><th style={{ ...lbl, textAlign: "left" }}>Laboratory submission</th><th style={{ ...lbl, textAlign: "left" }}>Group</th><th style={{ ...lbl, textAlign: "right", width: 80 }}>Price</th><th style={{ ...lbl, width: 100 }}>Status</th></tr></thead>
                <tbody>
                  {sub.rows.map((r, i) => (<tr key={i}><td style={val}>{r.name}</td><td style={val}>{r.group}</td><td style={{ ...val, textAlign: "right" }}>{Number(r.price).toLocaleString("en-PK")}</td><td style={val}>{r.submitted ? "Submitted" : "Not submitted"}</td></tr>))}
                  {row2("Submitted tests", `${sub.submittedCount} · ${m(sub.submittedValue)}`, "Non-submitted tests", `${sub.notSubmittedCount} · ${m(sub.notSubmittedValue)}`)}
                </tbody>
              </table>
            );
          })()}
          {(() => {
            const pay = paymentSummary(t);
            if (!pay) return null;
            const m = (n) => `PKR ${Number(n || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
            return (
              <table style={{ ...table, marginTop: 3 }}><tbody>
                {row2("Total charges", m(pay.totalCharges), "Discount", m(pay.discount))}
                {row2("Net payable", m(pay.netPayable), "Amount paid", m(pay.amountPaid))}
                {row2("Remaining", m(pay.outstanding), "Payment status", PAYMENT_LABELS[pay.status] || pay.status)}
                {t.referredBy
                  ? row2("Receipt", t.receiptNumber || t.orderNumber || "", "Referred by", referredByText(t.referredBy))
                  : row2("Receipt", t.receiptNumber || t.orderNumber || "", "Referring doctor", t.doctor?.name || "")}
              </tbody></table>
            );
          })()}
        </div>
      ) : null}

      {/* ---- Doctor's writing area — the sheet's leftover height, boxed like the paper form ---- */}
      {!isLab && Number(writingInches) > 0 ? (
        <div style={{
          border: "1px solid #111", marginTop: s.gap,
          ...(fill ? { flex: "1 1 auto", display: "flex", flexDirection: "column", minHeight: 60 } : { height: "70mm" }),
        }}>
          <div style={{ fontSize: s.lbl, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", padding: s.pad, borderBottom: "1px solid #111", background: "#f2f2f2" }}>
            Provisional Diagnosis · Clinical Findings / Investigations / Treatment / Referral
          </div>
          <div style={fill ? { flex: "1 1 auto" } : { height: "100%" }} />
        </div>
      ) : (fill ? <div style={{ flex: "1 1 auto" }} /> : null)}

      {/* ---- Footer ---- */}
      <div style={{ flexShrink: 0, marginTop: 4 }}>
        {settings?.receiptFooter ? (
          <div style={{ fontSize: s.sm, textAlign: "center", fontWeight: 600 }}>{settings.receiptFooter}</div>
        ) : null}
        <div style={{ fontSize: s.sm, textAlign: "center" }}>Please keep this slip for your next visit</div>
        <SlipBrandFooter compact oneLine />
      </div>
    </div>
  );
};
