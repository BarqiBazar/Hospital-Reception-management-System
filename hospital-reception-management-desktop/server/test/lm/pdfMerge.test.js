const { test } = require("node:test");
const assert = require("node:assert");
const { createPdfBuilder } = require("../../lm/reports/pdfWriter");
const { mergePdfs, parse } = require("../../lm/reports/pdfMerge");

// A "JPEG" whose bytes deliberately look like PDF structure: the merger must find objects by offset, never by searching.
const IMAGE = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  Buffer.from("\nendobj\n7 0 obj\n<< 1 0 R >>\nstream\nxref\n", "latin1"),
  Buffer.from([0x00, 0xe2, 0xff, 0xd9]),
]);

const make = (name, rows, { image = false } = {}) => {
  const pdf = createPdfBuilder({ title: `${name} 1 0 R`, footer: name });
  if (image) { const im = pdf.addImage(IMAGE); pdf.canvas().image(im.id, 40, 700, 60, 40); }
  pdf.text(`${name} refers to object 2 0 R in its text`);
  for (let i = 0; i < rows; i += 1) pdf.text(`${name} line ${i}`);
  return pdf.finish();
};

const contents = (buffer) => {
  const d = parse(buffer);
  return d.kids.map((id) => {
    const dict = d.objects.get(id).dict;
    assert.match(dict, /\/Type \/Page /);
    assert.match(dict, new RegExp(`/Parent ${d.pagesId} 0 R`));
    for (const m of dict.matchAll(/(\d+) 0 R/g)) assert.ok(d.objects.has(Number(m[1])), "every reference resolves");
    return d.objects.get(Number(/\/Contents (\d+) 0 R/.exec(dict)[1])).stream;
  });
};

test("several reports become one document: every page and image is copied byte for byte, in order", () => {
  const a = make("ALPHA", 5, { image: true });
  const b = make("BETA", 90);                       // more than one page
  const c = make("GAMMA", 2, { image: true });
  assert.ok(b.pages > 1);
  const merged = mergePdfs([a.buffer, b.buffer, c.buffer], { title: "All" });
  assert.equal(merged.pages, a.pages + b.pages + c.pages);
  assert.deepEqual(contents(merged.buffer), [...contents(a.buffer), ...contents(b.buffer), ...contents(c.buffer)]);

  const d = parse(merged.buffer);                    // offsets and the cross-reference table are valid
  const images = [...d.objects.values()].filter((o) => o.dict.includes("/Subtype /Image"));
  assert.equal(images.length, 2);
  for (const im of images) assert.ok(Buffer.from(im.stream, "latin1").includes(IMAGE), "image bytes unchanged");
  // A page that uses an image points at an image object of its own report.
  const first = d.objects.get(d.kids[0]).dict;
  const ref = Number(/\/Im1 (\d+) 0 R/.exec(first)[1]);
  assert.ok(d.objects.get(ref).dict.includes("/Subtype /Image"));
});

test("anything that is not a complete file from our writer is refused, never guessed at", () => {
  const good = make("ALPHA", 1).buffer;
  for (const bad of [Buffer.from("not a pdf"), good.subarray(0, good.length - 20), Buffer.concat([Buffer.from("%PDF-1.4\n"), good])]) {
    assert.throws(() => mergePdfs([good, bad]), (e) => e.code === "LMS_PDF_MERGE");
  }
  assert.throws(() => mergePdfs([]), (e) => e.code === "LMS_PDF_MERGE");
});
