/**
 * @module LM/Reports/PdfMerge
 *
 * Joins stored laboratory report PDFs into one file, for the patient whose order has several tests.
 *
 * Only for files written by ./pdfWriter.js (the only writer of stored reports): numbered objects, one classic
 * cross-reference table, one page tree. Every page, its drawing instructions and its images are copied byte for byte; only
 * object numbers in the object dictionaries change, so each report looks exactly as issued and keeps its own page numbers.
 * Anything that does not have that shape is refused (never guessed at).
 */
const { LmError } = require("../common/errors");
const { pdfString, toWinAnsi } = require("./pdfWriter");

const refuse = (why) => new LmError("LMS_PDF_MERGE", `A stored report could not be combined (${why}).`, 500);

/** Objects of one writer file, located through its cross-reference table (never by searching: image bytes may contain anything). */
const parse = (buffer) => {
  const text = buffer.toString("latin1");
  const tail = /startxref\n(\d+)\n%%EOF\n?$/.exec(text);
  if (!text.startsWith("%PDF-") || !tail) throw refuse("not a complete PDF");
  const xrefAt = Number(tail[1]);
  const table = /^xref\n0 (\d+)\n/.exec(text.slice(xrefAt, xrefAt + 40));
  if (!table) throw refuse("no cross-reference table");
  const count = Number(table[1]);
  const first = xrefAt + table[0].length;
  const offsets = [];
  for (let i = 1; i < count; i += 1) {
    const entry = /^(\d{10}) 00000 n /.exec(text.slice(first + i * 20, first + i * 20 + 20));
    if (!entry) throw refuse("unexpected cross-reference entry");
    offsets.push({ id: i, at: Number(entry[1]) });
  }
  const sorted = [...offsets].sort((a, b) => a.at - b.at);
  const objects = new Map();
  sorted.forEach((o, k) => {
    const end = k + 1 < sorted.length ? sorted[k + 1].at : xrefAt;
    const chunk = text.slice(o.at, end);
    const head = `${o.id} 0 obj\n`;
    if (!chunk.startsWith(head) || !chunk.endsWith("\nendobj\n")) throw refuse("unexpected object layout");
    const body = chunk.slice(head.length, chunk.length - "\nendobj\n".length);
    const cut = body.indexOf("\nstream\n");
    objects.set(o.id, { dict: cut < 0 ? body : body.slice(0, cut), stream: cut < 0 ? "" : body.slice(cut) });
  });
  const trailer = text.slice(first + count * 20);
  const root = /\/Root (\d+) 0 R/.exec(trailer);
  const info = /\/Info (\d+) 0 R/.exec(trailer);
  const catalog = root && objects.get(Number(root[1]));
  const pagesRef = catalog && /\/Pages (\d+) 0 R/.exec(catalog.dict);
  const pages = pagesRef && objects.get(Number(pagesRef[1]));
  const kids = pages && /\/Kids \[([^\]]*)\]/.exec(pages.dict);
  if (!kids) throw refuse("no page tree");
  return {
    objects,
    kids: [...kids[1].matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1])),
    rootId: Number(root[1]), pagesId: Number(pagesRef[1]), infoId: info ? Number(info[1]) : 0,
  };
};

const mergePdfs = (buffers, { title = "Laboratory reports" } = {}) => {
  if (!Array.isArray(buffers) || !buffers.length) throw refuse("nothing to combine");
  const out = ["", ""];                        // 1: catalog, 2: page tree (written at the end)
  const add = (body) => { out.push(body); return out.length; };
  const kids = [];
  for (const buffer of buffers) {
    const doc = parse(buffer);
    const numbers = new Map([[doc.pagesId, 2]]);
    const kept = [...doc.objects.keys()].filter((id) => id !== doc.rootId && id !== doc.pagesId && id !== doc.infoId).sort((a, b) => a - b);
    kept.forEach((id) => numbers.set(id, add("")));
    for (const id of kept) {
      const o = doc.objects.get(id);
      const dict = o.dict.replace(/\b(\d+) 0 R\b/g, (whole, n) => {
        const to = numbers.get(Number(n));
        if (!to) throw refuse("a missing object");
        return `${to} 0 R`;
      });
      out[numbers.get(id) - 1] = `${dict}${o.stream}`;
    }
    for (const id of doc.kids) {
      if (!numbers.has(id)) throw refuse("a missing page");
      kids.push(numbers.get(id));
    }
  }
  const info = add(`<< /Title ${pdfString(toWinAnsi(title).text)} /Producer (HRMS Laboratory Module) >>`);
  out[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  out[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] >>`;

  let text = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [];
  out.forEach((body, i) => { offsets.push(text.length); text += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = text.length;
  text += `xref\n0 ${out.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${out.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { buffer: Buffer.from(text, "latin1"), pages: kids.length };
};

module.exports = { mergePdfs, parse };
