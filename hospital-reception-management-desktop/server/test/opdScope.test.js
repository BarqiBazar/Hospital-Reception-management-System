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

// ---- Desk-code assignments (the shape the staff form actually produces) ----

test("a desk-code assignment restricts by desk, not by OPD document id", () => {
  const user = { staffRole: "receptionist", allowedOpds: ["general", "laboratory"] };
  assert.equal(isOpdAllowed(user, "opd-1", "general"), true);
  assert.equal(isOpdAllowed(user, "opd-1", "laboratory"), true);
  assert.equal(isOpdAllowed(user, "opd-1", "emergency"), false);
  assert.equal(isOpdAllowed(user, "opd-1", "specialist"), false);
});

test("desk codes match case-insensitively and ignore stray spacing", () => {
  const user = { staffRole: "receptionist", allowedOpds: [" General ", "LABORATORY"] };
  assert.equal(isOpdAllowed(user, null, "general"), true);
  assert.equal(isOpdAllowed(user, null, "Laboratory"), true);
  assert.equal(isOpdAllowed(user, null, "emergency"), false);
});

test("a single-desk account saved before multi-desk (opdType only) is still restricted", () => {
  const user = { staffRole: "receptionist", opdType: "emergency" };
  assert.equal(isOpdAllowed(user, null, "emergency"), true);
  assert.equal(isOpdAllowed(user, null, "general"), false);
});

test("legacy OPD-document assignments keep matching on id", () => {
  const user = { staffRole: "receptionist", allowedOpds: [{ id: "opd-a", name: "General OPD" }] };
  assert.equal(isOpdAllowed(user, "opd-a", "general"), true);
  assert.equal(isOpdAllowed(user, "opd-b", "general"), false);
});

test("unrestricted roles are unaffected by desk codes", () => {
  for (const user of [{ role: "admin" }, { staffRole: "admin" }, { staffRole: "accountant" }]) {
    assert.equal(isOpdAllowed(user, "opd-x", "emergency"), true);
  }
});
