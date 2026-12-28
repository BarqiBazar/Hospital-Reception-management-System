/**
 * @module LM/Reports/ReportDesigns
 *
 * The five OUTER report designs (presentation only). Each one is a renderer for the same neutral report model
 * (reportModel.js): official letterhead (shared), report number and status, patient block, result table, notes and footer.
 * The order / token / dates block, the sample details, the manual-approval notice and the "result entered by" lines are NOT drawn by any design. A design never touches clinical data: it receives finished text and decides only
 * where and how it is drawn. Clinical result TEMPLATES live elsewhere (lm/config/templates.js) and are not read here.
 *
 *   blue-classic    traditional: blue divider, bordered panels, gridded table, solid blue footer bar
 *   blue-modern     airy: caption-over-value fields, accent headings, borderless table, hairline footer
 *   blue-corporate  formal: navy bars, filled panels, zebra table, boxed authorisation, navy footer bar
 *   blue-premium    elegant: double rule, centred title and headings, accent-bar panels, centred footer
 *   blue-clinical   dense: one compact information block, small type, tinted flagged rows, slim footer bar
 */
const { createLetterhead, GOVT_LINE, HOSPITAL_LINE } = require("./letterhead");
const { drawReportQr, SIZE: QR_SIZE } = require("./reportQr");
const { FOOTER_NOTE } = require("../common/brand");

const BLUE = [0.10, 0.32, 0.62];
const NAVY = [0.04, 0.15, 0.35];
const MID = [0.62, 0.74, 0.90];
const LIGHT = [0.92, 0.95, 0.99];
const FAINT = [0.97, 0.98, 1];
const WHITE = [1, 1, 1];
const GREY = [0.35, 0.35, 0.35];
const RED = [0.70, 0.08, 0.08];
const TINT = [1, 0.95, 0.88];
const TINT_CRITICAL = [1, 0.88, 0.88];

const DEFAULT_DESIGN = "blue-classic";

// ---- shared drawing helpers ---------------------------------------------------------------------------------------
const present = (pairs) => pairs.filter(([, v]) => v !== undefined && v !== null && v !== "");

/**
 * A grid of label/value fields, optionally on a panel. Measured first so the panel is drawn behind the text and the
 * block is never split across pages. Returns nothing; moves the flow cursor below the block.
 * opts: { cols, size, labelW, caption (label above value), panel: { fill, stroke, accent }, pad, gap }
 */
const grid = (b, pairs, { cols = 2, size = 9, labelW = 90, caption = false, panel = null, pad = 6, gap = 8, labelColor = null, labelBold = true, width = null } = {}) => {
  const list = present(pairs);
  if (!list.length) return;
  const boxW = width ?? b.contentWidth;
  const x0 = b.margin + (panel ? pad : 0); const w = boxW - (panel ? 2 * pad : 0);
  const colW = w / cols; const vw = caption ? colW - 8 : colW - labelW - 8;
  const cells = list.map(([k, v]) => ({ k: b.clean(k), lines: b.wrap(b.clean(v), vw, size, false) }));
  const rows = [];
  for (let i = 0; i < cells.length; i += cols) {
    const r = cells.slice(i, i + cols);
    rows.push({ r, h: Math.max(...r.map((c) => c.lines.length)) * size * 1.3 + (caption ? size * 1.2 : 0) + 3 });
  }
  const total = rows.reduce((s, r) => s + r.h, 0) + (panel ? 2 * pad : 0);
  b.need(total + gap);
  const c = b.canvas(); let top = b.pos();
  if (panel) {
    if (panel.fill || panel.stroke) c.fillRect(b.margin, top - total, boxW, total, panel.fill, panel.stroke, 0.7);
    if (panel.accent) c.fillRect(b.margin, top - total, 3.5, total, panel.accent);
  }
  top -= panel ? pad : 0;
  for (const row of rows) {
    row.r.forEach((cell, j) => {
      const x = x0 + j * colW + (panel && panel.accent ? 4 : 0);
      if (caption) {
        c.text(cell.k.toUpperCase(), { x, y: top - size * 0.85, size: size - 2, bold: true, color: labelColor || BLUE });
        cell.lines.forEach((l, n) => c.text(l, { x, y: top - size * 0.85 - size * 1.2 - n * size * 1.3, size }));
      } else {
        c.text(`${cell.k}:`, { x, y: top - size, size, bold: labelBold, color: labelColor });
        cell.lines.forEach((l, n) => c.text(l, { x: x + labelW, y: top - size - n * size * 1.3, size }));
      }
    });
    top -= row.h;
  }
  b.setPos(b.pos() - total - gap);
};

