const { test } = require("node:test");
const assert = require("node:assert");
const { createPdfBuilder, toWinAnsi, widthOf, wrap, pdfString } = require("../../lm/reports/pdfWriter");
const { buildReportPdf } = require("../../lm/reports/reportPdf");
const { pdfText } = require("./phase5Env");

/** Structural validation of the produced file: header, xref offsets, trailer, page count. */
const validate = (buf) => {
  const s = buf.toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4\n"), "header");
  assert.ok(s.endsWith("%%EOF\n"), "end marker");
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
  assert.ok(s.slice(startxref).startsWith("xref\n"), "startxref points at the xref table");
  const m = /xref\n0 (\d+)\n/.exec(s.slice(startxref));
  const count = Number(m[1]);
  const table = s.slice(startxref + m[0].length).split("\n").slice(0, count);
  assert.equal(table[0], "0000000000 65535 f ", "free entry");
  for (let i = 1; i < count; i += 1) {
    const off = Number(table[i].slice(0, 10));
    assert.ok(s.slice(off).startsWith(`${i} 0 obj\n`), `object ${i} sits at offset ${off}`);
  }
  assert.match(s, new RegExp(`/Size ${count}`));
  const pages = (s.match(/\/Type \/Page /g) || []).length;
  assert.equal(Number(/\/Type \/Pages \/Count (\d+)/.exec(s)[1]), pages, "page count matches");
  // every stream's /Length is exact
  for (const sm of s.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)) assert.equal(Buffer.byteLength(sm[2], "latin1"), Number(sm[1]), "stream length");
  return { pages, count };
};

test("a small document is a structurally valid PDF 1.4 with exact xref offsets and stream lengths", () => {
  const b = createPdfBuilder({ title: "T", footer: "Foot", createdAt: new Date("2026-11-12T09:00:00Z") });
  b.text("Hello", { size: 14, bold: true });
  b.keyValues([["A", "1"], ["B", "2"]]);
  b.table({ columns: [{ title: "X", width: 0.5 }, { title: "Y", width: 0.5 }], rows: [["a", "b"], { section: "Sec" }, ["c", "d"]] });
  const out = b.finish();
  const v = validate(out.buffer);
  assert.equal(v.pages, 1); assert.equal(out.pages, 1); assert.equal(out.unsupported, 0);
  const t = pdfText(out.buffer);
  for (const want of ["Hello", "A:", "1", "Sec", "Foot", "Page 1 of 1"]) assert.ok(t.includes(want), `text ${want}`);
  assert.match(out.buffer.toString("latin1"), /\/CreationDate \(D:20261112090000Z\)/);
});

test("output is deterministic for the same input", () => {
  const make = () => { const b = createPdfBuilder({ title: "T", createdAt: new Date("2026-01-01T00:00:00Z") }); b.text("same"); return b.finish().buffer; };
  assert.ok(make().equals(make()));
});

test("long content flows onto more pages, each with its own 'Page x of y' footer, and the file stays valid", () => {
  const b = createPdfBuilder({ title: "Long" });
  for (let i = 0; i < 120; i += 1) b.text(`Line number ${i}`);
  const out = b.finish();
  const v = validate(out.buffer);
  assert.ok(v.pages >= 3, `pages=${v.pages}`);
  const t = pdfText(out.buffer);
  for (let i = 1; i <= v.pages; i += 1) assert.ok(t.includes(`Page ${i} of ${v.pages}`), `footer ${i}`);
  assert.ok(t.includes("Line number 0") && t.includes("Line number 119"));
});

test("table rows are never split across a page break; the header repeats on each page", () => {
  const b = createPdfBuilder({ title: "Tbl" });
  b.table({ columns: [{ title: "Head", width: 1 }], rows: Array.from({ length: 150 }, (_, i) => [`row ${i}`]) });
  const out = b.finish();
  const v = validate(out.buffer);
  const t = pdfText(out.buffer);
  assert.equal(t.filter((x) => x === "Head").length, v.pages, "one header per page");
  assert.equal(t.filter((x) => /^row \d+$/.test(x)).length, 150, "every row drawn exactly once");
});

test("special characters are escaped, Latin-1 is kept as WinAnsi bytes, other scripts become '?' and are counted", () => {
  assert.equal(pdfString("a(b)c\\d"), "(a\\(b\\)c\\\\d)");
  assert.deepEqual(toWinAnsi("café ال x"), { text: "café ?? x", unsupported: 2 });
  assert.equal(toWinAnsi("a\u0000b\u0007c").text, "abc", "control characters dropped");
  assert.equal(toWinAnsi("tab\there").text, "tab here");
  const b = createPdfBuilder({ title: "x" });
  b.text("Name: Zöe (ا)");
  const out = b.finish();
  assert.equal(out.unsupported, 1);
  validate(out.buffer);
  assert.ok(pdfText(out.buffer).some((l) => l === "Name: Zöe (?)"));
});

