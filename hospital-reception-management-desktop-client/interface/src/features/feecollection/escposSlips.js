import { Escpos, COLS, CHAR_W, LINE_H, ascii, wrap } from "@/utils/escpos";
import { paymentSummary, PAYMENT_LABELS } from "@/utils/paymentSummary";
import { submissionSummary } from "@/utils/submissionSummary";
import { testLabel } from "@/utils/testLabel";
import { tokenReferralLines } from "@/features/lm/utils/referredBy";
import { DOONKHAV_NAME, DOONKHAV_PHONE } from "@/components/common/SlipBrandFooter";
import { detailBandRaster, bandTextCols, headerBandRaster, qrMatrix } from "@/utils/escposRaster";
import { labQrMode, labQrValue, SAMPLE_REPORT_LINK } from "@/utils/labReceiptQr";

/**
 * The three reception slips as raw ESC/POS byte streams.
 *
 * These are what actually reach the paper: the receipt printer runs on Microsoft's
 * "Generic / Text Only" driver (SEWOO's signed package cannot be installed on Windows 10/11), which
 * discards every graphic and has no cutter support, so slips are sent as printer commands rather than
 * HTML. The QR is drawn by the printer's own firmware and the cut is a real command.
 *
 * Layout principles — roll length is what the hospital pays for:
 *   • ONE rule under the letterhead and ONE above the footer. Earlier revisions fenced every section
 *     with a full-width `=`, which spent five lines of roll drawing furniture instead of information.
 *   • the DESK TYPE is stated prominently at the top, so a slip is identifiable at a glance
 *   • the serial rides on the date row in bold rather than in a box of its own — a box cost three
 *     rows of roll to display one number
 *   • serial, date, receipt and patient details are ONE block with no rules inside it, and the QR
 *     is centred immediately under it - see LAYOUT for why it is not beside it
 *   • the footer credit prints in Font B (9x17) so it stays a credit and not an advertisement
 *   • ALL THREE are RECEIPTS: none carries a doctor's writing area. Clinical notes belong on the case
 *     notes, so a slip stays short and cheap to print.
 *
 * Every composer takes the saved transaction, the hospital settings and the desk's layout options,
 * and returns a Uint8Array.
 */

/**
 * Layout defaults.
 *
 * `qrBeside` puts the patient's details on the left of the QR instead of above it. It is drawn as a
 * single raster image (see utils/escposRaster) because the printer cannot lay out two columns itself:
 * page mode, the ESC/POS feature that would allow it, is optional in the standard and this printer
 * ignores it — it ran the detail lines together into one string and dropped the QR.
 *
 * `qrModule` is the dot size of one QR module. The payload is a short patient ref, so the symbol is
 * version 1 (21 modules): at 4 dots that is ~10mm of ink plus a full 4-module quiet zone, which fits
 * inside the height of five detail rows and therefore costs no extra paper at all.
 *
 * `writingInches` is the blank area left for the doctor's clinical notes, as on the government
 * OUT-DOOR PATIENT TICKET. 0 turns it off.
 *
 * 8 inches is deliberate and it is the single biggest thing on the roll: the identity, details and
 * footer together are under 2 inches, so the doctor's space IS the slip. Every desk can change it on
 * the Printer screen if that turns out to be more paper than the hospital wants to spend.
 */
const LAYOUT = { qrBeside: true, qrModule: 4, qrModuleStacked: 6, writingInches: 8 };

/** Modules across the patient ID code (QR version 1): what fixes the space the code takes on the slip. */
const ID_QR_MODULES = 21;

/** Printer resolution. ESC J feeds in dots, and the writing area is specified in inches. */
const DPI = 203;

const dateOf = (t) => (t?.createdAt ? new Date(t.createdAt) : new Date());
const fmtDate = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
const fmtTime = (d) => d.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });
const sexOf = (t) => (t?.patient_gender ? t.patient_gender[0].toUpperCase() + t.patient_gender.slice(1) : "");

/* ----------------------------------------------------------------- field rows as plain strings */
/**
 * The detail block is composed as STRINGS rather than printed line by line, because in page mode the
 * same lines have to be laid into a narrower column (the QR takes the right of the band). Building
 * them once and measuring later keeps the two paths identical apart from the width.
 */
const field = (label, value, placeholder = "-") => `${ascii(label)} ${ascii(value) || placeholder}`;

