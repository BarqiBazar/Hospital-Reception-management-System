/**
 * LABORATORY SAMPLE LABELS: Code 128.
 *
 * The barcode must decode back to EXACTLY the sample id, or a scanner would find the wrong sample. jsbarcode draws
 * the bars; here an independent decoder (written from the Code 128 specification: 11-module symbols, start symbol,
 * code-set switching, weighted modulo-103 checksum, 13-module stop) reads those bars back using jsbarcode's own
 * pattern table, and the result must equal the input. A physical scanner cannot be tested here: confirm one scan
 * on the laboratory's real scanner and label stock.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { code128Modules, isSampleId, SAMPLE_ID_RE } from "../src/features/lm/utils/code128.js";
import { buildLabelHtml } from "../src/features/lm/utils/labelHtml.js";

const require = createRequire(import.meta.url);
const { BARS } = require("jsbarcode/bin/barcodes/CODE128/constants.js");
const PATTERN_TO_VALUE = new Map(BARS.map((b, i) => [String(b), i]));
const START = { 103: "A", 104: "B", 105: "C" };

/** Decode a Code 128 module string; throws if the structure or checksum is wrong. */
const decode = (modules) => {
  assert.ok(modules.endsWith("1100011101011"), "ends with the 13-module stop pattern");
  const body = modules.slice(0, -13);
  assert.equal(body.length % 11, 0, "data is made of 11-module symbols");
  const values = [];
  for (let i = 0; i < body.length; i += 11) {
    const v = PATTERN_TO_VALUE.get(body.slice(i, i + 11));
    assert.notEqual(v, undefined, `symbol ${i / 11} is a valid Code 128 pattern`);
    values.push(v);
  }
  const startValue = values[0];
  assert.ok(START[startValue], "starts with a Code 128 start symbol");
  const check = values[values.length - 1];
  const data = values.slice(1, -1);
  const sum = startValue + data.reduce((acc, v, i) => acc + v * (i + 1), 0);
  assert.equal(sum % 103, check, "the weighted modulo-103 checksum is correct");
  let set = START[startValue]; let text = "";
  for (const v of data) {
    // Code-set switches depend on the CURRENT set: 99 is "Code C" in A/B but the digit pair "99" in C;
    // 100 is "Code B" in A/C (FNC4 in B); 101 is "Code A" in B/C (FNC4 in A).
    if (v === 99 && set !== "C") { set = "C"; continue; }
    if (v === 100 && set !== "B") { set = "B"; continue; }
    if (v === 101 && set !== "A") { set = "A"; continue; }
    if (v === 100 || v === 101) throw new Error("FNC4 is not used by sample ids");
    if (set === "C") { text += String(v).padStart(2, "0"); continue; }
    if (set === "B") { text += String.fromCharCode(v + 32); continue; }
    text += v < 64 ? String.fromCharCode(v + 32) : String.fromCharCode(v - 64);
  }
  return text;
};

const IDS = ["L-261112-0001", "L-261112-0002", "L-261231-9999", "L-260101-0000", "L-000101-10000", "L-991231-123456", "L-261112-0123", "L-100000-1000"];

test("every sample id encodes to a valid Code 128 barcode that decodes back to exactly the same text", () => {
  for (const id of IDS) assert.equal(decode(code128Modules(id)), id, id);
});

test("decoding works for EVERY id of a day (0001-9999)", () => {
  for (let n = 1; n <= 9999; n += 1) {
    const id = `L-261112-${String(n).padStart(4, "0")}`;
    assert.equal(decode(code128Modules(id)), id, id);
  }
  assert.equal(decode(code128Modules("L-261112-9999")), "L-261112-9999");
});

test("different ids never produce the same barcode", () => {
  const seen = new Set();
  for (let n = 1; n <= 500; n += 1) seen.add(code128Modules(`L-261112-${String(n).padStart(4, "0")}`));
  assert.equal(seen.size, 500);
});

