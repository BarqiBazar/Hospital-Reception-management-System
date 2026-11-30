import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AJK_HEALTH_LOGO, AJK_STATE_LOGO } from "@/assets/ajkLogos";

/**
 * Shared building blocks for the THERMAL slips (Out-Door Ticket, Patient History Sheet, Lab Receipt).
 *
 * Every slip prints on an 80mm roll — the same stock the Laboratory receipt already used — so they are
 * one narrow column, monospace, black on white, with no colour fills a thermal head cannot render.
 *
 * Styling is INLINE ONLY: slips are cloned into an offscreen print window with no Tailwind, so class
 * names would not apply. `compact` shrinks everything slightly for the on-screen preview.
 */

// 80mm roll, ~72mm printable. PX is what the on-screen preview uses.
export const ROLL_WIDTH_MM = 80;
export const ROLL_PRINTABLE_MM = 72;
export const ROLL_PREVIEW_PX = 300;

export const MONO = '"Consolas", "Courier New", monospace';

/**
 * Type scale for a slip. `c` = compact (preview).
 *
 * Deliberately tight: every millimetre saved in the identity/details block is a millimetre the doctor
 * gets to write on, and roll length is what the hospital actually pays for.
 */
export const scale = (c) => ({
  base: c ? 9.5 : 10.5,
  sm: c ? 8.5 : 9,
  xs: c ? 7.5 : 8,
  lg: c ? 12 : 13,
  title: c ? 10 : 11,
  line: 1.25,
  gap: c ? 3 : 4,
  // Big enough to scan reliably off thermal paper — a small symbol prints faint and phones struggle
  // with it. It still sits beside the patient rows, so the extra size costs no height.
  qr: c ? 58 : 70,
  logo: c ? 30 : 36,
});

/** A horizontal rule — solid for structural breaks, dashed for soft ones. */
export const Rule = ({ style = "solid", space = 3 }) => (
  <div style={{ borderTop: `1px ${style} #000`, margin: `${space}px 0` }} />
);

/** "Label: value" on one line, value in bold. Long values wrap rather than clip. */
export const KV = ({ label, value, placeholder, s, strong = true }) => (
  <div style={{ fontSize: s.base, lineHeight: s.line, display: "flex", gap: 4, wordBreak: "break-word" }}>
    {/* A real space after the label, not just the flex `gap`: a thermal driver running in text /
        device-font mode discards CSS spacing and prints only the text run, which turns a gap-only
        layout into "Date:28/07/2026". The literal space survives both modes. */}
    <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{label}{" "}</span>
    <span style={{ flex: 1, fontWeight: strong ? 700 : 400, ...(value ? {} : { color: "#555", fontStyle: "italic", fontWeight: 400 }) }}>
      {value || placeholder || "—"}
    </span>
  </div>
);

/**
 * The number the desk and the patient actually call out — printed large and boxed so it is readable
 * across a counter without hunting through the details block.
 */
export const BigToken = ({ label, value, s, placeholder }) => (
  <div style={{
    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
    border: "2px solid #000", padding: "2px 8px", margin: "3px 0",
  }}>
    <span style={{ fontSize: s.xs, fontWeight: 800, letterSpacing: "0.1em" }}>{label}</span>
    <span style={{ fontSize: s.lg + 4, fontWeight: 800, lineHeight: 1.1 }}>
      {value ?? <span style={{ fontSize: s.sm, fontStyle: "italic", fontWeight: 500 }}>{placeholder}</span>}
    </span>
  </div>
);

/**
 * Two short fields side by side — used where a roll can still fit a pair (Age / Sex, Date / Time).
 * `wrap`: for a pair holding the patient ID. Each side keeps the width of its text, and the right one drops
 * to the next line on a narrow roll instead of the ID breaking at a hyphen.
 */
export const KVPair = ({ left, right, s, wrap = false }) => {
  const side = wrap ? { flex: "1 0 auto" } : { flex: 1, minWidth: 0 };
  return (
    <div style={{ display: "flex", gap: 8, ...(wrap ? { flexWrap: "wrap" } : {}) }}>
      <div style={side}>{left}</div>
      {/* Zero-width on screen/graphics, but real whitespace in the text run — without it a text-mode
          driver prints "Age:10Sex:Male". */}
      <span style={{ width: 0, overflow: "hidden", display: "inline-block" }}>{"   "}</span>
      <div style={side}>{right}</div>
    </div>
  );
};