/** Two fields on one row, the second starting at `at` so a column of values lines up down the slip. */
const fieldPair = (l1, v1, l2, v2, at, placeholder = "-") => {
  const a = field(l1, v1, placeholder);
  const b = field(l2, v2, placeholder);
  return a.length >= at ? `${a}  ${b}` : a.padEnd(at, " ") + b;
};

/**
 * The patient block — IDENTICAL on every slip.
 *
 * Defined once rather than per-composer: these are the same person's details whichever desk printed
 * the slip, and three hand-maintained copies had already drifted (the laboratory receipt was missing
 * the district and carried a test COUNT instead).
 *
 * Identity only, and deliberately short. No fee, no tender, no card holder, no refund notice: money is
 * the receptionist's business and lives on the transaction, and anything a refund or a claim needs is
 * traced by the RECEIPT NUMBER already printed above.
 */
const patientLines = (t, settings) => {
  const lines = [
    field("Name:", t.patient_name),
    field("S-D-W/o:", t.patient_father),
    fieldPair("Age:", t.patient_age != null ? `${t.patient_age}` : "", "Sex:", sexOf(t), 18),
    field("District:", t.patient_district || settings?.clinicLocation || ""),
    field("Category:", t.patient_type || ""),
  ];
  if (t.patient_cnic) lines.push(field("CNIC:", t.patient_cnic));
  const isHealth = /health/i.test(t.patient_type || "");
  const isService = /service/i.test(t.patient_type || "");
  // The card NUMBER only. The holder's name is desk and claim detail — the patient's copy carries the
  // reference, and the receipt number ties it to everything else.
  if (isService || isHealth) lines.push(field(`${isHealth ? "Health" : "Service"} Card #:`, t.patient_card));
  // A relative using the holder's entitlement is printed on the record; "Self" (or blank) = the
  // holder themselves, and nothing extra is printed.
  if ((isService || isHealth) && t.patient_card_relation && !/^self$/i.test(t.patient_card_relation)) {
    lines.push(field("Card holder:", `${t.patient_card_holder || ""}${t.patient_card_holder ? " — " : ""}patient is ${t.patient_card_relation}`));
  }
  // The claim's own reference, printed as the patient's VOUCHER. On a card visit this is the number
  // that identifies the money owed for it — the one to quote when asking what happened to a refund.
  if (t.claimRef) lines.push(field("Voucher No.:", t.claimRef));
  return lines;
};

/**
 * Hospital identity + what this slip IS.
 * `type` is the desk (GENERAL OPD / EMERGENCY / LABORATORY) and prints double-height so the slip can
 * be sorted by type without reading it. The address/phone line prints in Font B — it is reference
 * information, not something a receptionist reads off the slip.
 */
const header = (p, settings, type, sub, opts = {}) => {
  // ONE number. A patient who needs to ring the hospital rings the main line; a second number on a
  // slip this size is a line spent on something nobody dials off a ticket.
  const meta = `${settings?.clinicContactNumber || ""}`.trim();
  const name = settings?.clinicName || "Hospital";
  const place = settings?.clinicLocation || "";
  p.init().center();

  const authority = settings?.receiptHeaderLine || settings?.receiptFooter || "";

  // Both government emblems, one either side of the identity: hospital, district, issuing authority.
  // The identity lines WRAP to the centre column rather than being cut to fit it — a hospital whose
  // name is truncated mid-word on every ticket it issues is a defect, not a layout compromise.
  const { left, right } = opts.logos || {};
  // Only compose an image when there is an emblem to place. With no emblems the identity is plain
  // centred text, and the printer's own font is both crisper and cheaper than a rasterised one —
  // rasterising it anyway would have made the emblem-free letterhead look WORSE than before.
  const band = (left || right) ? headerBandRaster([
    { text: name, charW: 13, lineH: 26 },
    // The district under the name, so a slip states WHICH district headquarter hospital issued it
    // without anyone having to recognise the letterhead.
    ...(place ? [{ text: place, charW: 9, lineH: 18 }] : []),
  ], left, right, { width: COLS * CHAR_W, gap: 8 }) : null;

  // The issuing authority leads the slip, above the emblems and in the full-size face rather than
  // tucked into the letterhead image at 8 dots. It is the line that says who stands behind the ticket.
  if (authority) p.bold(true).wrapped(authority).bold(false);

  if (band) {
    p.raw(...band).markDrawn();
  } else {
    // Composition unavailable (no canvas) — the identity still prints, as text.
    p.bold(true).wrapped(name).bold(false);
    if (place) p.font(1).wrapped(place, 64).font(0);
  }

  if (meta) p.center().font(1).wrapped(meta, 64).font(0);

  // The DESK is the title. "OUT-DOOR PATIENT TICKET" above "GENERAL OPD" was two lines saying the same
  // thing, and the one people actually read is the desk name.
  p.center();
  p.size(1, 2).bold(true).wrapped(type, Math.floor(COLS / 2)).bold(false).size(1, 1);
  // `sub` prints only when it CARRIES something — a specialty, a doctor, a triage level. A general
  // OPD ticket saying "General Consultant" told the holder nothing they could not see above it.
  if (sub) p.font(1).wrapped(sub, 64).font(0);
  // The single rule that closes the letterhead. It is also the only separator above the details, so
  // the serial and the patient read as one block instead of three fenced-off sections.
  return p.rule("-").left();
};

