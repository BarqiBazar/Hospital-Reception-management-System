"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { normalizeReferral, referralOf, ReferralError } = require("../../utils/referral");
const { fingerprintOf } = require("../../lm/orders/orderService");
const { setup, tx, H, admin } = require("./phase5Env");
const { recep } = require("./phase5Env");

/** "Referred by": what the laboratory order keeps, how the reports show it, and that old orders are untouched. */

const INTERNAL = { type: "internal", doctorId: "doc-1", doctorName: "Ali Khan", specialization: "Cardiology", hospitalName: null };
const EXTERNAL = { type: "external", doctorId: null, doctorName: "Dr Sara", specialization: null, hospitalName: "City Hospital", referralId: "REF-2041" };
const SELF = { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null };

let s;
before(async () => {
  s = await setup();
  await s.orders.syncFromTransaction(tx({ _id: "tx-i", orderNumber: "R-3001", tokenNumber: 21, patient_name: "Internal Pat", referredBy: INTERNAL }));
  await s.orders.syncFromTransaction(tx({ _id: "tx-e", orderNumber: "R-3002", tokenNumber: 22, patient_name: "External Pat", referredBy: EXTERNAL }));
  await s.orders.syncFromTransaction(tx({ _id: "tx-s", orderNumber: "R-3003", tokenNumber: 23, patient_name: "Self Pat", referredBy: SELF }));
  await s.orders.syncFromTransaction(tx({ _id: "tx-n", orderNumber: "R-3004", tokenNumber: 24, patient_name: "Old Pat" }));       // no referral recorded
});
after(async () => { await s.cleanup(); });

const search = async (q = {}, user = admin) => (await s.reports.deskSearch({ hospitalId: H, user, ...q })).filter((r) => /^R-300\d$/.test(r.orderNumber));
const orders = (rows) => [...new Set(rows.map((r) => r.orderNumber))].sort();

// ---- normalizeReferral / referralOf (pure) ----
test("normalizeReferral: nothing sent means null, never a default", async () => {
  for (const v of [undefined, null, "", {}]) assert.equal(await normalizeReferral(v), null);
});

test("normalizeReferral: external keeps the typed text and builds no record", async () => {
  const r = await normalizeReferral({ type: "EXTERNAL", hospitalName: "  Al-Shifa  Hospital ", doctorName: "dr. ZAHID" });
  assert.deepEqual(r, { type: "external", doctorId: null, doctorName: "dr. ZAHID", specialization: null, hospitalName: "Al-Shifa  Hospital", referralId: null });
});

test("normalizeReferral: internal needs a real doctor from the hospital's list", async () => {
  const findDoctor = async (id) => (id === "doc-1" ? { _id: "doc-1", name: "Ali Khan", specialization: "Cardiology" } : null);
  assert.deepEqual(await normalizeReferral({ type: "internal", doctorId: "doc-1", doctorName: "ignored" }, { findDoctor }), INTERNAL);
  await assert.rejects(normalizeReferral({ type: "internal", doctorId: "nope" }, { findDoctor }), ReferralError);
  await assert.rejects(normalizeReferral({ type: "internal" }, { findDoctor }), ReferralError);
  await assert.rejects(normalizeReferral({ type: "internal", doctorId: "doc-1" }), ReferralError, "no lookup available = refused, never trusted");
});

test("referralOf: reads defensively (junk, unknown types and non-strings are dropped)", () => {
  assert.equal(referralOf(null), null);
  assert.equal(referralOf({}), null);
  assert.equal(referralOf({ referredBy: { type: "friend", doctorName: "X" } }), null);
  assert.deepEqual(referralOf({ referredBy: { type: "external", hospitalName: 5, doctorName: "  ", referralId: 7, extra: "x" } }), { type: "external", doctorId: null, doctorName: null, specialization: null, hospitalName: null, referralId: null });
});

test("referralOf: a referral saved before referral IDs existed reads with none; internal and self never carry one", () => {
  const { referralId, ...old } = EXTERNAL;
  assert.deepEqual(referralOf({ referredBy: old }), { ...old, referralId: null });
  assert.deepEqual(referralOf({ referredBy: { ...INTERNAL, referralId: "x" } }), INTERNAL);
  assert.deepEqual(referralOf({ referredBy: { ...SELF, referralId: "x" } }), SELF);
});