/**
 * Slip header: hospital identity, the document title, and the desk badge.
 * Kept text-only (no government emblems) — a thermal head renders line art poorly at 80mm, and the
 * hospital name + title carry the same information legibly.
 */
export const SlipHeader = ({ settings, badge, sub, s }) => {
  // Location and phone numbers share ONE line — three separate centred lines of hospital metadata was
  // most of the header's height for information a patient rarely reads off the ticket.
  // ONE number. A patient who needs to ring the hospital rings the main line; a second number on a
  // slip this size is a line spent on something nobody dials off a ticket.
  const meta = `${settings?.clinicContactNumber || ""}`.trim();
  const logo = typeof settings?.logo === "string" && settings.logo.startsWith("data:") ? settings.logo : null;
  const place = settings?.clinicLocation || "";
  const authority = settings?.receiptHeaderLine || settings?.receiptFooter || "";
  const showEmblems = settings?.slipLogos !== false;
  const emblem = { height: s.logo, width: s.logo, objectFit: "contain", flexShrink: 0 };
  return (
    <div style={{ textAlign: "center" }}>
      {/* The issuing authority LEADS the slip — above the emblems, full width, in the largest small
          face. It is the line that says who stands behind the ticket. */}
      {authority ? (
        <div style={{ fontSize: s.sm, fontWeight: 800, letterSpacing: "0.06em", lineHeight: 1.25, marginBottom: 2 }}>
          {authority}
        </div>
      ) : null}

      {/* Emblem — identity — emblem, across ONE row. The printed slip composes this same band as a
          raster image, because a receipt printer cannot place anything beside anything else. */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "center" }}>
        {showEmblems ? <img src={AJK_HEALTH_LOGO} alt="" style={emblem} /> : null}
        <div style={{ flex: 1, minWidth: 0 }}>
          {logo ? <img src={logo} alt="" style={{ height: s.logo, width: s.logo, objectFit: "contain", margin: "0 auto 2px", display: "block" }} /> : null}
          <div style={{ fontSize: s.lg, fontWeight: 800, letterSpacing: "0.01em", lineHeight: 1.15 }}>
            {settings?.clinicName || "Hospital"}
          </div>
          {/* The district, so a slip says WHICH headquarter hospital issued it. */}
          {place ? <div style={{ fontSize: s.sm, fontWeight: 600, lineHeight: 1.2 }}>{place}</div> : null}
        </div>
        {showEmblems ? <img src={AJK_STATE_LOGO} alt="" style={emblem} /> : null}
      </div>
      {meta ? <div style={{ fontSize: s.xs, lineHeight: 1.2 }}>{meta}</div> : null}
      {/* No document title. "OUT-DOOR PATIENT TICKET" above "GENERAL OPD" was two lines saying the
          same thing, and the desk name is the one people read. */}
      {/* The desk TYPE, stated large: a slip should be identifiable at a glance without being read. */}
      {badge ? (
        <div style={{ fontSize: s.lg, fontWeight: 800, letterSpacing: "0.08em", marginTop: 2, lineHeight: 1.15 }}>
          {badge}
        </div>
      ) : null}
      {sub ? (
        <div style={{ fontSize: s.xs, fontWeight: 600, lineHeight: 1.2 }}>{sub}</div>
      ) : null}
      <Rule space={2} />
    </div>
  );
};

/**
 * The serial the counter calls, sharing a row with the date — exactly as the printed slip lays it out.
 *
 * It used to be a large bordered box of its own. On the roll that cost three lines to show one number;
 * bold is enough to find it, and matching the print means the desk previews what the patient gets.
 */
export const SerialRow = ({ label, value, placeholder, right, s }) => (
  <div style={{ display: "flex", gap: 8, fontSize: s.base, lineHeight: s.line }}>
    <div style={{ whiteSpace: "nowrap" }}>
      <span style={{ fontWeight: 700 }}>{label}{" "}</span>
      <span style={{ fontWeight: 800, ...(value ? {} : { fontStyle: "italic", fontWeight: 500, color: "#555" }) }}>
        {value ?? placeholder ?? "--"}
      </span>
    </div>
    <div style={{ flex: 1, minWidth: 0, textAlign: "right" }}>{right}</div>
  </div>
);