/**
 * The first row of the details: the serial number the counter calls, on the SAME row as the date.
 *
 * It used to sit in a drawn box of its own — three rows of roll for one number. Bold is enough to
 * find it, and it now costs nothing: it shares a row that had to be printed anyway.
 */
const serialRow = (p, label, value, right, at = 14) => {
  const head = `${label} `;
  const val = `${value != null && value !== "" ? value : "--"}`;
  const used = head.length + val.length;
  const gap = used >= at ? "  " : " ".repeat(at - used);
  // Measure the whole row first. If it will not fit the roll the tail goes to its own line, because
  // letting the printer wrap it puts a stray "9 am" under the serial.
  if (used + gap.length + right.length <= COLS) {
    p.part(head).bold(true).part(val).bold(false).part(gap).part(right).nl();
  } else {
    p.part(head).bold(true).part(val).bold(false).nl();
    p.line(right);
  }
  return p;
};

/**
 * The whole identity block: date/receipt fields and patient details in ONE run, with the scannable
 * ref beside them.
 *
 * The band is drawn as one raster image so the QR can sit to the RIGHT of the details (the printer
 * cannot lay out two columns itself). If that is turned off, or composition fails, the same lines
 * print full width with the QR centred underneath — the layout every ESC/POS printer can do.
 * `head` lines always print full width: they carry long receipt numbers that the narrower band
 * column would have to wrap.
 */
const detailBlock = (p, head, lines, ref, opts, { fit = false } = {}) => {
  head.forEach((l) => p.line(l));
  // `fit`: a longer payload (the laboratory report link) prints in the SAME space as the patient ID code, with smaller
  // modules, so the text beside it wraps the same way and the slip keeps its size.
  const box = fit ? (ID_QR_MODULES + 8) * opts.qrModule : undefined;

  if (opts.qrBeside && ref) {
    // Lay the lines out to the width that is actually left of the symbol, then hand the whole band to
    // the rasteriser. Wrapping happens HERE, not in the image, so a long name still reads.
    const cols = bandTextCols(ref, { width: COLS * CHAR_W, module: opts.qrModule, charW: CHAR_W, box });
    const rows = lines.flatMap((l) => (ascii(l).length <= cols ? [ascii(l)] : wrap(l, cols)));
    const raster = detailBandRaster(rows, ref, {
      width: COLS * CHAR_W, module: opts.qrModule, charW: CHAR_W, lineH: LINE_H, box,
    });
    if (raster) return p.raw(...raster).markDrawn();
    // Composition failed (no canvas, or an unencodable payload) - never drop the details silently.
  }

  lines.forEach((l) => p.line(l));
  if (ref) {
    // The printer draws this one itself: the module size that keeps it closest to the ID code's height.
    const module = fit ? Math.min(6, Math.max(2, Math.round((ID_QR_MODULES * opts.qrModuleStacked) / qrMatrix(ref, "M").size))) : opts.qrModuleStacked;
    p.center().qr(ref, module, "M").left();
  }
  return p;
};

/**
 * The doctor's clinical notes area — the blank half of the government OUT-DOOR PATIENT TICKET.
 *
 * Fed in DOTS rather than lines so its height is exactly the inches asked for and does not drift with
 * the line spacing. The headings print small: they label the space, they are not the content, and
 * every dot they take is a dot the doctor cannot write on.
 */
