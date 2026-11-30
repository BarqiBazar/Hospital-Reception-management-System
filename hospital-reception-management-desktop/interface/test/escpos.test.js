/**
 * THE PRINTER, at the level the printer actually sees: bytes.
 *
 * The reception desk's only physical output is a thermal slip. When these bytes are wrong the failure
 * is not an exception anyone will see in a log — it is a printer that spits blank paper, never cuts,
 * or prints a page of garbage in front of a patient. None of that shows up in a React render test, so
 * it is asserted here and re-asserted before every installer is built.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Escpos, ascii, wrap, setCols, COLS, CHAR_W, LINE_H } from "../src/utils/escpos.js";

const ESC = 0x1b;
const GS = 0x1d;
/** Does `hay` contain `needle` as a contiguous run? */
const contains = (hay, needle) => {
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    let ok = true;
    for (let j = 0; j < needle.length; j += 1) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
};

test("build() returns real printer bytes — every value fits in a byte", () => {
  const p = new Escpos().init().text("CBC (Complete Blood Count)").rule().cut();
  const bytes = p.build();
  assert.ok(bytes instanceof Uint8Array, "must be a Uint8Array the transport can write");
  assert.ok(bytes.length > 0, "empty output would print nothing at all");
  for (const b of bytes) assert.ok(Number.isInteger(b) && b >= 0 && b <= 255, `byte out of range: ${b}`);
});

test("a slip starts with the initialise command", () => {
  // Without ESC @ the printer keeps whatever bold/size/alignment the previous slip left behind.
  const bytes = new Escpos().init().text("x").build();
  assert.equal(bytes[0], ESC);
  assert.equal(bytes[1], 0x40);
});

test("cut() is emitted, so the slip can be torn off", () => {
  const bytes = new Escpos().init().text("x").cut().build();
  // GS V — the paper cut command, in either of its documented forms.
  assert.ok(contains(bytes, [GS, 0x56]), "no GS V cut command: the slip never separates");
});

test("a slip without cut() does NOT contain a cut — the assertion above can fail", () => {
  const bytes = new Escpos().init().text("x").build();
  assert.ok(!contains(bytes, [GS, 0x56]));
});

test("qr() emits a well-formed GS ( k sequence with correct length bytes", () => {
  // The receipt QR is what the desk re-scans to pull a visit back up. GS ( k carries its own length
  // (pL, pH); if those disagree with the payload the printer prints binary soup, and the only way to
  // find out is on paper.
  const data = "HRMS:TX:2026-0001";
  const bytes = new Escpos().qr(data).build();
  assert.ok(contains(bytes, [GS, 0x28, 0x6b]), "no GS ( k QR command emitted");

  // Locate the store-data function (cn=49, fn=80) and check its declared length.
  let found = false;
  for (let i = 0; i + 7 < bytes.length; i += 1) {
    if (bytes[i] === GS && bytes[i + 1] === 0x28 && bytes[i + 2] === 0x6b
      && bytes[i + 5] === 49 && bytes[i + 6] === 80) {
      const declared = bytes[i + 3] + bytes[i + 4] * 256;   // pL + pH*256
      assert.equal(declared, data.length + 3, "QR length header does not match the payload");
      found = true;
      break;
    }
  }
  assert.ok(found, "QR store-data block (cn=49, fn=80) not found");
});

test("qr() survives a payload long enough to push pH off zero", () => {
  const data = "H".repeat(300);
  const bytes = new Escpos().qr(data).build();
  let checked = false;
  for (let i = 0; i + 7 < bytes.length; i += 1) {
    if (bytes[i] === GS && bytes[i + 1] === 0x28 && bytes[i + 2] === 0x6b
      && bytes[i + 5] === 49 && bytes[i + 6] === 80) {
      assert.equal(bytes[i + 3] + bytes[i + 4] * 256, 303);
      assert.ok(bytes[i + 4] > 0, "pH must carry the high byte for a payload over 252 chars");
      checked = true;
      break;
    }
  }
  assert.ok(checked);
});

test("ascii() strips what a thermal printer cannot render", () => {
  // Patient names and hospital headers arrive with curly quotes, dashes and Urdu; the printer's
  // codepage has none of it, and raw bytes above 127 come out as random glyphs.
  const out = ascii("Rs 100 — “Zulfiqar” · تشخیص");
  for (const ch of out) assert.ok(ch.charCodeAt(0) <= 127, `non-ASCII survived: ${ch}`);
  assert.ok(out.includes("Rs 100"), "the parts that CAN print must be kept");
});

test("ascii() handles null and undefined rather than printing 'undefined'", () => {
  assert.equal(ascii(null), "");
  assert.equal(ascii(undefined), "");
});

test("wrap() never emits a line wider than the paper", () => {
  const width = 42;
  const lines = wrap("Gynecologist / Obstetrics consultation and follow up review appointment", width);
  assert.ok(lines.length > 1, "a long line must actually wrap");
  for (const l of lines) assert.ok(l.length <= width, `line overflows the paper: "${l}" (${l.length})`);
});

test("wrap() keeps a single short line intact", () => {
  assert.deepEqual(wrap("CBC", 42), ["CBC"]);
});

test("text() with no argument does not print the word 'undefined'", () => {
  const bytes = new Escpos().text().build();
  assert.ok(!Buffer.from(bytes).toString("latin1").includes("undefined"));
});

test("paper geometry is the 80mm Font A grid the layouts assume", () => {
  // Every slip is laid out by counting columns. If these drift, columns silently overlap.
  assert.equal(COLS, 42);
  assert.equal(CHAR_W, 12);
  assert.equal(LINE_H, 24);
});

test("setCols() changes the wrap width and can be put back", () => {
  const original = COLS;
  setCols(32);
  assert.ok(wrap("x".repeat(40), undefined).every((l) => l.length <= 32));
  setCols(original);
});

test("two fields share a row while they fit the roll, and take two rows when they do not", async () => {
  const { pairRows } = await import("../src/utils/escpos.js");
  assert.deepEqual(pairRows("Age: 34", "Sex: Male", 18, 42), ["Age: 34           Sex: Male"]);
  assert.deepEqual(pairRows("ID: THQ-KH-AAA-0001", "Receipt: T-123-2026", 18, 42), ["ID: THQ-KH-AAA-0001  Receipt: T-123-2026"]);
  assert.deepEqual(pairRows("ID: THQ-KH-AAA-0001", "Receipt: T-123456-2026", 18, 42), ["ID: THQ-KH-AAA-0001", "Receipt: T-123456-2026"]);
  assert.deepEqual(pairRows("ID: THQ-KH-AAA-0001", "Receipt: T-1-2026", 18, 32), ["ID: THQ-KH-AAA-0001", "Receipt: T-1-2026"]);
});