/**
 * The doctor's clinical-notes area — blank, as on the government OUT-DOOR PATIENT TICKET.
 *
 * Height is the REAL height in millimetres so the preview is the same document as the print, not a
 * shrunken impression of it. In the compact preview the roll is drawn at ROLL_PREVIEW_PX for
 * ROLL_PRINTABLE_MM, so the area is scaled by exactly that ratio and stays in proportion.
 */
export const BlankWriteArea = ({ inches = 8, s, compact = false, fill = false }) => {
  const n = Number(inches) || 0;
  // `fill` (page formats): the writing area is NOT a fixed number of inches — the A5/A4 sheet
  // dictates the height, and this block absorbs whatever the fixed content leaves over. That is what
  // pins the footer to the bottom of the page and what stops a fixed 8" area from pushing a ticket
  // onto a second sheet. With writing disabled it degrades to a plain flexible spacer.
  if (n <= 0) return fill ? <div style={{ flex: "1 1 auto" }} /> : null;
  const mm = n * 25.4;
  const h = compact ? `${Math.round(mm * (ROLL_PREVIEW_PX / ROLL_PRINTABLE_MM))}px` : `${mm}mm`;
  return (
    <div style={fill ? { flex: "1 1 auto", display: "flex", flexDirection: "column", minHeight: 30 } : undefined}>
      <Rule space={2} />
      <div style={{ fontSize: s.base, fontWeight: 700 }}>Provisional Diagnosis:</div>
      <div style={{ fontSize: s.xs }}>Clinical Findings / Investigations / Treatment / Referral</div>
      <div style={fill ? { flex: "1 1 auto" } : { height: h }} />
      <Rule space={2} />
    </div>
  );
};

/**
 * Scannable patient-ID block. The QR encodes the patient's printed ID, so scanning it at any desk on a
 * later visit loads them instantly. Rendered inline beside the ID text to keep the roll short.
 */
export const QrAside = ({ value, s }) => (
  <div style={{ flexShrink: 0, lineHeight: 0 }}>
    {value ? (
      <QRCodeSVG value={`${value}`} size={s.qr} level="M" marginSize={0} />
    ) : (
      // Reserved at the SAME size before an ID exists (live preview, or a walk-in), so the slip's
      // length and column widths never shift between what the desk previews and what prints.
      <div style={{ width: s.qr, height: s.qr, border: "1px dashed #999" }} />
    )}
  </div>
);

/**
 * The scannable code at the BOTTOM of the slip, just above the footer — the easiest place to present
 * it for scanning on a later visit, and it mirrors where the printed ESC/POS slip puts it. Bare code
 * plus the ref underneath; the ref also appears as a normal field above, so no caption is needed.
 */
export const QrBottom = ({ value, s }) => (
  <div style={{ textAlign: "center", marginTop: 4 }}>
    <div style={{ display: "inline-block" }}><QrAside value={value} s={s} /></div>
    {value ? <div style={{ fontSize: s.base, fontWeight: 800, letterSpacing: "0.02em" }}>{value}</div> : null}
  </div>
);

/**
 * Identifier rows with the QR sitting ASIDE them. Kept for slips that want the code inline; the
 * reception slips now use {@link QrBottom} instead so the code sits where it is presented.
 */
export const QrRow = ({ value, s, children }) => (
  <div style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
    <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    <QrAside value={value} s={s} />
  </div>
);

/**
 * A ruled area for the doctor to write in. On an 80mm roll this is necessarily short — `lines` sets how
 * many ruled rows to print, so each slip can spend its remaining length where that desk needs it.
 */
export const WriteArea = ({ title, lines = 6, s }) => {
  // ~6mm per ruled line: comfortable handwriting height on an 80mm roll.
  const lineH = s.base + 9;
  return (
    <div style={{ border: "1px solid #000", marginTop: 3 }}>
      <div style={{
        fontSize: s.xs, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.06em",
        padding: "1px 4px", borderBottom: "1px solid #000",
      }}>{title}</div>
      <div style={{
        height: lines * lineH,
        backgroundImage: `repeating-linear-gradient(#fff, #fff ${lineH - 1}px, #bbb ${lineH}px)`,
      }} />
    </div>
  );
};