const writingArea = (p, inches) => {
  const h = Math.round((Number(inches) || 0) * DPI);
  if (h <= 0) return p;
  p.ruleOnce("-").left();
  p.line("Provisional Diagnosis:");
  p.font(1).text("Clinical Findings / Investigations / Treatment / Referral").font(0);
  p.feedDots(h);
  return p.rule("-");
};

/**
 * Hospital receipt line + the vendor credit, then feed and cut.
 * Both print in Font B: this is the smallest, cheapest way to carry them, and it keeps the bottom of
 * the slip visually quiet next to the patient's own details.
 */
const footer = (p, settings) => {
  p.ruleOnce("-").center().font(1);
  // The hospital's own closing note, printed only when it says something the letterhead did not.
  const authority = settings?.receiptHeaderLine || settings?.receiptFooter || "";
  if (settings?.receiptFooter && settings.receiptFooter !== authority) {
    p.wrapped(settings.receiptFooter, 64);
  }
  // Keep the ticket for the next visit — the QR above is only useful if the patient still has it.
  p.text("Please keep this slip for your next visit");
  p.text(`Powered by ${DOONKHAV_NAME}`);
  p.text(`${DOONKHAV_PHONE} - doonkhav.com`);
  // The bottom margin, in dots rather than whole lines. GS V 66 already feeds to the blade, so this
  // is purely the visible white below the last line — 16 dots is ~2mm. What remains below that is the
  // printer's own head-to-cutter distance, which no command can remove.
  p.font(0).left().cutDots(16, true);
  return p;
};

/** OUT-DOOR PATIENT TICKET — General / Specialist OPD. */
export const opdTicketEscpos = (t, settings, options) => {
  const opts = { ...LAYOUT, ...(options || {}) };
  const p = new Escpos();
  const d = dateOf(t);
  const isSpecialist = t.category?.code === "specialist";
  const opdName = t.opd?.name || (isSpecialist ? "Specialist OPD" : "General OPD");
  // Named only when there is a name to give. "General Consultant" under "GENERAL OPD" was noise.
  const consultant = isSpecialist
    ? [t.category?.name || "Specialist", t.doctor?.name ? `Dr. ${t.doctor.name}` : ""].filter(Boolean).join(" - ")
    : "";

  header(p, settings, opdName.toUpperCase(), consultant, opts);
  serialRow(p, "Serial:", t.tokenNumber, field("Date:", `${fmtDate(d)} ${fmtTime(d)}`));
  const head = [
    fieldPair("CRP:", t.patient_ref, "Receipt:", t.receiptNumber || t.orderNumber, 18),
  ];
  const lines = patientLines(t, settings);

  detailBlock(p, head, lines, t.patient_ref, opts);


  writingArea(p, opts.writingInches);

  return footer(p, settings).build();
};

/** PATIENT HISTORY SHEET — Emergency. */
export const erSheetEscpos = (t, settings, options) => {
  const opts = { ...LAYOUT, ...(options || {}) };
  const p = new Escpos();
  const d = dateOf(t);
  const broughtBy = [t.broughtByName, t.broughtByRelation].filter(Boolean).join(" - ");

  header(p, settings, "EMERGENCY", t.emergencyLevel ? `TRIAGE ${t.emergencyLevel}` : "", opts);
  serialRow(p, "Serial:", t.tokenNumber, field("Date:", `${fmtDate(d)} ${fmtTime(d)}`));
  const head = [
    fieldPair("B.No:", t.patient_ref, "Arrival:", t.arrivalMode, 18),
  ];
  const lines = patientLines(t, settings);
  if (broughtBy) lines.push(field("Brought By:", broughtBy));

  detailBlock(p, head, lines, t.patient_ref, opts);

  if (t.isMLC) {
    // Two rows, not one: a station name plus an FIR number overflows the roll beside the heading, and
    // this is a legal document — "MEDICO-LEGAL CASE" is not something to abbreviate to fit.
    p.rule("-");
    p.bold(true).text("MEDICO-LEGAL CASE").bold(false);
    p.line(fieldPair("Station:", t.mlcStation, "Ref:", t.mlcRef, 20));
  }

  writingArea(p, opts.writingInches);

  return footer(p, settings).build();
};