const paragraph = (b, t, opts = {}) => b.text(t, { size: 8.5, gap: 4, ...opts });

/**
 * The report's QR code, drawn flush right AT THE CURRENT FLOW POSITION — every design calls this right before the
 * Patient Information block, so the code sits beside the patient grid rather than above the letterhead/title.
 *   centred  text options for centred lines beside it (the same room is kept free on both sides, so they stay centred)
 *   beside   the width that is left of the code, for left / right aligned content beside it (pass as the grid's `width`)
 *   clear()  full-width content (headings, panels, tables) starts below the code; a design whose next block is a filled
 *            strip or panel asks for a wider gap, so the code keeps clean paper around it
 */
const qrCorner = (b, m) => {
  const top = b.pos();
  drawReportQr(b.canvas(), m.qr, { right: b.margin + b.contentWidth, top: top - 4 });
  const side = QR_SIZE + 8;
  return {
    centred: { x0: b.margin + side, width: b.contentWidth - 2 * side },
    beside: b.contentWidth - side,
    clear: (gap = 5) => b.setPos(Math.min(b.pos(), top - QR_SIZE - gap)),
  };
};

/** Hospital / laboratory identity below the letterhead (first page): from the existing report settings. */
const infoBlock = (b, m, { color = null, within = {} } = {}) => {
  const h = m.hospital;
  // the hospital name is the big letterhead line (system configuration); only the laboratory name and contact are repeated here
  if (h.labName) b.text(h.labName, { size: 11, bold: true, align: "center", gap: 1, color, ...within });
  const contact = [h.address, h.phone ? `Tel: ${h.phone}` : "", h.email ? `Email: ${h.email}` : ""].filter(Boolean).join("   |   ");
  if (contact) b.text(contact, { size: 8.5, align: "center", gap: 1, ...within });
};

const banner = (b, m, { showApproved = true, within = {} } = {}) => {
  if (showApproved || !m.approved) b.text(m.approved ? m.statusLabel : `${m.statusLabel}. Manual approval is not recorded. Not for clinical use.`, { size: 9, bold: true, align: "center", gap: 3, color: m.approved ? BLUE : RED, ...within });
  if (m.corrected) b.text(m.corrected, { size: 9, bold: true, align: "center", gap: 4, ...within });
};

const COLUMNS = [{ title: "Parameter", width: 0.27 }, { title: "Result", width: 0.19 }, { title: "Unit", width: 0.11 }, { title: "Reference range", width: 0.26 }, { title: "Flag", width: 0.17 }];

/** Result rows for the writer's table: flagged values in bold, critical ones in red. Text is exactly the model's. */
const tableRows = (m, { tint = false } = {}) => m.rows.map((r) => {
  if (r.section !== undefined) return r;
  const color = r.flag === "critical" ? RED : null;
  const cells = r.cells.map((t, i) => (r.flag && (i === 1 || i === 4) ? { text: t, bold: true, color } : t));
  return { cells, fill: tint && r.flag ? (r.flag === "critical" ? TINT_CRITICAL : TINT) : undefined };
});

const notes = (b, m) => {
  if (m.criticalNote) b.text(m.criticalNote, { size: 8.5, bold: true, gap: 2, color: RED });
  if (m.flagNote) paragraph(b, m.flagNote);
};

/**
 * "Performed by" (the sample's technician) and "Verified/Authorised by" (the approval's pathologist), with their
 * role in brackets; either line is skipped when blank. Pinned just above the footer: when the result table and
 * notes left blank space below them (a short report), the line jumps down there instead of floating high on the
 * page next to the patient block; a long report that already reaches that low simply keeps flowing as normal.
 */
const signoff = (b, m) => {
  const parts = [];
  if (m.performedBy) parts.push(`Performed by: ${m.performedBy} (Lab Technician)`);
  if (m.verifiedBy) parts.push(`Verified/Authorised by: ${m.verifiedBy} (Pathologist)`);
  if (!parts.length) return;
  const floor = b.bottom + 14;
  if (b.pos() > floor) b.setPos(floor);
  b.text(parts.join("     "), { size: 8, bold: true, gap: 3, color: GREY });
};

