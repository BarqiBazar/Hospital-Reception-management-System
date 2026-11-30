/**
 * "Ordered by" display: the receptionist account that created a laboratory order. Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { accountCodeOf, orderedByName, orderedByRole, orderedByText, orderedByTitle, originDeskText } from "../src/features/lm/utils/orderedBy.js";

test("the desk an order was raised from; nothing for an older order without one", () => {
  assert.equal(originDeskText("general"), "Ordered from General OPD");
  assert.equal(originDeskText("emergency"), "Ordered from Emergency OPD");
  assert.equal(originDeskText("specialist"), "Ordered from Specialist OPD");
  assert.equal(originDeskText("laboratory"), "Ordered from Laboratory");
  assert.equal(originDeskText(null), "");
  assert.equal(originDeskText(undefined), "");
});

const ob = { accountId: "5f1c2d3e-aaaa-bbbb-cccc-000000000001", accountCode: "5F1C2D3E", name: "Asma Khan", username: "asma", role: "staff", staffRole: "receptionist" };

test("name and short account id on one line; full id, username and role in the tooltip", () => {
  assert.equal(orderedByText(ob), "Asma Khan (ID 5F1C2D3E)");
  assert.equal(orderedByRole(ob), "Receptionist");
  const t = orderedByTitle(ob);
  assert.ok(t.includes(ob.accountId) && t.includes("Username: asma") && t.includes("Role: Receptionist"));
});

test("older payloads without a code derive it from the id; missing name falls back to the username", () => {
  assert.equal(accountCodeOf({ accountId: "abc-def-123456789" }), "ABCDEF12");
  assert.equal(orderedByName({ accountId: "x1", username: "desk2" }), "desk2");
  assert.equal(orderedByName({ accountId: "x1" }), "Unknown account");
});

test("Super Admin, unknown role and no creator at all", () => {
  assert.equal(orderedByRole({ accountId: "admin-1", role: "admin" }), "Super Admin");
  assert.equal(orderedByRole({ accountId: "x1", role: "staff", staffRole: null }), "", "a role that was not recorded is not guessed");
  assert.equal(orderedByText(null), "Not recorded");
  assert.equal(orderedByText({}), "Not recorded");
  assert.equal(orderedByRole(undefined), "");
  assert.ok(orderedByTitle(null).includes("not recorded"));
});
