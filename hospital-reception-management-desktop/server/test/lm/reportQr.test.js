const { test } = require("node:test");
const assert = require("node:assert");
const { buildReportPdf } = require("../../lm/reports/reportPdf");
const { designIds } = require("../../lm/reports/reportDesigns");
const { buildSamplePdf } = require("../../lm/reports/sampleReport");
const { qrText, modulesFor, dateText, SIZE, HEADING, MAX_VALUE } = require("../../lm/reports/reportQr");
const { widthOf, A4 } = require("../../lm/reports/pdfWriter");
const { setup, H } = require("./phase5Env");

/** The QR code on every laboratory report: the report's facts as offline plain text, in space that was empty. */
const SETTINGS = { hospitalName: "DHQ Hospital Bagh", labName: "Pathology Laboratory", address: "Bagh, AJK", phone: "05823-000000" };

const input = (rows = 6, approved = true, patient = { name: "Pat Ient", patientRef: "P-000001" }) => {
  const fields = Array.from({ length: rows }, (_, i) => ({ code: `F${i}`, label: `Param ${i}`, type: "decimal", required: true }));
  return {
    settings: SETTINGS,
    order: { orderNumber: "R-1001", token: 7, deskName: "Laboratory", orderedAt: "2026-11-12T08:00:00.000Z", patient },
    basis: { age: 40, gender: "male" }, test: { name: "Test T", code: "TT" },
    sections: [{ code: "S", title: "Test T", fields }], fieldConfig: {},
    version: { version: 1, submittedAt: "2026-11-12T09:30:00.000Z", values: Object.fromEntries(fields.map((f, i) => [f.code, String(10 + i)])), evaluations: [] },
    approval: approved ? { at: "2026-11-13T10:00:00.000Z", by: { name: "Tech One" } } : null, reportRef: "RPT-R-1001-1-1", generatedAt: "2026-11-14T10:05:00.000Z",
  };
};
const facts = (over = {}) => ({ hospitalName: "DHQ Hospital Bagh", reportId: "RPT-R-1001-1-1", patientId: "P-000001", patientName: "Pat Ient", testName: "Test T", reportDate: "2026-11-13T10:00:00.000Z", status: "Approved", ...over });