const money = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** LABORATORY RECEIPT — ordered tests with the price charged for each, the payment summary and the laboratory status at issue. No results. */
export const labReceiptEscpos = (t, settings, options) => {
  const opts = { ...LAYOUT, ...(options || {}) };
  const p = new Escpos();
  const d = dateOf(t);
  const tests = Array.isArray(t.fee?.tests) ? t.fee.tests : [];

  header(p, settings, "LABORATORY", "", opts);
  serialRow(p, "Lab No:", t.tokenNumber, field("Date:", `${fmtDate(d)} ${fmtTime(d)}`));
  const head = [
    fieldPair("ID:", t.patient_ref, "Receipt:", t.receiptNumber || t.orderNumber, 18),
  ];
  // One QR beside the patient block: the report link or the patient ID (utils/labReceiptQr).
  const reportCode = labQrMode(settings) === "report";
  const qr = labQrValue(t, settings) || (reportCode && !t._id ? SAMPLE_REPORT_LINK : "");
  detailBlock(p, head, patientLines(t, settings), qr, opts, { fit: reportCode });
  // The referring doctor's name and (outside referral) hospital name, full width below the patient block, wrapped, never cut.
  for (const l of tokenReferralLines(t.referredBy)) {
    const parts = wrap(field(l.label, l.value), COLS);
    parts.forEach((line, i) => p.line(i === 0 ? line : `  ${line}`));
  }

  p.ruleOnce("-").bold(true).text("TESTS ORDERED").bold(false);
  if (!tests.length) {
    p.text("  (none selected)");
  } else {
    tests.forEach((x, i) => {
      const num = `${i + 1}.`.padEnd(4, " ");
      const price = money(x?.price);
      const parts = wrap(testLabel(x), COLS - 4 - price.length - 1);
      p.text(num + (parts[0] || "").padEnd(COLS - 4 - price.length) + price);
      parts.slice(1).forEach((l) => p.text("    " + l));
    });
    const pay = paymentSummary(t);
    if (pay) {
      p.ruleOnce("-");
      const kv = (k, v) => p.text(`${k}`.padEnd(Math.max(1, COLS - v.length)) + v);
      kv("Total charges (PKR)", money(pay.totalCharges)); kv("Discount", money(pay.discount));
      p.bold(true); kv("Net payable", money(pay.netPayable)); p.bold(false);
      if (pay.coveredByProgramme > 0) kv("Covered by Health Card", money(pay.coveredByProgramme));
      kv("Amount paid", money(pay.amountPaid));
      p.bold(true); kv("Remaining balance", money(pay.outstanding)); p.bold(false);
      kv("Payment status", ascii(PAYMENT_LABELS[pay.status] || pay.status).toUpperCase());
      if (pay.receivedBy) p.text(`Received by: ${ascii(pay.receivedBy)}`);
    }
  }

  if (tests.length) {
    const sub = submissionSummary(tests, t._submission);
    const kv2 = (k, v) => p.text(`${k}`.padEnd(Math.max(1, COLS - v.length)) + v);
    for (const [title, list, value] of [["SUBMITTED TESTS", sub.submitted, sub.submittedValue], ["NON-SUBMITTED TESTS", sub.notSubmitted, sub.notSubmittedValue]]) {
      p.ruleOnce("-").bold(true).text(`${title} (${list.length})`).bold(false);
      if (!list.length) p.text("  none");
      list.forEach((x) => { const price = money(x.price); const parts = wrap(`${x.name}`, COLS - price.length - 1); p.text((parts[0] || "").padEnd(COLS - price.length) + price); parts.slice(1).forEach((l) => p.text("  " + l)); });
      kv2("Total value", money(value));
    }
    p.ruleOnce("-");
    kv2("Total tests", String(sub.totalTests)); kv2("Submitted / Not submitted", `${sub.submittedCount} / ${sub.notSubmittedCount}`);
    if (!sub.live) p.text("(status at issue)");
  }
  p.center().font(1).text("results collected at the laboratory").font(0).left();

  return footer(p, settings).build();
};

/** Pick the right composer for a transaction's desk. */
export const escposForTransaction = (t, settings, options) => {
  const code = t?.category?.code;
  if (code === "emergency") return erSheetEscpos(t, settings, options);
  if (code === "laboratory") return labReceiptEscpos(t, settings, options);
  return opdTicketEscpos(t, settings, options);
};