// ---- footers ----------------------------------------------------------------------------------------------------
// No hand signature is collected: the note on every page's footer (COMPUTER_GENERATED, below) says so instead.
const COMPUTER_GENERATED = "This is a computer-generated report and does not require a signature.";
const footerLines = (m) => {
  const h = m.hospital;
  const a = [h.hospitalName || HOSPITAL_LINE, h.labName, h.address, h.phone ? `Tel: ${h.phone}` : "", h.email ? `Email: ${h.email}` : ""].filter(Boolean).join("  |  ");
  // The report number already appears at the top of the report (every design); it is not repeated here.
  const bLine = [FOOTER_NOTE, m.approved ? "" : "NOT APPROVED"].filter(Boolean).join("  |  ");
  return [a, bLine, COMPUTER_GENERATED];
};

const barFooter = (m, { fill, text = WHITE, height = 42 }) => (c, f) => {
  const [a, bl, note] = footerLines(m);
  c.fillRect(f.margin, 20, f.contentW, height, fill);
  c.text(a, { x: f.margin + 6, y: 20 + height - 12, size: 7.5, bold: true, color: text });
  c.text(bl, { x: f.margin + 6, y: 20 + height - 23, size: 7, color: text });
  c.text(`Page ${f.page} of ${f.total}`, { x: f.margin, y: 20 + height - 23, size: 8, bold: true, color: text, align: "right", width: f.contentW - 6 });
  c.text(note, { x: f.margin + 6, y: 20 + height - 34, size: 6.5, color: text });
};

const lineFooter = (m, { color, centered = false, double = false }) => (c, f) => {
  const [a, bl, note] = footerLines(m);
  c.line(f.margin, 50, f.pageW - f.margin, 50, color, double ? 1.2 : 0.8);
  if (double) c.line(f.margin, 47.5, f.pageW - f.margin, 47.5, color, 0.4);
  const label = `Page ${f.page} of ${f.total}`;
  if (centered) {
    c.text(a, { x: f.margin, y: 37, size: 7.5, bold: true, color, align: "center", width: f.contentW });
    c.text(`${bl}   |   ${label}`, { x: f.margin, y: 27, size: 7, color: GREY, align: "center", width: f.contentW });
    c.text(note, { x: f.margin, y: 17, size: 6.5, color: GREY, align: "center", width: f.contentW });
  } else {
    c.text(a, { x: f.margin, y: 38, size: 7.5, color });
    c.text(bl, { x: f.margin, y: 28, size: 7, color: GREY });
    c.text(label, { x: f.margin, y: 28, size: 8, bold: true, color, align: "right", width: f.contentW });
    c.text(note, { x: f.margin, y: 18, size: 6.5, color: GREY });
  }
};

// ---- headings ---------------------------------------------------------------------------------------------------
const heading = (b, kind, t) => {
  b.need(34);
  const c = b.canvas(); const y = b.pos();
  const w = b.contentWidth;
  if (kind === "classic") { b.text(t, { size: 10.5, bold: true, gap: 0, color: BLUE }); b.rule({ color: BLUE, weight: 0.8, gap: 2 }); b.space(2); }
  else if (kind === "modern") { b.text(t, { size: 11, bold: true, gap: 2, color: BLUE }); const yy = b.pos(); c.line(b.margin, yy, b.margin + 28, yy, BLUE, 2); b.space(8); }
  else if (kind === "corporate") { c.fillRect(b.margin, y - 17, w, 17, NAVY); c.text(t.toUpperCase(), { x: b.margin + 7, y: y - 12, size: 9, bold: true, color: WHITE }); b.setPos(y - 23); }
  else if (kind === "premium") {
    const tw = b.clean(t); const textW = b.wrap(tw, w, 11, true)[0].length * 6.2;
    const mid = b.margin + w / 2;
    c.text(t, { x: b.margin, y: y - 11, size: 11, bold: true, color: NAVY, align: "center", width: w });
    c.line(b.margin, y - 6, mid - textW / 2 - 10, y - 6, MID, 0.8); c.line(mid + textW / 2 + 10, y - 6, b.margin + w, y - 6, MID, 0.8);
    b.setPos(y - 20);
  } else { c.fillRect(b.margin, y - 13, w, 13, LIGHT); c.text(t.toUpperCase(), { x: b.margin + 5, y: y - 10, size: 8, bold: true, color: NAVY }); b.setPos(y - 17); }
};

