/**
 * @module LM/Reports/PdfWriter
 *
 * A small, dependency-free PDF 1.4 writer for laboratory reports: A4 pages, the standard Helvetica and
 * Helvetica-Bold fonts (built into every PDF viewer, so nothing is embedded), text, rules, shaded header rows,
 * key/value blocks and tables with word wrapping and automatic page breaks. Every page gets a footer with the page
 * number ("Page x of y").
 *
 * Why not a browser engine: the report is built on the SERVER from the stored result version, so a client cannot
 * alter it, and no extra dependency or browser is needed. Output is deterministic for the same input.
 *
 * Characters: the standard fonts use WinAnsi (Latin-1 range). Characters outside it are written as "?" and the
 * builder reports how many (`unsupported`) so the caller can warn the technician. Control characters are dropped.
 */

const A4 = { width: 595.28, height: 841.89 };

// Helvetica advance widths (1/1000 em) for ASCII 32..126; other Latin-1 characters use 556.
const W_REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

/** Replace what the standard fonts cannot show. Returns { text, unsupported }. */
const toWinAnsi = (input) => {
  let unsupported = 0; let out = "";
  for (const ch of String(input === undefined || input === null ? "" : input)) {
    const c = ch.codePointAt(0);
    if (c === 9) { out += " "; continue; }
    if (c < 32 || c === 127 || (c >= 128 && c < 160)) continue;      // control characters
    if (c > 255) { out += "?"; unsupported += 1; continue; }
    out += ch;
  }
  return { text: out, unsupported };
};

const widthOf = (text, size, bold) => {
  const table = bold ? W_BOLD : W_REGULAR;
  let w = 0;
  for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); w += c >= 32 && c <= 126 ? table[c - 32] : 556; }
  return (w * size) / 1000;
};

/** Escape for a PDF literal string; non-ASCII becomes an octal escape (WinAnsi byte). */
const pdfString = (text) => {
  let s = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 40 || c === 41 || c === 92) s += `\\${text[i]}`;
    else if (c < 32 || c > 126) s += `\\${c.toString(8).padStart(3, "0")}`;
    else s += text[i];
  }
  return `(${s})`;
};

const wrap = (text, maxWidth, size, bold) => {
  const lines = [];
  for (const para of String(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (widthOf(candidate, size, bold) <= maxWidth) { line = candidate; continue; }
      if (line) { lines.push(line); line = ""; }
      let rest = word;                                                  // a word longer than the column: break it
      while (widthOf(rest, size, bold) > maxWidth && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && widthOf(rest.slice(0, n), size, bold) > maxWidth) n -= 1;
        lines.push(rest.slice(0, n)); rest = rest.slice(n);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines.length ? lines : [""];
};

const num = (n) => (Math.round(n * 100) / 100).toString();

/** Read the pixel size and colour components of a baseline/progressive JPEG (needed to embed it unchanged). */
const jpegInfo = (buf) => {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) throw new Error("Not a JPEG image.");
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i += 1; continue; }
    const m = buf[i + 1];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), components: buf[i + 9] };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new Error("JPEG size not found.");
};

const rgb = (c) => (Array.isArray(c) ? c.map((v) => num(v)).join(" ") : "0 0 0");

