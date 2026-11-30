/**
 * CNIC: what the screens accept, how they write it, and that they agree with the server.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { cnicDigits, isValidCnic, formatCnic } from "../src/utils/cnic.js";

const server = createRequire(import.meta.url)("../../server/utils/cnic.js");

test("13 digits, with or without dashes; nothing else", () => {
  for (const good of ["12345-1234567-1", "1234512345671", " 12345 1234567 1 "]) assert.equal(isValidCnic(good), true, good);
  for (const bad of ["", null, undefined, "12345-1234567", "12345-1234567-12", "abc12345-1234567-1", "12345.1234567.1"]) assert.equal(isValidCnic(bad), false, `${bad}`);
});

test("dashes appear while typing, and deleting back is never stuck", () => {
  assert.equal(formatCnic("12345"), "12345");
  assert.equal(formatCnic("123456"), "12345-6");
  assert.equal(formatCnic("12345-"), "12345");
  assert.equal(formatCnic("1234512345671"), "12345-1234567-1");
  assert.equal(formatCnic("12345-1234567-199"), "12345-1234567-1");
  assert.equal(formatCnic(""), "");
});

test("the screens and the server give the same answers", () => {
  for (const v of ["", null, "1234512345671", "12345-1234567-1", "123", "x1234512345671", "12345 1234567 1"]) {
    assert.equal(isValidCnic(v), server.isValidCnic(v), `${v}`);
    assert.equal(cnicDigits(v), server.cnicDigits(v), `${v}`);
  }
});
