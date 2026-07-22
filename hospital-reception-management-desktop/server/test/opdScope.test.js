const { test } = require("node:test");
const assert = require("node:assert");
const { isReceptionist, resolveAllowedOpdIds, isOpdAllowed } = require("../utils/opdScope");

test("isReceptionist: only the front-desk role is restricted", () => {
  assert.equal(isReceptionist({ role: "admin" }), false);                 // Super Admin
  assert.equal(isReceptionist({ staffRole: "admin" }), false);            // Medical Supt.
  assert.equal(isReceptionist({ staffRole: "accountant" }), false);       // Accountant
  assert.equal(isReceptionist({ staffRole: "receptionist" }), true);      // Receptionist
  assert.equal(isReceptionist({}), true);                                 // default role is receptionist
});

test("resolveAllowedOpdIds: null (unrestricted) for non-receptionists", () => {
  assert.equal(resolveAllowedOpdIds({ role: "admin", allowedOpds: [{ id: "o1" }] }), null);
  assert.equal(resolveAllowedOpdIds({ staffRole: "admin", department: { id: "o1" } }), null);
  assert.equal(resolveAllowedOpdIds({ staffRole: "accountant" }), null);
});

test("resolveAllowedOpdIds: uses allowedOpds when present", () => {
  const user = { staffRole: "receptionist", allowedOpds: [{ id: "o1", name: "General" }, { id: "o2", name: "Emergency" }] };
  assert.deepEqual(resolveAllowedOpdIds(user), ["o1", "o2"]);
});

test("resolveAllowedOpdIds: falls back to legacy single department", () => {
  const user = { staffRole: "receptionist", allowedOpds: [], department: { id: "o9", name: "Lab" } };
  assert.deepEqual(resolveAllowedOpdIds(user), ["o9"]);
});

test("resolveAllowedOpdIds: receptionist with no assignment is unrestricted", () => {
  assert.equal(resolveAllowedOpdIds({ staffRole: "receptionist" }), null);
  assert.equal(resolveAllowedOpdIds({ staffRole: "receptionist", allowedOpds: [] }), null);
});

test("isOpdAllowed: restricted receptionist only within their set", () => {
  const user = { staffRole: "receptionist", allowedOpds: [{ id: "o1" }, { id: "o2" }] };
  assert.equal(isOpdAllowed(user, "o1"), true);
  assert.equal(isOpdAllowed(user, "o2"), true);
  assert.equal(isOpdAllowed(user, "o3"), false);   // outside the assigned desks
});

test("isOpdAllowed: a non-OPD collection (no opd id) is always allowed", () => {
  const user = { staffRole: "receptionist", allowedOpds: [{ id: "o1" }] };
  assert.equal(isOpdAllowed(user, null), true);
  assert.equal(isOpdAllowed(user, ""), true);
  assert.equal(isOpdAllowed(user, undefined), true);
});

test("isOpdAllowed: unrestricted roles may use any OPD", () => {
  assert.equal(isOpdAllowed({ role: "admin" }, "anything"), true);
  assert.equal(isOpdAllowed({ staffRole: "accountant" }, "anything"), true);
  assert.equal(isOpdAllowed({ staffRole: "receptionist" }, "anything"), true); // unassigned → unrestricted
});
