const { test } = require("node:test");
const assert = require("node:assert");
const { QUEUE_STATES, matchesFilter, canVoidTransaction, isRevenueStatus } = require("../utils/txPolicy");

test("QUEUE_STATES contains exactly the valid states", () => {
  assert.deepEqual([...QUEUE_STATES].sort(), ["done", "serving", "skipped", "waiting"]);
});

test("matchesFilter searches ref, name, phone, patient ref and id", () => {
  const row = { orderNumber: "T-42-2026", patient_name: "Ali Khan", patient_phone: "03001234567", patient_ref: "P-9", _id: "abc-123" };
  assert.equal(matchesFilter(row, ""), true);        // empty filter matches all
  assert.equal(matchesFilter(row, "ali"), true);     // name
  assert.equal(matchesFilter(row, "t-42"), true);    // ref
  assert.equal(matchesFilter(row, "1234"), true);    // phone
  assert.equal(matchesFilter(row, "p-9"), true);     // patient ref
  assert.equal(matchesFilter(row, "abc"), true);     // id
  assert.equal(matchesFilter(row, "zzz"), false);    // no match
});

test("canVoidTransaction: admin / MS / accountant may; receptionist may not", () => {
  assert.equal(canVoidTransaction({ role: "admin" }), true);               // Super Admin
  assert.equal(canVoidTransaction({ staffRole: "admin" }), true);          // Medical Supt.
  assert.equal(canVoidTransaction({ staffRole: "accountant" }), true);     // Accountant
  assert.equal(canVoidTransaction({ staffRole: "receptionist" }), false);  // Receptionist
  assert.equal(canVoidTransaction(null), false);
  assert.equal(canVoidTransaction({}), false);
});

test("isRevenueStatus excludes deleted and voided", () => {
  assert.equal(isRevenueStatus("paid"), true);
  assert.equal(isRevenueStatus("pending"), true);
  assert.equal(isRevenueStatus("delete"), false);
  assert.equal(isRevenueStatus("void"), false);
  assert.equal(isRevenueStatus("VOID"), false); // case-insensitive
});