/**
 * The desk's slip settings, so the PREVIEW matches what this machine will actually print.
 *
 * Reading it here rather than threading a prop through every screen keeps the two in step: change the
 * writing area on the Printer screen and the preview changes with it.
 */
export const useSlipLayout = () => {
  const [layout, setLayout] = useState({ writingInches: 8 });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const cs = await window.electronAPI?.getClientSettings?.();
        if (alive) setLayout({ writingInches: cs?.writingInches ?? 8 });
      } catch { /* keep the default */ }
    })();
    return () => { alive = false; };
  }, []);
  return layout;
};

/**
 * The patient block, IDENTICAL on every slip and identical to the printed one.
 *
 * Mirrors `patientLines()` in features/feecollection/escposSlips. Three hand-maintained copies had
 * already drifted — the laboratory receipt was missing the district and showed a test count instead —
 * so both the screen and the print now build this from one place each, with the same field list.
 *
 * No money appears here. Fees belong to the transaction and are shown to the receptionist on screen;
 * the paper the patient carries states who they are, not what they paid.
 */
export const PatientBlock = ({ t, settings, s }) => {
  const sex = t?.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "";
  const isHealth = /health/i.test(t?.patient_type || "");
  const isService = /service/i.test(t?.patient_type || "");
  return (
    <>
      <KV label="Name:" value={t?.patient_name} s={s} />
      <KV label="S-D-W/o:" value={t?.patient_father} s={s} />
      <KVPair s={s}
        left={<KV label="Age:" value={t?.patient_age != null ? `${t.patient_age}` : ""} s={s} />}
        right={<KV label="Sex:" value={sex} s={s} />} />
      <KV label="District:" value={t?.patient_district || settings?.clinicLocation || ""} s={s} />
      <KV label="Category:" value={t?.patient_type || ""} s={s} />
      {t?.patient_phone ? <KV label="Phone:" value={t.patient_phone} s={s} /> : null}
      {t?.patient_cnic ? <KV label="CNIC:" value={t.patient_cnic} s={s} /> : null}
      {(isService || isHealth) ? (
        <KV label={`${isHealth ? "Health" : "Service"} Card #:`} value={t?.patient_card || ""} s={s} />
      ) : null}
      {/* Whose entitlement this card is, and how the patient relates to them. A relative using an
          employee's service card must be legible on the printed record — "Self" (or blank) means the
          holder themselves. */}
      {(isService || isHealth) && t?.patient_card_relation && !/^self$/i.test(t.patient_card_relation) ? (
        <KV label="Card holder:" value={`${t?.patient_card_holder || ""}${t?.patient_card_holder ? " — " : ""}patient is ${t.patient_card_relation}`} s={s} />
      ) : null}
      {/* The claim's reference, printed as the patient's VOUCHER — the number to quote when asking
          what happened to money owed for this visit. Only exists once a claim was raised. */}
      {t?.claimRef ? <KV label="Voucher No.:" value={t.claimRef} s={s} /> : null}
    </>
  );
};

/*
 * There is no fee block on a slip any more, by decision:
 *   • no amount   — money is the receptionist's business, and it is on their screen
 *   • no "Paid by" — the transaction records the tender; the patient does not need it on paper
 *   • no refund notice — the RECEIPT NUMBER is what a refund is traced by, and it is already printed
 * The slip states who the patient is and which receipt covers them. Nothing else.
 */

/** The outer column every thermal slip sits in. */
export const SlipShell = ({ children, compact = false, fill = false }) => (
  <div style={{
    fontFamily: MONO,
    color: "#000",
    width: "100%",
    maxWidth: compact ? ROLL_PREVIEW_PX : `${ROLL_PRINTABLE_MM}mm`,
    margin: "0 auto",
    lineHeight: 1.35,
    // `fill` (page formats): the shell becomes a column that spans the sheet's content box, so the
    // BlankWriteArea can flex to the remaining page height and the footer sits at the page bottom.
    ...(fill ? { height: "100%", display: "flex", flexDirection: "column", boxSizing: "border-box" } : null),
  }}>
    {children}
  </div>
);