test("text injection is impossible: parentheses and backslashes in data cannot end a string or add operators", () => {
  const b = createPdfBuilder({ title: "inj" });
  b.text(") Tj ET 0 0 m 999 999 l S BT (");
  const out = b.finish();
  validate(out.buffer);
  assert.ok(pdfText(out.buffer).includes(") Tj ET 0 0 m 999 999 l S BT ("), "the hostile text is just text");
  assert.ok(!/999 999 l S/.test(out.buffer.toString("latin1").replace(/\(.*\) Tj/g, "")), "no drawing operator came from data");
});

test("wrapping respects the width, keeps words, breaks over-long words and honours line breaks", () => {
  const lines = wrap("one two three four five six seven eight nine ten", 60, 10, false);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(widthOf(l, 10, false) <= 60 + 0.01, l);
  assert.equal(lines.join(" "), "one two three four five six seven eight nine ten");
  const long = wrap("W".repeat(80), 50, 10, true);
  assert.ok(long.length > 1); assert.equal(long.join(""), "W".repeat(80));
  assert.deepEqual(wrap("a\nb", 100, 10, false), ["a", "b"]);
  assert.ok(widthOf("WWW", 10, true) > widthOf("iii", 10, true));
});

test("the report layout shows patient, test, parameters, units, ranges and the neutral outside-range note; no prices", () => {
  const sections = [{ code: "S", title: "Section", fields: [{ code: "D", label: "Dec", type: "decimal", required: true }, { code: "PN", label: "Pos", type: "posneg" }, { code: "MS", label: "Multi", type: "multiselect" }] }];
  const out = buildReportPdf({
    settings: { hospitalName: "Test Hospital", labName: "Test Lab", address: "Test Street", footerNote: "Test footer" },
    order: { orderNumber: "R-1001", token: 7, deskName: "Laboratory", orderedAt: "2026-11-12T08:00:00.000Z", patient: { name: "Pat Ient", patientRef: "P-000001" } },
    basis: { age: 40, gender: "male" }, test: { name: "Lab TA", code: "TA" }, sections,
    fieldConfig: { D: { unit: "u", label: "Decimal" }, PN: {}, MS: {} },
    version: { version: 1, submittedAt: "2026-11-12T09:30:00.000Z", sampleIds: ["L-261112-0001"], values: { D: "9.00", PN: "negative", MS: ["x", "y"] }, evaluations: [{ fieldCode: "D", outcome: "above", range: "male, 18-up y: 3 - 4" }] },
    approval: { at: "2026-11-12T10:00:00.000Z", by: { name: "Tech One" } }, reportRef: "RPT-R-1001-1-1", generatedAt: "2026-11-12T10:05:00.000Z",
  });
  validate(out.buffer);
  const t = pdfText(out.buffer).join("\n");
  for (const want of ["Test Hospital", "Test Lab", "Test Street", "LABORATORY REPORT", "Pat Ient", "P-000001", "40 years", "Male", "Lab TA", "Decimal", "9.00", "Negative", "x, y", "u", "male, 18-up y: 3 - 4", "H", "below the reference range", "not a diagnosis", "Powered by DoonKhav Technologies - 0316-9284259 - doonkhav.com", "RPT-R-1001-1-1"]) assert.ok(t.includes(want), `missing: ${want}`);
  // The "Order and sample" block and the approval / entry footer details are no longer printed (they stay in the database).
  for (const gone of ["Order and sample", "Order no", "Token", "7 (Laboratory)", "L-261112-0001", "Sample", "Collected", "Received", "Manual approval completed", "Result entered", "Tech One", "not a signature", "2026-11-12", "UTC"]) assert.ok(!t.includes(gone), `must not be printed: ${gone}`);
  assert.ok(!t.split("RPT-R-1001-1-1").join("").includes("R-1001"), "the order number is only inside the report number");
  assert.ok(!/price|fee|amount|total/i.test(t), "no money words on a report");
  assert.ok(!/abnormal|critical|disease/i.test(t));
});

test("a corrected version says so, with the reason; version 1 does not", () => {
  const base = { settings: {}, order: { orderNumber: "R-1", token: null, orderedAt: "2026-11-12T08:00:00.000Z", patient: { name: "P" } }, basis: {}, test: { name: "T" }, sections: [{ code: "S", title: "T", fields: [{ code: "N", label: "N", type: "numeric" }] }], fieldConfig: {}, approval: { at: "2026-11-12T10:00:00.000Z", by: {} }, reportRef: "RPT-R-1-1-2", generatedAt: "2026-11-12T10:05:00.000Z" };
  const v1 = pdfText(buildReportPdf({ ...base, version: { version: 1, submittedAt: "2026-11-12T09:30:00.000Z", values: { N: "5" }, evaluations: [] } }).buffer).join("\n");
  const v2 = pdfText(buildReportPdf({ ...base, version: { version: 2, previousVersion: 1, reason: "typing mistake", submittedAt: "2026-11-12T09:40:00.000Z", values: { N: "6" }, evaluations: [] } }).buffer).join("\n");
  assert.ok(!/Corrected report/.test(v1));
  assert.ok(/Corrected report - version 2 replaces version 1/.test(v2) && /typing mistake/.test(v2));
});
