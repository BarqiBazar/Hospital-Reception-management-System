const { test } = require("node:test");
const assert = require("node:assert");
const {
  formatPatientId, parsePatientSeq, idNumber, canonicalSeriesId, foldIdQuery, idSearchText, idMatches, comparePatientIds, MAX_SEQ,
} = require("../utils/patientId");
const { patientDesignDoc } = require("../designDocs/patient.design");

/** New patients get THQ-KH-AAA-0001 onwards; earlier P-000001 IDs stay and must keep working. */

test("the series counts AAA-0001 ... AAA-9999, then AAB, AAZ to ABA, up to ZZZ-9999", () => {
  const cases = [[1, "AAA-0001"], [9999, "AAA-9999"], [10000, "AAB-0001"], [9999 * 26, "AAZ-9999"], [9999 * 26 + 1, "ABA-0001"], [MAX_SEQ, "ZZZ-9999"]];
  for (const [seq, tail] of cases) {
    assert.equal(formatPatientId(seq), `THQ-KH-${tail}`);
    assert.equal(parsePatientSeq(`THQ-KH-${tail}`), seq);
  }
  for (const bad of [0, -1, 1.5, MAX_SEQ + 1]) assert.throws(() => formatPatientId(bad), RangeError);
  for (const bad of ["P-000001", "THQ-KH-AAA-0000", "THQ-KH-AA-0001", "", undefined]) assert.equal(parsePatientSeq(bad), null);
});

test("typed forms of a new ID resolve to the stored one; other text does not", () => {
  for (const raw of ["THQ-KH-AAA-0001", "thq-kh-aaa-1", "THQKHAAA0001", " aaa 1 ", "AAA-001"]) assert.equal(canonicalSeriesId(raw), "THQ-KH-AAA-0001", raw);
  for (const raw of ["P-000001", "123", "THQ", "THQ-KH", "AAA", "AAA0", "T-12-2026", "AAAA1"]) assert.equal(canonicalSeriesId(raw), null, raw);
});

test("search text is folded to the form the index holds, and the fixed prefix names nobody", () => {
  assert.equal(foldIdQuery("THQ-KH-AAA-0001"), "aaa-0001");
  assert.equal(foldIdQuery("thqkhaaa0012"), "aaa0012");
  assert.equal(foldIdQuery("AAA5"), "aaa-0005");
  assert.equal(foldIdQuery("P5"), "p-000005");
  assert.equal(foldIdQuery("Ahmed Khan"), "ahmed khan");
  const id = "THQ-KH-AAA-0012";
  assert.equal(idSearchText(id), "aaa-0012 aaa0012 12");
  for (const q of [id, "aaa-0012", "AAA12", "0012", "12", "aaa-00"]) assert.equal(idMatches(id, q), true, q);
  for (const q of ["thq", "kh", "thq-kh", "aab", "P-000012", ""]) assert.equal(idMatches(id, q), false, q);
  assert.equal(idMatches("P-000012", "p12"), true);
  assert.equal(idMatches("P-000012", "0000"), true);
  assert.deepEqual([idNumber("P-000012"), idNumber(id), idNumber("X-1")], [12, 12, null]);
});

test("sorting: old IDs in number order, then the new series in registration order", () => {
  const ids = ["THQ-KH-AAP-0001", "P-000010", "THQ-KH-AAB-0001", "", "P-000002", "THQ-KH-AAA-9999"];
  assert.deepEqual(ids.sort(comparePatientIds), ["", "P-000002", "P-000010", "THQ-KH-AAA-9999", "THQ-KH-AAB-0001", "THQ-KH-AAP-0001"]);
});

/** Run a view's map source as the database does, collecting what it emits. */
const emitted = (view, doc) => {
  const keys = [];
  // eslint-disable-next-line no-new-func
  new Function("emit", `return (${patientDesignDoc.views[view].map})`)((k) => keys.push(k))(doc);
  return keys.map((k) => k[1]);
};

test("the search index never holds the fixed prefix of a new ID, and still holds old IDs as before", () => {
  const base = { createdBy: "admin-1", name: "Sana" };
  const fresh = emitted("search", { ...base, patient_id: "THQ-KH-AAB-0012" });
  for (const t of ["aab-0012", "aab0012", "0012", "12", "sana"]) assert.ok(fresh.includes(t), t);
  assert.ok(!fresh.some((t) => /thq|^kh/.test(t)), fresh.join(","));
  const earlier = emitted("search", { ...base, patient_id: "P-000012" });
  for (const t of ["p-000012", "000012", "12"]) assert.ok(earlier.includes(t), t);
  assert.deepEqual(emitted("byIdNumber", { ...base, patient_id: "THQ-KH-AAB-0012" }), [12]);
  assert.deepEqual(emitted("byIdNumber", { ...base, patient_id: "P-000012" }), []);
});
