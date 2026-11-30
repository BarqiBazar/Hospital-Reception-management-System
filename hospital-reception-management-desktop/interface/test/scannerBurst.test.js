/**
 * THE SCANNER, at the level that decides whether keystrokes belong to a machine or to a person.
 *
 * Both ways of getting this wrong are bad and neither raises an error:
 *   - too eager, and a receptionist typing a patient's name has it swallowed into a lookup;
 *   - too strict, and the desk goes back to clicking a box before every scan.
 *
 * The timings below are the real ones — a scanner emits characters a few ms apart, a fast human at
 * 80-200ms.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createBurstReader, GRACE } from "../src/hooks/scannerBurst.js";

/** Type `text` at a fixed gap, then press Enter. Returns what the reader made of it. */
const type = (text, gapMs, opts) => {
  const r = createBurstReader(opts);
  let t = 1000;
  const captured = [];
  for (const ch of text) {
    const { capture } = r.key(ch, t);
    captured.push(capture);
    t += gapMs;
  }
  return { ...r.enter(), captured, reader: r };
};

test("a scanner burst is recognised and returned as one code", () => {
  const { code } = type("P-000123", 5);
  assert.equal(code, "P-000123");
});

test("a person typing the same characters is NOT treated as a scan", () => {
  // 120ms/char is ordinary human typing. Swallowing this is the failure that eats a patient's name.
  const { code } = type("P-000123", 120);
  assert.equal(code, null);
});

test("keystrokes are left alone until the burst is confirmed, then captured", () => {
  const { captured } = type("P-000123", 5);
  // The first GRACE characters must reach the focused field — confirmation needs a gap to measure.
  for (let i = 0; i < GRACE; i += 1) assert.equal(captured[i], false, `char ${i} captured too early`);
  for (let i = GRACE; i < captured.length; i += 1) assert.equal(captured[i], true, `char ${i} escaped`);
});

test("what leaked into the field is reported, so the caller can undo exactly that much", () => {
  const { code, leaked } = type("P-000123", 5);
  assert.equal(code, "P-000123");
  assert.equal(leaked, "P-");
  assert.equal(leaked.length, GRACE);
  assert.ok(code.startsWith(leaked), "the leak must be the head of the code, or repair removes the wrong text");
});

test("a burst shorter than minLength is ignored", () => {
  // A short machine-fast burst is far more likely to be a stray double keypress than a real code.
  assert.equal(type("AB", 5, { minLength: 4 }).code, null);
  assert.equal(type("ABC", 5, { minLength: 4 }).code, null);
  assert.equal(type("ABCD", 5, { minLength: 4 }).code, "ABCD");
});

test("a pause mid-burst starts over rather than gluing two things together", () => {
  const r = createBurstReader();
  let t = 1000;
  for (const ch of "AAAA") { r.key(ch, t); t += 5; }
  t += 500;                                    // the receptionist looked away
  for (const ch of "BBBB") { r.key(ch, t); t += 5; }
  assert.equal(r.enter().code, "BBBB", "the abandoned first half must not be prepended");
});

test("Enter on its own is not a scan", () => {
  const r = createBurstReader();
  assert.equal(r.enter().code, null);
});

test("Enter clears the buffer, so the next scan starts clean", () => {
  const r = createBurstReader();
  let t = 1000;
  for (const ch of "FIRST1") { r.key(ch, t); t += 5; }
  assert.equal(r.enter().code, "FIRST1");
  assert.equal(r.buffer, "");
  assert.equal(r.locked, false);
  assert.equal(r.leaked, "");
  for (const ch of "SECOND2") { r.key(ch, t); t += 5; }
  assert.equal(r.enter().code, "SECOND2");
});

test("a rejected burst also clears, so its characters cannot join the next one", () => {
  const r = createBurstReader({ minLength: 4 });
  let t = 1000;
  for (const ch of "AB") { r.key(ch, t); t += 5; }
  assert.equal(r.enter().code, null);
  assert.equal(r.buffer, "");
  for (const ch of "GOOD01") { r.key(ch, t); t += 5; }
  assert.equal(r.enter().code, "GOOD01", "leftovers from the rejected burst must not be prepended");
});

test("maxGapMs is the boundary, and it is inclusive", () => {
  const fast = type("ABCDEF", 35, { maxGapMs: 35 });
  assert.equal(fast.code, "ABCDEF", "a gap exactly at the limit is still a machine");
  const slow = type("ABCDEF", 36, { maxGapMs: 35 });
  assert.equal(slow.code, null, "one millisecond over and it is a person");
});

test("a real scanner payload with punctuation survives intact", () => {
  const payload = "HRMS:PT:2026-000417";
  assert.equal(type(payload, 4).code, payload);
});

test("reset() abandons a burst in progress", () => {
  const r = createBurstReader();
  let t = 1000;
  for (const ch of "ABCDEF") { r.key(ch, t); t += 5; }
  r.reset();
  assert.equal(r.enter().code, null);
});

test("a new patient ID scanned from a slip is returned whole", () => {
  assert.equal(type("THQ-KH-AAA-0001", 5).code, "THQ-KH-AAA-0001");
});
