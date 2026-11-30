/**
 * Patient ID text matching on screen (interface mirror) must equal the server's, on the same input.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { foldIdQuery, idSearchText, idNumber, isPatientIdQuery, idAliases } from "../src/utils/patientId.js";

const server = createRequire(import.meta.url)("../../server/utils/patientId.js");

test("interface and server fold typed text and build ID search text identically", () => {
  const queries = ["", "  AAA5 ", "THQ-KH-AAA-0001", "thqkhaaa0001", "thq-kh-aab-12", "thq-kh-", "thq", "kh", "Khan", "P5", "p-123", "P-000123", "ahmed aaa1", "123", "0300-1234567", "T-12-2026", undefined];
  for (const q of queries) assert.equal(foldIdQuery(q), server.foldIdQuery(q), `${q}`);
  const ids = ["THQ-KH-AAA-0001", "THQ-KH-ZZZ-9999", "P-000123", "P-018", "", undefined];
  for (const id of ids) assert.equal(idSearchText(id), server.idSearchText(id), `${id}`);
  for (const id of [...ids, "THQ-KH-AAA-0000", "X-1"]) assert.equal(idNumber(id), server.idNumber(id), `${id}`);
});

test("a patient ID is told apart from an order number", () => {
  for (const q of ["THQ-KH-AAA-0001", "thqkhaaa1", "AAA1", "aaa-0001", "AAA 12", "P-000123"]) assert.equal(isPatientIdQuery(q), true, q);
  for (const q of ["12", "T12", "T-12-2026", "R-1001", "", "AAA"]) assert.equal(isPatientIdQuery(q), false, q);
});

test("a dropdown finds an ID by every way it is typed, and by nothing from another patient", () => {
  const fresh = idAliases("THQ-KH-AAA-0005");
  for (const typed of ["thq-kh-aaa-0005", "thqkhaaa0005", "aaa-0005", "aaa0005", "aaa-5", "aaa5"]) assert.ok(fresh.includes(typed), typed);
  assert.ok(!fresh.includes("aaa6"));
  const old = idAliases("P-000123");
  for (const typed of ["p-000123", "p123", "p-123"]) assert.ok(old.includes(typed), typed);
});
