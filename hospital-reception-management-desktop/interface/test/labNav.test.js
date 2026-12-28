import { test } from "node:test";
import assert from "node:assert";
import { labNavItems, labLanding, canUseLabApp, LAB_PATHS } from "../src/lab/labNav.js";

const admin = { role: "admin", permissions: {} };
const tech = (laborders) => ({ role: "staff", staffRole: "lab_technician", permissions: { laborders } });
const labels = (u) => labNavItems(u).map((i) => i.label);

test("who may use the Laboratory app: the laboratory technician ONLY", () => {
  assert.equal(canUseLabApp(tech({ view: true })), true);
  for (const staffRole of ["receptionist", "accountant", "admin", undefined]) assert.equal(canUseLabApp({ role: "staff", staffRole, permissions: { laborders: { view: true } } }), false, String(staffRole));
  assert.equal(canUseLabApp(null), false);
});

test("the Super Admin does not use the Laboratory app: no access, no links, no landing page (their lab pages are on the Server Station)", () => {
  assert.equal(canUseLabApp(admin), false);
  assert.equal(canUseLabApp({ ...admin, staffRole: "lab_technician" }), false, "an admin record is never a technician");
  assert.deepEqual(labNavItems(admin), []);
  assert.equal(labLanding(admin), null);
});

test("technician sees the working screens, never configuration or backup", () => {
  assert.deepEqual(labels(tech({ view: true })), ["Dashboard", "Lab Orders", "Samples", "Results", "Reports"]);
  assert.deepEqual(labels(tech({ create: true })), [], "create without view opens nothing");
  assert.equal("config" in LAB_PATHS || "backup" in LAB_PATHS, false, "the Laboratory app has no configuration or backup screens");
});

test("an account that may not use the app gets no links and no landing page", () => {
  const recep = { role: "staff", staffRole: "receptionist", permissions: { labreports: { view: true } } };
  assert.deepEqual(labNavItems(recep), []);
  assert.equal(labLanding(recep), null);
  assert.equal(labLanding(null), null);
});

test("landing page is the first allowed screen", () => {
  assert.equal(labLanding(tech({ view: true })), LAB_PATHS.dashboard);
});