test("the sample id format is validated: only L-YYMMDD-NNNN (4 or more digits) is a laboratory barcode", () => {
  for (const ok of IDS) assert.equal(isSampleId(ok), true, ok);
  for (const bad of ["", "R-1001", "l-261112-0001", "L-26112-0001", "L-261112-001", "L-261112-0001 ", " L-261112-0001", "L-261112-0001\n", "L-261112-00a1", null, undefined, 5]) {
    assert.equal(isSampleId(bad), false, JSON.stringify(bad));
    if (typeof bad === "string" || bad == null) assert.throws(() => code128Modules(bad), /Not a laboratory sample id/);
  }
  assert.equal(SAMPLE_ID_RE.source, "^L(?:-\\d{6}-\\d{4,}|\\d{1,9})$");
});

// ---- label layout -------------------------------------------------------------------------------------------------------
const data = (over = {}) => ({
  barcodeValue: "L-261112-0001", sampleId: "L-261112-0001", patientName: "Fixture <Patient> & Co", patientRef: "P-000001", orderNumber: "R-1001",
  sampleType: "Sample A", collectedAt: "2026-11-12T09:05:00", tests: [{ lineNo: 1, code: "TA", name: "Test Alpha" }, { lineNo: 2, code: "TB", name: "Test Beta" }],
  label: { widthMm: 50, heightMm: 30, show: { patientName: true, patientId: true, orderNumber: true, sampleType: true, collectedAt: true, tests: true } }, ...over,
});
const fakeSvg = (v) => `<svg data-value="${v}"></svg>`;

test("the label uses the configured size and prints only the ticked details: no barcode and no sample id", () => {
  const html = buildLabelHtml(data({ label: { widthMm: 80, heightMm: 40, show: data().label.show } }));
  assert.match(html, /@page \{ size: 80mm 40mm; margin: 0; \}/);
  assert.match(html, /width: 80mm; height: 40mm;/);
  assert.ok(!html.includes("<svg"), "no barcode");
  assert.ok(!html.includes("L-261112-0001"), "no sample id");
  assert.match(html, /<div class="big">P-000001<\/div>/); assert.match(html, /<div class="big">Order R-1001<\/div>/);
  assert.match(html, /Sample A/); assert.match(html, /TA, TB/); assert.match(html, /12\/11\/2026 09:05/);
});

test("the label hides what the Super Admin switched off", () => {
  const show = { patientName: false, patientId: false, orderNumber: false, sampleType: false, collectedAt: false, tests: false };
  const html = buildLabelHtml(data({ label: { widthMm: 50, heightMm: 30, show } }));
  for (const gone of ["Fixture", "P-000001", "R-1001", "Sample A", "TA, TB", "2026", "<svg"]) assert.ok(!html.includes(gone), `${gone} is hidden`);
});

test("only the patient ID and the order number: the simple label", () => {
  const show = { patientName: false, patientId: true, orderNumber: true, sampleType: false, collectedAt: false, tests: false };
  const html = buildLabelHtml(data({ label: { widthMm: 50, heightMm: 30, show } }));
  assert.match(html, /P-000001/); assert.match(html, /Order R-1001/);
  for (const gone of ["Fixture", "Sample A", "TA, TB", "<svg", "L-261112-0001"]) assert.ok(!html.includes(gone), `${gone} is hidden`);
});

test("label text is HTML-escaped (a patient name cannot inject markup)", () => {
  const html = buildLabelHtml(data({ patientName: '"><script>alert(1)</script>' }));
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;/);
});

test("a narrow label prints a long patient ID smaller so its end is never cut off", () => {
  const at = (widthMm, patientRef) => buildLabelHtml(data({ patientRef, label: { widthMm, heightMm: 30, show: data().label.show } }));
  const size = Number(/<div class="big" style="font-size:([\d.]+)pt">THQ-KH-AAA-0001<\/div>/.exec(at(30, "THQ-KH-AAA-0001"))?.[1]);
  assert.ok(size > 6 && size < 11, `${size}`);
  assert.match(at(50, "THQ-KH-AAA-0001"), /<div class="big">THQ-KH-AAA-0001<\/div>/);
  assert.match(at(30, "P-000001"), /<div class="big">P-000001<\/div>/);
});
