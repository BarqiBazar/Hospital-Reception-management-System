/**
 * @module LM/Reports/ReportDesigns
 *
 * The five OUTER report designs (presentation only). Each one is a renderer for the same neutral report model
 * (reportModel.js): official letterhead (shared), identification, patient and sample blocks, result table, notes,
 * recorded approval facts and footer. A design never touches clinical data: it receives finished text and decides only
 * where and how it is drawn. Clinical result TEMPLATES live elsewhere (lm/config/templates.js) and are not read here.
 *
 *   blue-classic    traditional: blue divider, bordered panels, gridded table, solid blue footer bar
 *   blue-modern     airy: caption-over-value fields, accent headings, borderless table, hairline footer
 *   blue-corporate  formal: navy bars, filled panels, zebra table, boxed authorisation, navy footer bar
 *   blue-premium    elegant: double rule, centred title and headings, accent-bar panels, centred footer
 *   blue-clinical   dense: one compact information block, small type, tinted flagged rows, slim footer bar
 */
const { createLetterhead, GOVT_LINE, HOSPITAL_LINE } = require("./letterhead");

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
const grid = (b, pairs, { cols = 2, size = 9, labelW = 90, caption = false, panel = null, pad = 6, gap = 8, labelColor = null, labelBold = true } = {}) => {
  const list = present(pairs);
  if (!list.length) return;
  const x0 = b.margin + (panel ? pad : 0); const w = b.contentWidth - (panel ? 2 * pad : 0);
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
    if (panel.fill || panel.stroke) c.fillRect(b.margin, top - total, b.contentWidth, total, panel.fill, panel.stroke, 0.7);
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

/** Hospital / laboratory identity below the letterhead (first page): from the existing report settings. */
const infoBlock = (b, m, { color = null } = {}) => {
  const h = m.hospital;
  if (h.hospitalName && h.hospitalName.trim().toLowerCase() !== HOSPITAL_LINE.toLowerCase()) b.text(h.hospitalName, { size: 9.5, bold: true, align: "center", gap: 1, color });
  if (h.labName) b.text(h.labName, { size: 11, bold: true, align: "center", gap: 1, color });
  const contact = [h.address, h.phone ? `Tel: ${h.phone}` : "", h.email ? `Email: ${h.email}` : ""].filter(Boolean).join("   |   ");
  if (contact) b.text(contact, { size: 8.5, align: "center", gap: 1 });
};

const banner = (b, m, { showApproved = true } = {}) => {
  if (showApproved || !m.approved) b.text(m.approved ? m.statusLabel : `${m.statusLabel}. Manual approval is not recorded. Not for clinical use.`, { size: 9, bold: true, align: "center", gap: 3, color: m.approved ? BLUE : RED });
  if (m.corrected) b.text(m.corrected, { size: 9, bold: true, align: "center", gap: 4 });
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

// ---- footers ----------------------------------------------------------------------------------------------------
const footerLines = (m) => {
  const h = m.hospital;
  const a = [HOSPITAL_LINE, h.labName, h.address, h.phone ? `Tel: ${h.phone}` : "", h.email ? `Email: ${h.email}` : ""].filter(Boolean).join("  |  ");
  const bLine = [h.footerNote, `Report ${m.reportRef}`, m.approved ? "" : "NOT APPROVED", `Generated ${m.generatedAt ? new Date(m.generatedAt).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""}`].filter(Boolean).join("  |  ");
  return [a, bLine];
};

const barFooter = (m, { fill, text = WHITE, height = 30 }) => (c, f) => {
  const [a, bl] = footerLines(m);
  c.fillRect(f.margin, 20, f.contentW, height, fill);
  c.text(a, { x: f.margin + 6, y: 20 + height - 12, size: 7.5, bold: true, color: text });
  c.text(bl, { x: f.margin + 6, y: 20 + height - 23, size: 7, color: text });
  c.text(`Page ${f.page} of ${f.total}`, { x: f.margin, y: 20 + height - 23, size: 8, bold: true, color: text, align: "right", width: f.contentW - 6 });
};

const lineFooter = (m, { color, centered = false, double = false }) => (c, f) => {
  const [a, bl] = footerLines(m);
  c.line(f.margin, 50, f.pageW - f.margin, 50, color, double ? 1.2 : 0.8);
  if (double) c.line(f.margin, 47.5, f.pageW - f.margin, 47.5, color, 0.4);
  const label = `Page ${f.page} of ${f.total}`;
  if (centered) {
    c.text(a, { x: f.margin, y: 37, size: 7.5, bold: true, color, align: "center", width: f.contentW });
    c.text(`${bl}   |   ${label}`, { x: f.margin, y: 27, size: 7, color: GREY, align: "center", width: f.contentW });
  } else {
    c.text(a, { x: f.margin, y: 38, size: 7.5, color });
    c.text(bl, { x: f.margin, y: 28, size: 7, color: GREY });
    c.text(label, { x: f.margin, y: 28, size: 8, bold: true, color, align: "right", width: f.contentW });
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

// ---- authorisation (only recorded facts; no signatures, no invented names) ----------------------------------------
const people = (b, m, kind) => {
  const items = present(m.people);
  if (!items.length) return;
  b.need(kind === "clinical" ? 26 : 60);
  const c = b.canvas(); const y = b.pos(); const w = b.contentWidth;
  if (kind === "classic") {
    const cw = w / items.length;
    items.forEach(([k, v], i) => { const x = b.margin + i * cw; c.line(x + 4, y - 22, x + cw - 14, y - 22, BLUE, 0.6); c.text(v, { x: x + 4, y: y - 17, size: 8.5, bold: true }); c.text(k, { x: x + 4, y: y - 33, size: 7.5, color: GREY }); });
    b.setPos(y - 44);
  } else if (kind === "modern") {
    items.forEach(([k, v], i) => { c.text(`${k}: ${v}`, { x: b.margin, y: y - 10 - i * 12, size: 8.5, align: "right", width: w }); });
    b.setPos(y - 10 - items.length * 12 - 4);
  } else if (kind === "corporate") {
    const cw = w / items.length;
    items.forEach(([k, v], i) => { const x = b.margin + i * cw; c.fillRect(x + 1, y - 14, cw - 2, 14, NAVY); c.text(k, { x: x + 5, y: y - 10, size: 7, bold: true, color: WHITE }); c.fillRect(x + 1, y - 36, cw - 2, 22, null, MID, 0.6); c.text(v, { x: x + 5, y: y - 29, size: 8.5, bold: true }); });
    b.setPos(y - 44);
  } else if (kind === "premium") {
    c.line(b.margin + w * 0.2, y - 3, b.margin + w * 0.8, y - 3, NAVY, 0.9); c.line(b.margin + w * 0.2, y - 5.5, b.margin + w * 0.8, y - 5.5, MID, 0.4);
    items.forEach(([k, v], i) => { c.text(`${k}: ${v}`, { x: b.margin, y: y - 18 - i * 12, size: 8.5, color: i % 2 ? GREY : NAVY, align: "center", width: w }); });
    b.setPos(y - 18 - items.length * 12 - 2);
  } else {
    b.text(items.map(([k, v]) => `${k}: ${v}`).join("   |   "), { size: 7.5, color: GREY, gap: 2 });
  }
};

// ---- the five designs ----------------------------------------------------------------------------------------------
const DESIGNS = [
  {
    id: "blue-classic", name: "Blue Classic",
    summary: "Traditional hospital report: blue divider, bordered information panels, gridded result table, solid blue footer.",
    footerHeight: 28,
    render(b, m) {
      b.rule({ color: BLUE, weight: 2.5, gap: 4 });
      infoBlock(b, m); b.space(2);
      b.text(m.title, { size: 14, bold: true, align: "center", gap: 3, color: BLUE });
      banner(b, m);
      grid(b, m.identity, { cols: 3, size: 8.5, labelW: 58, panel: { stroke: BLUE } });
      heading(b, "classic", "Patient Information");
      grid(b, m.patient, { cols: 2, panel: { stroke: BLUE } });
      heading(b, "classic", "Sample Information");
      grid(b, m.sample, { cols: 2, panel: { stroke: BLUE } });
      heading(b, "classic", `Test Results - ${m.test.name}`);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: BLUE, headerText: WHITE, sectionFill: LIGHT, sectionText: NAVY, rowLine: MID, border: MID } });
      notes(b, m); b.space(4); paragraph(b, m.approvalText); people(b, m, "classic");
    },
    footer: (m) => barFooter(m, { fill: BLUE }),
  },
  {
    id: "blue-modern", name: "Blue Modern",
    summary: "Clean and airy: caption-over-value fields without borders, accent headings, borderless table, hairline footer.",
    footerHeight: 24,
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
      grid(b, m.patient, { cols: 3, caption: true, size: 9.5 });
      heading(b, "modern", "Order and sample");
      grid(b, [...m.identity.filter(([k]) => k !== "Report no."), ...m.sample], { cols: 3, caption: true, size: 9.5 });
      heading(b, "modern", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: LIGHT, headerText: BLUE, sectionFill: WHITE, sectionText: BLUE, rowLine: [0.88, 0.9, 0.95] } });
      notes(b, m); b.space(4); paragraph(b, m.approvalText); people(b, m, "modern");
    },
    footer: (m) => lineFooter(m, { color: BLUE }),
  },
  {
    id: "blue-corporate", name: "Blue Corporate",
    summary: "Formal: strong navy bars, report identification strip, filled panels, zebra result table, boxed authorisation, navy footer.",
    footerHeight: 28,
    render(b, m) {
      b.rule({ color: NAVY, weight: 4, gap: 4 });
      infoBlock(b, m, { color: NAVY }); b.space(2);
      b.need(46);
      const c = b.canvas(); const y = b.pos(); const w = b.contentWidth;
      c.fillRect(b.margin, y - 22, w, 22, NAVY);
      c.text(m.title, { x: b.margin + 8, y: y - 15, size: 11, bold: true, color: WHITE });
      c.text(`Report ${m.reportRef}    |    ${m.statusLabel}`, { x: b.margin, y: y - 15, size: 8.5, bold: true, color: WHITE, align: "right", width: w - 8 });
      b.setPos(y - 28);
      banner(b, m, { showApproved: false });
      grid(b, m.identity, { cols: 3, size: 8.5, labelW: 58, panel: { fill: LIGHT } });
      heading(b, "corporate", "Patient information");
      grid(b, m.patient, { cols: 2, panel: { fill: LIGHT } });
      heading(b, "corporate", "Sample information");
      grid(b, m.sample, { cols: 2, panel: { fill: LIGHT } });
      heading(b, "corporate", `Laboratory results - ${m.test.name}`);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: NAVY, headerText: WHITE, sectionFill: MID, sectionText: NAVY, zebra: FAINT, rowLine: MID, border: MID } });
      notes(b, m); b.space(4); paragraph(b, m.approvalText); people(b, m, "corporate");
    },
    footer: (m) => barFooter(m, { fill: NAVY }),
  },
  {
    id: "blue-premium", name: "Blue Premium",
    summary: "Elegant: double navy/blue rule, centred title and headings, accent-bar panels, subtle banding, centred footer.",
    footerHeight: 28,
    render(b, m) {
      b.rule({ color: NAVY, weight: 2.2, gap: 3 }); b.rule({ color: MID, weight: 0.6, gap: 1 });
      infoBlock(b, m, { color: NAVY }); b.space(4);
      b.text(m.title, { size: 15, bold: true, align: "center", gap: 1, color: NAVY });
      b.text(`${m.reportRef}   |   ${m.statusLabel}`, { size: 8.5, align: "center", gap: 3, color: m.approved ? GREY : RED });
      if (m.corrected) b.text(m.corrected, { size: 9, bold: true, align: "center", gap: 3 });
      if (!m.approved) b.text("Manual approval is not recorded. Not for clinical use.", { size: 9, bold: true, align: "center", gap: 3, color: RED });
      b.space(4);
      heading(b, "premium", "Patient");
      grid(b, m.patient, { cols: 2, panel: { stroke: MID, accent: NAVY }, size: 9.5 });
      heading(b, "premium", "Order and sample");
      grid(b, [...m.identity.filter(([k]) => k !== "Report no."), ...m.sample], { cols: 2, panel: { stroke: MID, accent: BLUE }, size: 9 });
      heading(b, "premium", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m), style: { headerFill: LIGHT, headerText: NAVY, sectionFill: FAINT, sectionText: BLUE, zebra: FAINT, rowLine: MID } });
      notes(b, m); b.space(4); paragraph(b, m.approvalText, { align: "center" }); people(b, m, "premium");
    },
    footer: (m) => lineFooter(m, { color: NAVY, centered: true, double: true }),
  },
  {
    id: "blue-clinical", name: "Blue Clinical",
    summary: "Information-dense: one compact information block, small type, tinted flagged rows, slim blue footer.",
    footerHeight: 28,
    render(b, m) {
      b.rule({ color: BLUE, weight: 1.2, gap: 3 });
      infoBlock(b, m); b.space(1);
      const c = b.canvas(); const y = b.pos();
      c.text(m.title, { x: b.margin, y: y - 11, size: 11, bold: true, color: NAVY });
      c.text(m.statusLabel, { x: b.margin, y: y - 11, size: 8.5, bold: true, color: m.approved ? BLUE : RED, align: "right", width: b.contentWidth });
      b.setPos(y - 17);
      if (m.corrected) b.text(m.corrected, { size: 8.5, bold: true, gap: 2 });
      if (!m.approved) b.text("Manual approval is not recorded. Not for clinical use.", { size: 8.5, bold: true, gap: 2, color: RED });
      grid(b, [...m.patient, ["Report no.", m.reportRef], ...m.identity.filter(([k]) => k !== "Report no."), ...m.sample], { cols: 4, size: 8, labelW: 0, caption: true, panel: { fill: LIGHT }, pad: 4, gap: 6, labelColor: NAVY });
      heading(b, "clinical", m.test.name);
      b.table({ columns: COLUMNS, rows: tableRows(m, { tint: true }), size: 8.5, style: { headerFill: MID, headerText: NAVY, sectionFill: LIGHT, sectionText: NAVY, rowLine: [0.88, 0.9, 0.95], pad: 3 } });
      notes(b, m); b.space(2); paragraph(b, m.approvalText, { size: 8 }); people(b, m, "clinical");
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
