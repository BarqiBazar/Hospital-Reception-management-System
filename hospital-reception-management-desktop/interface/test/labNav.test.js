import { test } from "node:test";
import assert from "node:assert";
import { labNavItems, labLanding, canUseLabApp, LAB_PATHS } from "../src/lab/labNav.js";

const admin = { role: "admin", permissions: {} };
const tech = (laborders) => ({ role: "staff", staffRole: "lab_technician", permissions: { laborders } });
const labels = (u) => labNavItems(u).map((i) => i.label);

test("who may use the Laboratory app: Super Admin and the laboratory technician only", () => {
  assert.equal(canUseLabApp(admin), true);
  assert.equal(canUseLabApp(tech({ view: true })), true);
  for (const staffRole of ["receptionist", "accountant", "admin", undefined]) assert.equal(canUseLabApp({ role: "staff", staffRole, permissions: { laborders: { view: true } } }), false, String(staffRole));
  assert.equal(canUseLabApp(null), false);
});

test("Super Admin sees every laboratory screen, including configuration and backup", () => {
  assert.deepEqual(labels(admin), ["Dashboard", "Lab Orders", "Samples", "Results", "Reports", "Configuration", "Lab Backup"]);
});

test("technician sees the working screens, never configuration or backup", () => {
  assert.deepEqual(labels(tech({ view: true })), ["Dashboard", "Lab Orders", "Samples", "Results", "Reports"]);
  assert.deepEqual(labels(tech({ create: true })), [], "create without view opens nothing");
});

test("an account that may not use the app gets no links and no landing page", () => {
  const recep = { role: "staff", staffRole: "receptionist", permissions: { labreports: { view: true } } };
  assert.deepEqual(labNavItems(recep), []);
  assert.equal(labLanding(recep), null);
  assert.equal(labLanding(null), null);
});

test("landing page is the first allowed screen", () => {
  assert.equal(labLanding(admin), LAB_PATHS.dashboard);
  assert.equal(labLanding(tech({ view: true })), LAB_PATHS.dashboard);
});