// ---- the five designs ----------------------------------------------------------------------------------------------
const DESIGNS = [
  {
    id: "blue-classic", name: "Blue Classic",
    summary: "Traditional hospital report: blue divider, bordered information panels, gridded result table, solid blue footer.",
    footerHeight: 40,
    render(b, m) {
      b.rule({ color: BLUE, weight: 2.5, gap: 4 });
      infoBlock(b, m); b.space(2);
      b.text(m.title, { size: 14, bold: true, align: "center", gap: 3, color: BLUE });
      banner(b, m);
      b.text(`Report no.: ${m.reportRef}`, { size: 8.5, bold: true, align: "center", gap: 5, color: GREY });
      heading(b, "classic", "Patient Information");
      const qr = qrCorner(b, m);
      grid(b, m.patient, { cols: 2, panel: { stroke: BLUE }, width: qr.beside });
      qr.clear();
      heading(b, "classic", `Test Results - ${m.test.name}`);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: BLUE, headerText: WHITE, sectionFill: LIGHT, sectionText: NAVY, rowLine: MID, border: MID } });
      notes(b, m);
      signoff(b, m);
    },
    footer: (m) => barFooter(m, { fill: BLUE }),
  },
  {
    id: "blue-modern", name: "Blue Modern",
    summary: "Clean and airy: caption-over-value fields without borders, accent headings, borderless table, hairline footer.",
    footerHeight: 34,
    render(b, m) {
      b.rule({ color: MID, weight: 0.8, gap: 4 });
      infoBlock(b, m, { color: BLUE }); b.space(4);
      const c = b.canvas(); const y = b.pos();
      c.text("Laboratory Report", { x: b.margin, y: y - 18, size: 20, bold: true, color: BLUE });
      c.text(m.reportRef, { x: b.margin, y: y - 10, size: 9, bold: true, color: NAVY, align: "right", width: b.contentWidth });
      c.text(m.statusLabel, { x: b.margin, y: y - 22, size: 8, bold: true, color: m.approved ? BLUE : RED, align: "right", width: b.contentWidth });
      b.setPos(y - 34);
      if (m.corrected) b.text(m.corrected, { size: 9, bold: true, gap: 4 });
      if (!m.approved) b.text("Manual approval is not recorded. Not for clinical use.", { size: 9, bold: true, gap: 4, color: RED });
      heading(b, "modern", "Patient");
      const qr = qrCorner(b, m);
      grid(b, m.patient, { cols: 3, caption: true, size: 9.5, width: qr.beside });
      qr.clear();
      heading(b, "modern", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: LIGHT, headerText: BLUE, sectionFill: WHITE, sectionText: BLUE, rowLine: [0.88, 0.9, 0.95] } });
      notes(b, m);
      signoff(b, m);
    },
    footer: (m) => lineFooter(m, { color: BLUE }),
  },
  {
    id: "blue-corporate", name: "Blue Corporate",
    summary: "Formal: strong navy bars, report identification strip, filled panels, zebra result table, boxed authorisation, navy footer.",
    footerHeight: 40,
    render(b, m) {
      b.rule({ color: NAVY, weight: 4, gap: 4 });
      infoBlock(b, m, { color: NAVY }); b.space(2);
      b.need(46);
      const c = b.canvas(); const y = b.pos(); const w = b.contentWidth;
      c.fillRect(b.margin, y - 22, w, 22, NAVY);
      c.text(m.title, { x: b.margin + 8, y: y - 15, size: 11, bold: true, color: WHITE });
      c.text(`Report ${m.reportRef}`, { x: b.margin, y: y - 9.5, size: 8, bold: true, color: WHITE, align: "right", width: w - 8 });
      c.text(m.statusLabel, { x: b.margin, y: y - 18.5, size: 8, bold: true, color: WHITE, align: "right", width: w - 8 });
      b.setPos(y - 28);
      banner(b, m, { showApproved: false });
      heading(b, "corporate", "Patient information");
      const qr = qrCorner(b, m);
      grid(b, m.patient, { cols: 2, panel: { fill: LIGHT }, width: qr.beside });
      qr.clear(9);
      heading(b, "corporate", `Laboratory results - ${m.test.name}`);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: NAVY, headerText: WHITE, sectionFill: MID, sectionText: NAVY, zebra: FAINT, rowLine: MID, border: MID } });
      notes(b, m);
      signoff(b, m);
    },
    footer: (m) => barFooter(m, { fill: NAVY }),
  },
  {
    id: "blue-premium", name: "Blue Premium",
    summary: "Elegant: double navy/blue rule, centred title and headings, accent-bar panels, subtle banding, centred footer.",
    footerHeight: 38,
    render(b, m) {
      b.rule({ color: NAVY, weight: 2.2, gap: 3 }); b.rule({ color: MID, weight: 0.6, gap: 1 });
      infoBlock(b, m, { color: NAVY }); b.space(4);
      b.text(m.title, { size: 15, bold: true, align: "center", gap: 1, color: NAVY });
      b.text(`${m.reportRef}   |   ${m.statusLabel}`, { size: 8.5, align: "center", gap: 3, color: m.approved ? GREY : RED });
      if (m.corrected) b.text(m.corrected, { size: 9, bold: true, align: "center", gap: 3 });
      if (!m.approved) b.text("Manual approval is not recorded. Not for clinical use.", { size: 9, bold: true, align: "center", gap: 3, color: RED });
      b.space(4);
      heading(b, "premium", "Patient");
      const qr = qrCorner(b, m);
      grid(b, m.patient, { cols: 2, panel: { stroke: MID, accent: NAVY }, size: 9.5, width: qr.beside });
      qr.clear();
      heading(b, "premium", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: LIGHT, headerText: NAVY, sectionFill: FAINT, sectionText: BLUE, zebra: FAINT, rowLine: MID } });
      notes(b, m);
      signoff(b, m);
    },
    footer: (m) => lineFooter(m, { color: NAVY, centered: true, double: true }),
  },
  {
    id: "blue-clinical", name: "Blue Clinical",
    summary: "Information-dense: one compact information block, small type, tinted flagged rows, slim blue footer.",
    footerHeight: 40,
    render(b, m) {
      b.rule({ color: BLUE, weight: 1.2, gap: 3 });
      infoBlock(b, m); b.space(1);
      const c = b.canvas(); const y = b.pos();
      c.text(m.title, { x: b.margin, y: y - 11, size: 11, bold: true, color: NAVY });
      c.text(m.statusLabel, { x: b.margin, y: y - 11, size: 8.5, bold: true, color: m.approved ? BLUE : RED, align: "right", width: b.contentWidth });
      b.setPos(y - 17);
      if (m.corrected) b.text(m.corrected, { size: 8.5, bold: true, gap: 2 });
      if (!m.approved) b.text("Manual approval is not recorded. Not for clinical use.", { size: 8.5, bold: true, gap: 2, color: RED });
      const qr = qrCorner(b, m);
      grid(b, [...m.patient, ["Report no.", m.reportRef]], { cols: 4, size: 8, labelW: 0, caption: true, panel: { fill: LIGHT }, pad: 4, gap: 6, labelColor: NAVY, width: qr.beside });
      qr.clear(9);
      heading(b, "clinical", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m, { tint: true }), size: 8.5, style: { headerFill: MID, headerText: NAVY, sectionFill: LIGHT, sectionText: NAVY, rowLine: [0.88, 0.9, 0.95], pad: 3 } });
      notes(b, m);
      signoff(b, m);
    },
    footer: (m) => barFooter(m, { fill: BLUE }),
  },
];

const BY_ID = new Map(DESIGNS.map((d) => [d.id, d]));
const designIds = () => DESIGNS.map((d) => d.id);
const getDesign = (id) => BY_ID.get(id) || BY_ID.get(DEFAULT_DESIGN);
const isDesign = (id) => typeof id === "string" && BY_ID.has(id);
const describeDesigns = () => DESIGNS.map(({ id, name, summary }) => ({ id, name, summary }));

module.exports = { DESIGNS, DEFAULT_DESIGN, designIds, getDesign, isDesign, describeDesigns, createLetterhead, GOVT_LINE, HOSPITAL_LINE };
