/**
 * The desk's view of a laboratory balance must agree with the server's rules (server/utils/balance.js).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { outstandingOf, receivedOf, dueStateOf, mayTakeMoney } from "../src/utils/balance.js";

const server = createRequire(import.meta.url)("../../server/utils/balance.js");
const T = (over) => ({ _id: "t", status: "paid", grandTotal: 700, paidAmount: 0, fee: { tests: [{ name: "CBC", price: 700 }], programme: 400, collected: 0 }, balance: { patientDue: 300 }, collections: [], collectedLater: 0, ...over });

test("outstanding and received amounts match the server for unpaid, part-paid and cleared visits", () => {
  const cases = [T({}), T({ paidAmount: 100, fee: { tests: [], programme: 400, collected: 100 } }), T({ collectedLater: 300, collections: [{ id: "a", amount: 300, method: "cash" }] }), T({ collectedLater: 50, collections: [{ id: "a", amount: 50, method: "cash" }] })];
  for (const c of cases) {
    assert.equal(outstandingOf(c), server.outstandingOf(c));
    assert.equal(receivedOf(c), server.receivedOf(c));
  }
  assert.deepEqual(cases.map(outstandingOf), [300, 200, 0, 250]);
  assert.deepEqual(cases.map(dueStateOf), ["unpaid", "partial", null, "partial"]);
});

test("nothing is collectable on a reversed visit or on a visit without a balance", () => {
  for (const status of ["void", "delete", "refund"]) assert.equal(outstandingOf(T({ status })), 0, status);
  assert.equal(outstandingOf(T({ balance: undefined })), 0, "older records are never collected against");
});

test("who is offered the collect action", () => {
  for (const a of [{ isAdmin: true }, { staffRole: "admin" }, { staffRole: "accountant" }, { staffRole: "receptionist" }, { staffRole: "" }]) assert.equal(mayTakeMoney(a), true);
  assert.equal(mayTakeMoney({ staffRole: "lab_technician" }), false);
});