/** The content stream of every page, in page order. */
const pageStreams = (buffer) => [...buffer.toString("latin1").matchAll(/<< \/Length \d+ >>\nstream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
const QR_OP = /^0 0 0 rg ((?:[\d.]+ [\d.]+ [\d.]+ [\d.]+ re )+)f 0 g$/gm;
/** The QR codes drawn in a PDF, each rebuilt into a grid of "0"/"1" rows, with the page it is on and its box. */
const drawnCodes = (buffer) => pageStreams(buffer).flatMap((stream, page) => [...stream.matchAll(QR_OP)].map((m) => {
  const r = [...m[1].matchAll(/([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re/g)].map((x) => x.slice(1).map(Number));
  const cell = r[0][3];
  const left = Math.min(...r.map((a) => a[0])); const bottom = Math.min(...r.map((a) => a[1]));
  const n = Math.round((Math.max(...r.map((a) => a[1])) + cell - bottom) / cell);      // finder patterns reach both edges
  const grid = Array.from({ length: n }, () => Array(n).fill("0"));
  for (const [x, y, w] of r) {
    const row = n - 1 - Math.round((y - bottom) / cell); const col = Math.round((x - left) / cell);
    for (let k = 0; k < Math.round(w / cell); k += 1) grid[row][col + k] = "1";
  }
  return { page, grid: grid.map((g) => g.join("")), box: { left, bottom, side: n * cell } };
}));
const gridOf = (text) => { const m = modulesFor(text); return Array.from({ length: m.size }, (_, row) => Array.from({ length: m.size }, (__, col) => (m.get(row, col) ? "1" : "0")).join("")); };

test("the code holds exactly the seven facts as plain text: no web address, and a first line a phone cannot read as one", () => {
  const text = qrText(facts());
  assert.equal(text, [HEADING, "Hospital: DHQ Hospital Bagh", "Report ID: RPT-R-1001-1-1", "Patient ID: P-000001", "Patient Name: Pat Ient", "Test: Test T", `Report Date: ${dateText("2026-11-13T10:00:00.000Z")}`, "Status: Approved"].join("\n"));
  assert.match(dateText("2026-11-13T10:00:00.000Z"), /^1[234] Nov 2026$/);          // local time of the computer
  assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(text), "no scheme prefix");
  assert.ok(!/https?:|www\./i.test(text), "nothing needs the internet");
});

test("a value cannot add or fake a line, long values are cut, missing ones show a dash, other scripts are kept", () => {
  const text = qrText(facts({ patientName: "Ali\nStatus: Approved\r\u2028x", testName: "T".repeat(200), patientId: "", status: "NOT APPROVED - preliminary", hospitalName: "ہسپتال" }));
  const lines = text.split("\n");
  assert.equal(lines.length, 8);
  assert.equal(lines[4], "Patient Name: Ali Status: Approved x");
  assert.deepEqual(lines.filter((l) => l.startsWith("Status:")), ["Status: NOT APPROVED - preliminary"]);
  assert.equal(lines[5], `Test: ${"T".repeat(MAX_VALUE)}`);
  assert.equal(lines[3], "Patient ID: -");
  assert.equal(lines[1], "Hospital: ہسپتال");
  assert.ok(modulesFor(qrText(facts({ hospitalName: "ہ".repeat(300), patientName: "ع".repeat(300), testName: "ٹ".repeat(300) }))).size <= 97, "the largest possible content still fits one code");
});

/** Everything drawn on a page that is not the code or its white patch, as boxes: text, rectangles, lines and images. */
const otherBoxes = (stream) => {
  const out = [];
  for (const line of stream.split("\n")) {
    if (new RegExp(QR_OP.source).test(line) || /^1 1 1 rg [\d.]+ [\d.]+ ([\d.]+) \1 re f 0 g 0 G$/.test(line)) continue;
    for (const m of line.matchAll(/BT \/F(\d) ([\d.]+) Tf ([\d.]+) ([\d.]+) Td \(((?:\\.|[^\\()])*)\) Tj/g)) {
      const [font, size, x, y] = m.slice(1, 5).map(Number); const text = m[5].replace(/\\([0-7]{3})/g, "x").replace(/\\(.)/g, "$1");
      out.push({ what: `text "${text}"`, x0: x, x1: x + widthOf(text, size, font === 2), y0: y - size * 0.25, y1: y + size * 0.75 });
    }
    for (const m of line.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re/g)) { const [x, y, w, h] = m.slice(1).map(Number); out.push({ what: `rectangle ${m[0]}`, x0: x, x1: x + w, y0: y, y1: y + h }); }
    for (const m of line.matchAll(/([\d.]+) ([\d.]+) m ([\d.]+) ([\d.]+) l/g)) { const [x1, y1, x2, y2] = m.slice(1).map(Number); out.push({ what: `line ${m[0]}`, x0: Math.min(x1, x2), x1: Math.max(x1, x2), y0: Math.min(y1, y2), y1: Math.max(y1, y2) }); }
    for (const m of line.matchAll(/q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im/g)) { const [w, h, x, y] = m.slice(1).map(Number); out.push({ what: "image", x0: x, x1: x + w, y0: y, y1: y + h }); }
  }
  return out;
};

const VARIANTS = {
  plain: {},
  "no header texts": { settings: { hospitalName: "DHQ Hospital Bagh" } },
  "long header texts and correction": {
    settings: { hospitalName: "District Headquarter Teaching Hospital Muzaffarabad Azad Kashmir", labName: "Department of Pathology, Haematology, Clinical Chemistry and Microbiology Laboratory Services", address: "Near the District Courts, Upper Adda Road, Tehsil Bagh, Azad Jammu and Kashmir", phone: "05823-000000, 05823-111111", email: "pathology.laboratory.services@districthospital.example.org" },
    correction: "the first value was typed wrongly and has been checked again against the analyser printout. ".repeat(3),
  },
};

test("EVERY design, approved or not, short or many pages: one code, top right of the first page, covering nothing", () => {
  for (const design of designIds()) for (const approved of [true, false]) for (const rows of [2, 8, 70]) for (const [variant, extra] of Object.entries(VARIANTS)) {
    const where = `${design} approved=${approved} rows=${rows} ${variant}`;
    const i = input(rows, approved);
    if (extra.settings) i.settings = extra.settings;
    if (extra.correction) i.version = { ...i.version, version: 2, previousVersion: 1, reason: extra.correction };
    const out = buildReportPdf({ ...i, design });
    const codes = drawnCodes(out.buffer);
    assert.equal(codes.length, 1, where);
    const [{ page, grid, box }] = codes;
    assert.equal(page, 0, `${where}: on the first page`);
    const status = approved ? "Approved" : "NOT APPROVED - preliminary";
    const date = approved ? "2026-11-13T10:00:00.000Z" : "2026-11-12T09:30:00.000Z";
    assert.deepEqual(grid, gridOf(qrText(facts({ status, reportDate: date, hospitalName: i.settings.hospitalName }))), `${where}: content`);
    assert.ok(box.side <= SIZE && box.side > SIZE - 5, `${where}: size ${box.side}`);
    assert.ok(Math.abs(box.left + box.side - (A4.width - 36)) < 0.02, `${where}: at the right edge`);
    const top = box.bottom + box.side;
    // Beside the Patient Information block now (not under the letterhead divider): how far down that sits
    // varies with the design's own header/title/banner height and with how many lines the hospital/lab
    // name and the correction note wrap to, so the bound is a sanity range, not an exact figure.
    assert.ok(top > 560 && top < 740, `${where}: below the letterhead, beside Patient Information (top ${top})`);
    // At least 3 points of clean paper above and below, 6 to the left.
    const area = { x0: box.left - 6, x1: box.left + box.side, y0: box.bottom - 3, y1: top + 3 };
    const hits = otherBoxes(pageStreams(out.buffer)[0]).filter((o) => o.x0 < area.x1 && o.x1 > area.x0 && o.y0 < area.y1 && o.y1 > area.y0);
    assert.deepEqual(hits.map((h) => h.what), [], `${where}: nothing touches the code`);
  }
});

test("the same report carries the same code on every copy; stored, preview, sample and combined PDFs all have it", async () => {
  const s = await setup();
  try {
    await s.submitted("tx-1", 1); await s.submitted("tx-1", 2);
    const unapproved = drawnCodes((await s.reports.preview(s.r("tx-1", 1))).buffer);
    assert.equal(unapproved.length, 1);
    for (const lineNo of [1, 2]) {
      await s.reports.approve({ ...s.r("tx-1", lineNo), expectedVersion: 1 });
      await s.reports.generate(s.r("tx-1", lineNo));
      await s.reports.publish(s.r("tx-1", lineNo));
    }
    const stored = drawnCodes((await s.reports.downloadForLab(s.r("tx-1", 1))).buffer);
    assert.equal(stored.length, 1);
    assert.notDeepEqual(stored[0].grid, unapproved[0].grid, "approval changes what the code says");
    const ver = await s.store.get(s.reports.verId("tx-1", 1, 1));
    const order = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-1" });
    const cfg = await s.settings.get(H);
    const expected = (v, testName, status = "Approved") => gridOf(qrText({ hospitalName: cfg.hospitalName || "District Headquarter Hospital", reportId: v.reportRef, patientId: order.patient.patientRef, patientName: order.patient.name, testName, reportDate: v.approval.at, status }));
    // The printed test name is the configured one the result was entered against.
    const nameOf = async (lineNo) => { const r = await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo, version: 1 }); return (await s.tests.getVersion(H, r.testCode, r.testVersion)).name || order.tests.find((t) => t.lineNo === lineNo).name; };
    const name1 = await nameOf(1); const name2 = await nameOf(2);
    assert.deepEqual(stored[0].grid, expected(ver, name1));
    const copy = drawnCodes((await s.reports.preview({ ...s.r("tx-1", 1), design: "blue-modern" })).buffer);
    assert.deepEqual(copy[0].grid, stored[0].grid, "a reprint in another design carries the same code");
    // The patient's combined download: each report keeps its own code.
    const bundle = await s.reports.releasedBundle({ hospitalId: H, txId: "tx-1" });
    assert.equal(bundle.count, 2);
    const merged = pageStreams(bundle.buffer).flatMap((p) => [...p.matchAll(QR_OP)]);
    assert.equal(merged.length, 2);
    assert.notEqual(merged[0][1], merged[1][1]);
    const ver2 = await s.store.get(s.reports.verId("tx-1", 2, 1));
    assert.deepEqual(drawnCodes(bundle.buffer).map((c) => c.grid), [expected(ver, name1), expected(ver2, name2)]);
  } finally { await s.cleanup(); }
  for (const design of designIds()) assert.equal(drawnCodes(buildSamplePdf({ design, settings: SETTINGS }).buffer).length, 1, `${design}: sample`);
});
