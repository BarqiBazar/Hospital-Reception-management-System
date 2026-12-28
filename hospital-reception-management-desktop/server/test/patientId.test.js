const { test } = require("node:test");
const assert = require("node:assert");
const { abbreviate, derivePrefix, formatPatientId, parseSeriesId, parsePatientSeq, idCandidates, MAX_SEQ } = require("../utils/patientId");

test("the hospital part is the initials of the hospital name", () => {
  assert.equal(abbreviate("District Head Quater"), "DHQ");
  assert.equal(abbreviate("district head quarter hospital"), "DHQ", "the word Hospital is left out");
  assert.equal(abbreviate("THQ Hospital"), "THQ", "an acronym already in the name is kept");
  assert.equal(abbreviate("Tehsil Head Quarter"), "THQ");
  assert.equal(abbreviate("District Headquarter Hospital"), "DHQ", "Headquarter counts as Head Quarter");
  assert.equal(abbreviate("Tehsil Headquarters Hospital"), "THQ");
  assert.equal(abbreviate("District Head-Quater Hospital"), "DHQ");
  assert.equal(abbreviate("Khuirrata"), "KH", "one word: its first two letters");
  assert.equal(abbreviate("Bagh AJK"), "AJK");
  assert.equal(abbreviate("", "HMS"), "HMS");
  assert.equal(abbreviate("123 !!!", "XX"), "XX");
});

test("the prefix joins the hospital and location codes", () => {
  assert.equal(derivePrefix("District Head Quater", "Khuirrata"), "DHQ-KH");
  assert.equal(derivePrefix("THQ Hospital", "Khuirrata"), "THQ-KH");
  assert.equal(derivePrefix("", ""), "HMS-XX", "no settings yet: a safe default, never an error");
});

test("IDs run AAA-0001 to AAA-9999, then AAB-0001", () => {
  assert.equal(formatPatientId(1, "THQ-KH"), "THQ-KH-AAA-0001");
  assert.equal(formatPatientId(9999, "THQ-KH"), "THQ-KH-AAA-9999");
  assert.equal(formatPatientId(10000, "THQ-KH"), "THQ-KH-AAB-0001");
  assert.equal(formatPatientId(9999 * 26 + 1, "THQ-KH"), "THQ-KH-ABA-0001");
  assert.equal(formatPatientId(MAX_SEQ, "THQ-KH"), "THQ-KH-ZZZ-9999");
  assert.throws(() => formatPatientId(0, "A-B"), RangeError);
  assert.throws(() => formatPatientId(MAX_SEQ + 1, "A-B"), RangeError);
});

test("format and parse are inverses, and every ID in a range is unique and in order", () => {
  const seen = new Set();
  let last = 0;
  for (const seq of [1, 2, 9998, 9999, 10000, 10001, 19998, 19999, 20000, 123456, 260000, MAX_SEQ]) {
    const id = formatPatientId(seq, "DHQ-KH");
    assert.equal(parsePatientSeq(id), seq, id);
    assert.ok(seq > last); last = seq;
    assert.ok(!seen.has(id)); seen.add(id);
  }
  assert.deepEqual(parseSeriesId("thq-kh-aab-0007"), { prefix: "THQ-KH", letters: "AAB", number: 7 });
  assert.equal(parseSeriesId("P-000123"), null);
  assert.equal(parseSeriesId("THQ-KH-AAA-0000"), null, "0000 is never issued");
});

test("a typed or scanned ID is understood in every shape", () => {
  const P = "THQ-KH";
  assert.deepEqual(idCandidates("THQ-KH-AAA-0001", P)[0], "THQ-KH-AAA-0001");
  assert.equal(idCandidates("thq-kh-aaa-0001", P)[0], "THQ-KH-AAA-0001", "case does not matter");
  assert.equal(idCandidates("  thq kh aaa 0001 ", P)[0], "THQ-KH-AAA-0001", "spaces do not matter");
  assert.equal(idCandidates("aaa5", P)[0], "THQ-KH-AAA-0005", "prefix left out, number not padded");
  assert.equal(idCandidates("AAB-0012", P)[0], "THQ-KH-AAB-0012");
  assert.equal(idCandidates("thqkhaaa0005", P)[0], "THQ-KH-AAA-0005", "no dashes at all");
  // legacy
  assert.ok(idCandidates("P-000123", P).includes("P-000123"));
  assert.ok(idCandidates("p123", P).includes("P-000123"), "legacy padding is forgiven");
  assert.ok(idCandidates("P-123", P).includes("THQ-KH-AAA-0123"), "an old ticket also finds the converted patient");
  // a bare number tries the new series first, then the legacy ID
  assert.deepEqual(idCandidates("123", P).slice(0, 2), ["THQ-KH-AAA-0123", "P-000123"]);
  assert.deepEqual(idCandidates("", P), []);
  assert.deepEqual(idCandidates(null, P), []);
});