const createPdfBuilder = ({ title = "Report", footer = "", subject = "", createdAt = new Date(0), margin = 42, footerHeight = 22, drawFooter = null, pageHeader = null } = {}) => {
  const pageW = A4.width; const pageH = A4.height;
  const bottom = margin + footerHeight;                                 // room for the footer
  const pages = [[]];
  let y = pageH - margin;                                               // PDF y of the next baseline area (top of free space)
  let unsupported = 0;
  const clean = (t) => { const r = toWinAnsi(t); unsupported += r.unsupported; return r.text; };
  const cur = () => pages[pages.length - 1];
  const images = [];                                                      // embedded JPEGs: { buffer, width, height, components }
  let header = pageHeader;
  const newPage = () => { pages.push([]); y = pageH - margin; if (header) header(); };
  const need = (h) => { if (y - h < bottom) newPage(); };
  const contentW = pageW - 2 * margin;

  const put = (text, x, baseline, size, bold, color) => cur().push(`${color ? `${rgb(color)} rg ` : ""}BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(baseline)} Td ${pdfString(text)} Tj ET${color ? " 0 g" : ""}`);

  /** Absolute drawing on a given page (PDF coordinates, origin bottom-left). Used by headers, footers and layouts. */
  const canvasFor = (ops) => ({
    fillRect: (x, yy, w, h, fill, stroke, weight = 0.6) => ops.push(`${fill ? `${rgb(fill)} rg ` : ""}${stroke ? `${rgb(stroke)} RG ${num(weight)} w ` : ""}${num(x)} ${num(yy)} ${num(w)} ${num(h)} re ${fill && stroke ? "B" : fill ? "f" : "S"} 0 g 0 G`),
    /** Many [x, y, w, h] rectangles filled in one operation (the squares of a QR code). */
    fillRects: (rects, color = [0, 0, 0]) => { if (rects.length) ops.push(`${rgb(color)} rg ${rects.map((r) => `${r.map(num).join(" ")} re`).join(" ")} f 0 g`); },
    line: (x1, y1, x2, y2, color = [0.6, 0.6, 0.6], weight = 0.6) => ops.push(`${rgb(color)} RG ${num(weight)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S 0 G`),
    text: (t, { x, y: yy, size = 9, bold = false, color = null, align = "left", width = 0 } = {}) => {
      const c = clean(t); const w = widthOf(c, size, bold);
      const px = align === "center" ? x + (width - w) / 2 : align === "right" ? x + width - w : x;
      ops.push(`${color ? `${rgb(color)} rg ` : ""}BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(px)} ${num(yy)} Td ${pdfString(c)} Tj ET${color ? " 0 g" : ""}`);
      return w;
    },
    /** Text centred on (cx, cy) and rotated by `deg` degrees (used for the DEMO watermark). */
    rotatedText: (t, { cx, cy, size = 60, bold = true, color = [0.88, 0.88, 0.88], deg = 45 } = {}) => {
      const c = clean(t); const w = widthOf(c, size, bold); const r = (deg * Math.PI) / 180;
      ops.push(`q ${num(Math.cos(r))} ${num(Math.sin(r))} ${num(-Math.sin(r))} ${num(Math.cos(r))} ${num(cx)} ${num(cy)} cm ${rgb(color)} rg BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(-w / 2)} ${num(-size / 3)} Td ${pdfString(c)} Tj ET Q`);
    },
    image: (id, x, yy, w, h) => ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(yy)} cm /Im${id} Do Q`),
  });
  const canvas = () => canvasFor(cur());
  /** Register a JPEG once; draw it with canvas().image(id, x, y, w, h). The bytes are embedded unchanged (no re-encoding). */
  const addImage = (buffer) => { const info = jpegInfo(buffer); images.push({ buffer, ...info }); return { id: images.length, ...info }; };
  const setPageHeader = (fn) => { header = fn; if (fn) fn(); };
  const pos = () => y;
  const setPos = (v) => { y = v; };

  const text = (t, { size = 10, bold = false, align = "left", gap = 2, width = contentW, x0 = margin, color = null } = {}) => {
    const lead = size * 1.25;
    for (const line of wrap(clean(t), width, size, bold)) {
      need(lead);
      const w = widthOf(line, size, bold);
      const x = align === "center" ? x0 + (width - w) / 2 : align === "right" ? x0 + width - w : x0;
      put(line, x, y - size, size, bold, color);
      y -= lead;
    }
    y -= gap;
  };

  const rule = ({ gray = 0.6, weight = 0.6, gap = 6, color = null } = {}) => {
    need(gap * 2);
    y -= gap;
    cur().push(`${color ? rgb(color) : `${num(gray)} ${num(gray)} ${num(gray)}`} RG ${num(weight)} w ${num(margin)} ${num(y)} m ${num(pageW - margin)} ${num(y)} l S 0 G`);
    y -= gap;
  };
  const space = (h = 6) => { y -= h; };

  /** Label/value pairs in `columns` columns. */
  const keyValues = (pairs, { columns = 2, size = 9.5 } = {}) => {
    const colW = contentW / columns; const labelW = 78;
    for (let i = 0; i < pairs.length; i += columns) {
      const row = pairs.slice(i, i + columns).map(([k, v]) => ({ k: clean(k), lines: wrap(clean(v === undefined || v === null || v === "" ? "-" : v), colW - labelW - 6, size, false) }));
      const h = Math.max(...row.map((c) => c.lines.length)) * size * 1.3;
      need(h + 2);
      row.forEach((c, j) => {
        const x = margin + j * colW;
        put(`${c.k}:`, x, y - size, size, true);
        c.lines.forEach((l, n) => put(l, x + labelW, y - size - n * size * 1.3, size, false));
      });
      y -= h + 2;
    }
  };

  /**
   * columns: [{ title, width (fraction of the page width, all sum to 1), align }]
   * rows: arrays of cell text, or { section: "Title" } for a full-width section row, or { cells, bold, fill }.
   * A cell is text or { text, bold, color }.
   * style: { headerFill, headerText, sectionFill, sectionText, zebra, rowLine, border, size, pad }
   */
  const table = ({ columns, rows, size = 9, style = {} }) => {
    const st = { headerFill: [0.9, 0.9, 0.9], headerText: null, sectionFill: [0.96, 0.96, 0.96], sectionText: null, zebra: null, rowLine: [0.85, 0.85, 0.85], border: null, pad: 4, ...style };
    const widths = columns.map((c) => c.width * contentW);
    const pad = st.pad; const lead = size * 1.25;
    const drawHeader = () => {
      const h = lead + 6; need(h + lead * 2);
      cur().push(`${rgb(st.headerFill)} rg ${num(margin)} ${num(y - h)} ${num(contentW)} ${num(h)} re f 0 g`);
      let x = margin;
      columns.forEach((c, i) => {
        const t = clean(c.title); const w = widthOf(t, size, true);
        put(t, c.align === "right" ? x + widths[i] - pad - w : x + pad, y - 4 - size, size, true, st.headerText);
        x += widths[i];
      });
      y -= h;
    };
    drawHeader();
    let n = 0;
    for (const row of rows) {
      if (row.section !== undefined) {
        const h = lead + 6; need(h + lead * 2);
        cur().push(`${rgb(st.sectionFill)} rg ${num(margin)} ${num(y - h)} ${num(contentW)} ${num(h)} re f 0 g`);
        put(clean(row.section), margin + pad, y - 4 - size, size, true, st.sectionText);
        y -= h; n = 0; continue;
      }
      const raw = row.cells || row;
      const cells = raw.map((c) => (c && typeof c === "object" ? c : { text: c })).map((c) => ({ ...c, text: clean(c.text === undefined || c.text === null || c.text === "" ? "-" : c.text) }));
      const wrapped = cells.map((c, i) => wrap(c.text, widths[i] - 2 * pad, size, !!(c.bold || row.bold)));
      const h = Math.max(...wrapped.map((l) => l.length)) * lead + 6;
      if (y - h < bottom) { newPage(); drawHeader(); }
      const fill = row.fill || (st.zebra && n % 2 === 1 ? st.zebra : null);
      if (fill) cur().push(`${rgb(fill)} rg ${num(margin)} ${num(y - h)} ${num(contentW)} ${num(h)} re f 0 g`);
      let x = margin;
      wrapped.forEach((lines, i) => {
        const bold = !!(cells[i].bold || row.bold);
        lines.forEach((l, k) => {
          const w = widthOf(l, size, bold);
          const tx = columns[i].align === "right" ? x + widths[i] - pad - w : x + pad;
          put(l, tx, y - 4 - size - k * lead, size, bold, cells[i].color || null);
        });
        x += widths[i];
      });
      y -= h; n += 1;
      if (st.rowLine) cur().push(`${rgb(st.rowLine)} RG 0.4 w ${num(margin)} ${num(y)} m ${num(pageW - margin)} ${num(y)} l S 0 G`);
      if (st.border) { let bx = margin; cur().push(`${rgb(st.border)} RG 0.4 w`); for (let i = 0; i <= widths.length; i += 1) { cur().push(`${num(bx)} ${num(y)} m ${num(bx)} ${num(y + h)} l S`); bx += widths[i] || 0; } cur().push("0 G"); }
    }
    y -= 4;
  };

  /** Assemble the file. */
  const finish = () => {
    const total = pages.length;
    pages.forEach((ops, i) => {
      if (drawFooter) { drawFooter(canvasFor(ops), { page: i + 1, total, margin, pageW, pageH, contentW }); return; }
      const f = footer ? clean(footer) : "";
      const label = `Page ${i + 1} of ${total}`;
      ops.push(`0.6 G 0.5 w ${num(margin)} ${num(margin + 14)} m ${num(pageW - margin)} ${num(margin + 14)} l S 0 G`);
      if (f) ops.push(`BT /F1 8 Tf ${num(margin)} ${num(margin)} Td ${pdfString(wrap(f, contentW - 90, 8, false)[0])} Tj ET`);
      ops.push(`BT /F1 8 Tf ${num(pageW - margin - widthOf(label, 8, false))} ${num(margin)} Td ${pdfString(label)} Tj ET`);
    });

    const objects = [];                                                 // index 0 -> object 1
    const add = (body) => { objects.push(body); return objects.length; };
    const catalog = add("");                                            // 1: patched below
    const pagesObj = add("");                                           // 2
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const ts = (d) => `D:${new Date(d).toISOString().replace(/[-:T]/g, "").slice(0, 14)}Z`;
    const info = add(`<< /Title ${pdfString(clean(title))} /Subject ${pdfString(clean(subject))} /Producer (HRMS Laboratory Module) /CreationDate (${ts(createdAt)}) >>`);
    const imgObjs = images.map((im) => add(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${im.components === 1 ? "/DeviceGray" : im.components === 4 ? "/DeviceCMYK" : "/DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.buffer.length} >>
stream
${im.buffer.toString("latin1")}
endstream`));
    const xobjects = imgObjs.length ? ` /XObject << ${imgObjs.map((o, k) => `/Im${k + 1} ${o} 0 R`).join(" ")} >>` : "";
    const kids = [];
    for (const ops of pages) {
      const stream = ops.join("\n");
      const content = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${num(pageW)} ${num(pageH)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >>${xobjects} >> /Contents ${content} 0 R >>`));
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`;

    let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets = [];
    objects.forEach((body, i) => { offsets.push(Buffer.byteLength(out, "latin1")); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = Buffer.byteLength(out, "latin1");
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return { buffer: Buffer.from(out, "latin1"), pages: total, unsupported };
  };

  return { text, rule, space, keyValues, table, finish, contentWidth: contentW, canvas, addImage, setPageHeader, pos, setPos, margin, pageW, pageH, bottom, need, clean, wrap };
};

module.exports = { createPdfBuilder, jpegInfo, toWinAnsi, widthOf, wrap, pdfString, A4 };
