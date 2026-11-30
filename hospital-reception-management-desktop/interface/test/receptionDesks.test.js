/**
 * The desk buttons of Registration (the desks the admin ticked), an account's own desk (where registration starts), and
 * which accounts have Laboratory Reports under the Reports menu.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DESKS, homeDesk, isGeneralAccount, registrationDesks } from "../src/utils/receptionDesks.js";

test("the four desks, in the order of the buttons", () => {
  assert.deepEqual(DESKS, ["general", "emergency", "specialist", "laboratory"]);
});

test("the buttons are the ticked desks only, in the fixed order", () => {
  assert.deepEqual(registrationDesks({ allowedOpds: ["emergency"], opdType: "emergency" }), ["emergency"]);
  assert.deepEqual(registrationDesks({ allowedOpds: ["laboratory", "general"], opdType: "laboratory" }), ["general", "laboratory"]);
  assert.deepEqual(registrationDesks({ allowedOpds: [...DESKS].reverse(), opdType: "general" }), DESKS);
  // An older single-desk account has only `opdType`.
  assert.deepEqual(registrationDesks({ allowedOpds: [], opdType: "laboratory" }), ["laboratory"]);
  // The ticks decide, also for a supervisor who was given desks.
  assert.deepEqual(registrationDesks({ allowedOpds: ["specialist"], supervisor: true }), ["specialist"]);
});

test("nothing ticked: General OPD, or every desk for a supervisor", () => {
  for (const account of [undefined, {}, { allowedOpds: [] }, { allowedOpds: [{ id: "opd-general" }] }]) {
    assert.deepEqual(registrationDesks(account), ["general"], JSON.stringify(account));
  }
  const all = registrationDesks({ supervisor: true });
  assert.deepEqual(all, DESKS);
  assert.notEqual(all, DESKS, "a copy: the list of desks cannot be changed through it");
});

test("the own desk: the primary desk, else the first assigned one", () => {
  assert.equal(homeDesk({ opdType: "emergency", allowedOpds: ["emergency"] }), "emergency");
  assert.equal(homeDesk({ opdType: "general", allowedOpds: ["general", "emergency", "specialist", "laboratory"] }), "general");
  assert.equal(homeDesk({ opdType: "laboratory", allowedOpds: [] }), "laboratory");
  assert.equal(homeDesk({ allowedOpds: ["specialist"] }), "specialist");
  for (const account of [undefined, {}, { allowedOpds: [] }, { allowedOpds: [{ id: "opd-general" }] }]) assert.equal(homeDesk(account), null, JSON.stringify(account));
});

test("General OPD accounts, including one that is assigned every desk", () => {
  assert.equal(isGeneralAccount({ opdType: "general", allowedOpds: ["general", "emergency", "specialist", "laboratory"] }), true);
  assert.equal(isGeneralAccount({}), true);
  for (const desk of ["emergency", "specialist", "laboratory"]) assert.equal(isGeneralAccount({ opdType: desk }), false, desk);
});