// ---- the laboratory order ----
test("the order keeps the referral from the transaction; an order with none stays null (not recorded)", async () => {
  assert.deepEqual((await s.store.get("lms:order:tx-i")).referredBy, INTERNAL);
  assert.deepEqual((await s.store.get("lms:order:tx-e")).referredBy, EXTERNAL);
  assert.deepEqual((await s.store.get("lms:order:tx-s")).referredBy, SELF);
  assert.equal((await s.store.get("lms:order:tx-n")).referredBy, null);
});

test("the referral is not part of the change fingerprint: existing orders are never re-flagged", async () => {
  const base = tx({ _id: "tx-n", orderNumber: "R-3004", tokenNumber: 24, patient_name: "Old Pat" });
  assert.equal(fingerprintOf(base), fingerprintOf({ ...base, referredBy: EXTERNAL }));
  // Re-syncing the very same transaction is a no-op (no review flag, referral still not recorded).
  const r = await s.orders.syncFromTransaction(base);
  assert.equal(r.result, "duplicate");
  const o = await s.store.get("lms:order:tx-n");
  assert.equal(o.reviewRequired, null);
  assert.equal(o.referredBy, null);
});

// ---- the reports ----
test("report rows and the admin detail carry the referral", async () => {
  const rows = await search();
  assert.deepEqual(rows.find((r) => r.orderNumber === "R-3001").referredBy, INTERNAL);
  assert.deepEqual(rows.find((r) => r.orderNumber === "R-3002").referredBy, EXTERNAL);
  assert.deepEqual(rows.find((r) => r.orderNumber === "R-3003").referredBy, SELF);
  assert.equal(rows.find((r) => r.orderNumber === "R-3004").referredBy, null);
  const d = await s.reports.adminDetail({ hospitalId: H, txId: "tx-e", lineNo: 1 });
  assert.deepEqual(d.order.referredBy, EXTERNAL);
  assert.equal((await s.reports.adminDetail({ hospitalId: H, txId: "tx-n", lineNo: 1 })).order.referredBy, null);
});

test("filter by referral kind, including 'none' = no referral recorded", async () => {
  assert.deepEqual(orders(await search({ referralType: "internal" })), ["R-3001"]);
  assert.deepEqual(orders(await search({ referralType: "external" })), ["R-3002"]);
  assert.deepEqual(orders(await search({ referralType: "self" })), ["R-3003"]);
  assert.deepEqual(orders(await search({ referralType: "none" })), ["R-3004"]);
  assert.deepEqual(orders(await search({ referralType: "all" })), ["R-3001", "R-3002", "R-3003", "R-3004"]);
  await assert.rejects(s.reports.deskSearch({ hospitalId: H, user: admin, referralType: "friend" }), (e) => e.status === 400 || e.code === "LMS_BAD_QUERY");
});

test("filter by text matches the doctor name, hospital name or referral ID, any case", async () => {
  assert.deepEqual(orders(await search({ referredBy: "ref-2041" })), ["R-3002"]);
  assert.deepEqual(orders(await search({ referredBy: "city hosp" })), ["R-3002"]);
  assert.deepEqual(orders(await search({ referredBy: "SARA" })), ["R-3002"]);
  assert.deepEqual(orders(await search({ referredBy: "khan" })), ["R-3001"]);
  assert.deepEqual(orders(await search({ referredBy: "nobody" })), []);
  assert.deepEqual(orders(await search({ referredBy: "city", referralType: "internal" })), [], "both filters must hold");
});

test("a receptionist sees the referral on their own orders (ownership scoping unchanged)", async () => {
  const rows = await search({}, recep);
  assert.deepEqual(orders(rows), ["R-3001", "R-3002", "R-3003", "R-3004"]);
  assert.deepEqual(rows.find((r) => r.orderNumber === "R-3002").referredBy, EXTERNAL);
  assert.deepEqual(orders(await search({}, { ...recep, _id: "r-other" })), [], "someone else's orders stay hidden");
});
