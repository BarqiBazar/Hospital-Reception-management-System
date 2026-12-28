/**
 * WHO CAN OPEN WHAT.
 *
 * This map is enforced in three places (the route guard, the navbar and the post-login redirect), so a
 * mistake here is either a locked-out user or — worse — a receptionist reaching a screen that lets them
 * change what the hospital charges. Neither raises an error; both are found by a person complaining.
 *
 * The case that made these tests necessary: `/patient-flow` was gated on "staff.view", which ALSO opens
 * /staff, /staff-overview and /hospital-setup. Giving an accountant the arrival graphs therefore meant
 * giving them user management. It now carries its own narrow key, and the route accepts EITHER — so the
 * Medical Superintendent accounts already holding "staff.view" keep working with no migration. That
 * "either" is the fragile part, and it is what most of this file pins down.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { canAccessRoute, resolveLandingRoute, hasAnyPermission, routePermissions, adminCanOpen, ADMIN_HIDDEN_ROUTES } from "../src/conf/routePermissions.js";

// The accountant, as seeded and as migrated onto existing installs.
const ACCOUNTANT = {
  transactions: { view: true },
  reconciliation: { create: true, view: true },
  financialreports: { create: true, view: true },
  salesummary: { create: true, view: true },
  dashboard: { view: true },
  settings: { view: true },
  healthcard: { create: true, view: true },
  patientflow: { view: true },
};

// The Medical Superintendent, whose account predates the narrow key.
const MS = {
  staff: { view: true, create: true },
  dashboard: { view: true },
  transactions: { view: true },
  patients: { view: true },
};

const RECEPTIONIST = {
  feecollection: { create: true },
  transactions: { view: true },
  patients: { view: true, create: true },
};

test("an accountant reaches Health Card claims", () => {
  assert.equal(canAccessRoute("/health-card", ACCOUNTANT), true);
});

test("an accountant reaches Patient Flow", () => {
  assert.equal(canAccessRoute("/patient-flow", ACCOUNTANT), true);
});

test("...WITHOUT gaining user management or fee configuration", () => {
  // The whole reason /patient-flow stopped borrowing "staff.view".
  assert.equal(canAccessRoute("/staff", ACCOUNTANT), false);
  assert.equal(canAccessRoute("/staff-overview", ACCOUNTANT), false);
  assert.equal(canAccessRoute("/hospital-setup", ACCOUNTANT), false);
  assert.equal(canAccessRoute("/system", ACCOUNTANT), false);
});

test("an existing MS keeps Patient Flow on the old key alone — no migration needed", () => {
  assert.equal(MS.patientflow, undefined, "this account deliberately has no patientflow key");
  assert.equal(canAccessRoute("/patient-flow", MS), true);
  assert.equal(canAccessRoute("/hospital-setup", MS), true);
});

test("a receptionist reaches neither", () => {
  assert.equal(canAccessRoute("/patient-flow", RECEPTIONIST), false);
  assert.equal(canAccessRoute("/health-card", RECEPTIONIST), false);
  assert.equal(canAccessRoute("/staff", RECEPTIONIST), false);
});

test("a receptionist still reaches their own desk", () => {
  assert.equal(canAccessRoute("/registration", RECEPTIONIST), true);
  assert.equal(canAccessRoute("/transactions", RECEPTIONIST), true);
  assert.equal(canAccessRoute("/", RECEPTIONIST), true);        // open route
  assert.equal(canAccessRoute("/my-ledger", RECEPTIONIST), true);
});

test("an empty permission map opens nothing but the open routes", () => {
  assert.equal(canAccessRoute("/patient-flow", {}), false);
  assert.equal(canAccessRoute("/health-card", {}), false);
  assert.equal(canAccessRoute("/", {}), true);
});

test("an unknown path is denied rather than allowed by default", () => {
  assert.equal(canAccessRoute("/not-a-real-route", ACCOUNTANT), false);
});

test("multi-key routes are declared as arrays and single-key ones as strings", () => {
  // Guards the shape `allows()` and LIVE_MODULES both depend on.
  for (const [route, key] of Object.entries(routePermissions)) {
    const keys = Array.isArray(key) ? key : [key];
    assert.ok(keys.length > 0, `${route} has no permission key`);
    for (const k of keys) {
      assert.equal(typeof k, "string", `${route} key must be a string`);
      assert.match(k, /^[a-z]+\.[a-z]+$/, `${route} key "${k}" is not module.action`);
    }
  }
});

test("hasAnyPermission survives the array-valued route without throwing", () => {
  // It builds its module set from every value in the map; `k.split` on an array would throw.
  assert.equal(hasAnyPermission(ACCOUNTANT), true);
  assert.equal(hasAnyPermission({}), false);
  assert.equal(hasAnyPermission({ patientflow: { view: true } }), true);
  // A retired flag alone is not access.
  assert.equal(hasAnyPermission({ settings: { view: true } }), false);
});

test("everyone lands somewhere they can actually open", () => {
  for (const [role, perms] of [["accountant", ACCOUNTANT], ["admin", MS], ["receptionist", RECEPTIONIST]]) {
    const landing = resolveLandingRoute(perms, role);
    assert.equal(canAccessRoute(landing, perms), true, `${role} was sent to ${landing}, which it cannot open`);
  }
});

// ---- Laboratory module (LM) -------------------------------------------------------------------------
// The technician holds only the laboratory flags; every other role is refused. The server enforces the same
// rules (these tests pin the screen guard, the navbar and the post-login redirect, which all use this map).
const TECHNICIAN = { laborders: { view: true }, labreports: { view: true } };

test("the laboratory technician opens the lab worklist and nothing else", () => {
  assert.equal(canAccessRoute("/lms/orders", TECHNICIAN), true);
  for (const path of ["/registration", "/patients", "/transactions", "/staff", "/hospital-setup", "/system", "/dashboard", "/reconciliation", "/lms/backup"]) {
    assert.equal(canAccessRoute(path, TECHNICIAN), false, path);
  }
});

test("the Medical Superintendent, accountant and receptionist cannot open the lab worklist or the lab backup page", () => {
  for (const [who, perms] of [["MS", MS], ["accountant", ACCOUNTANT], ["receptionist", RECEPTIONIST]]) {
    assert.equal(canAccessRoute("/lms/orders", perms), false, `${who} /lms/orders`);
    assert.equal(canAccessRoute("/lms/backup", perms), false, `${who} /lms/backup`);
  }
});

test("lab backup is Super Admin only: no staff permission maps to it", () => {
  assert.equal(routePermissions["/lms/backup"], undefined);
  assert.equal(canAccessRoute("/lms/backup", { laborders: { view: true }, labreports: { view: true, edit: true }, staff: { view: true }, system: { view: true } }), false);
});

test("the technician lands on the lab worklist after signing in", () => {
  assert.equal(resolveLandingRoute(TECHNICIAN, "lab_technician"), "/lms/orders");
});

test("existing roles keep their landing page", () => {
  assert.equal(resolveLandingRoute(RECEPTIONIST, "receptionist"), "/");
  assert.equal(resolveLandingRoute(ACCOUNTANT, "accountant"), "/");
});

test("a technician with only laboratory permissions counts as having access", () => {
  assert.equal(hasAnyPermission(TECHNICIAN), true);
  assert.equal(hasAnyPermission({ labreports: { view: true } }), true, "labreports.view opens the reception Lab Reports screen (Phase 5)");
});

// ---- Laboratory configuration and samples (Phase 3) ---------------------------------------------------------------
test("the technician also opens the samples screen; configuration and backup stay Super Admin only", () => {
  const TECH = { laborders: { view: true, create: true, edit: true }, labreports: { view: true } };
  assert.equal(canAccessRoute("/lms/samples", TECH), true);
  assert.equal(canAccessRoute("/lms/orders", TECH), true);
  assert.equal(canAccessRoute("/lms/config", TECH), false, "no technician flag opens the configuration screen");
  assert.equal(routePermissions["/lms/config"], undefined);
  assert.equal(routePermissions["/lms/backup"], undefined);
  for (const [who, perms] of [["MS", MS], ["accountant", ACCOUNTANT], ["receptionist", RECEPTIONIST]]) {
    for (const path of ["/lms/samples", "/lms/config", "/lms/orders", "/lms/backup"]) assert.equal(canAccessRoute(path, perms), false, `${who} ${path}`);
  }
});

test("a technician without the view flag cannot open the sample screens even with create/edit flags", () => {
  assert.equal(canAccessRoute("/lms/samples", { laborders: { create: true, edit: true } }), false);
  assert.equal(canAccessRoute("/lms/orders", { laborders: { create: true, edit: true } }), false);
});
// ---- Result entry (Phase 4) ----------------------------------------------------------------------------------------------
test("the technician opens the Results screen with the view flag; create/edit alone do not open it; no other role does", () => {
  const TECH = { laborders: { view: true, create: true, edit: true } };
  assert.equal(canAccessRoute("/lms/results", TECH), true);
  assert.equal(canAccessRoute("/lms/results", { laborders: { view: true } }), true, "view-only technicians can search and read results");
  assert.equal(canAccessRoute("/lms/results", { laborders: { create: true, edit: true } }), false);
  for (const [who, perms] of [["MS", MS], ["accountant", ACCOUNTANT], ["receptionist", RECEPTIONIST]]) assert.equal(canAccessRoute("/lms/results", perms), false, who);
});
// ---- Laboratory reports (Phase 5) ------------------------------------------------------------------------------------
test("the technician opens the Reports worklist with laborders.view; reception opens Lab Reports with labreports.view; nobody else does", () => {
  assert.equal(canAccessRoute("/lms/reports", { laborders: { view: true } }), true);
  assert.equal(canAccessRoute("/lms/reports", { laborders: { create: true, edit: true } }), false);
  assert.equal(canAccessRoute("/lms/reports", { labreports: { view: true } }), false, "reception flags do not open the laboratory worklist");
  assert.equal(canAccessRoute("/lms/lab-reports", { labreports: { view: true } }), true);
  assert.equal(canAccessRoute("/lms/lab-reports", { labreports: { edit: true } }), false);
  assert.equal(canAccessRoute("/lms/lab-reports", { laborders: { view: true, create: true, edit: true } }), false, "laborders flags do not open the reception screen");
  for (const [who, perms] of [["MS", MS], ["accountant", ACCOUNTANT]]) { assert.equal(canAccessRoute("/lms/reports", perms), false, who); assert.equal(canAccessRoute("/lms/lab-reports", perms), false, who); }
});

test("laboratory dashboard: technician with laborders.view only; reception, MS and accountant cannot open it", () => {
  assert.equal(canAccessRoute("/lms/dashboard", { laborders: { view: true } }), true);
  assert.equal(canAccessRoute("/lms/dashboard", { laborders: { create: true } }), false);
  assert.equal(canAccessRoute("/lms/dashboard", { labreports: { view: true } }), false);
  assert.equal(canAccessRoute("/lms/dashboard", MS), false);
  assert.equal(canAccessRoute("/lms/dashboard", ACCOUNTANT), false);
});

// The Administrator's Laboratory Reports page: Super Admin only (the Super Admin bypasses the map, so ABSENCE from it is the lock).
test("Laboratory Reports (administrator page) is reachable by no staff permission set; the reception page needs labreports.view", () => {
  assert.equal(routePermissions["/lms/admin-reports"], undefined);
  const everything = { laborders: { view: true, create: true, edit: true }, labreports: { view: true, edit: true }, staff: { view: true }, system: { view: true }, financialreports: { view: true }, feecollection: { view: true, create: true } };
  assert.equal(canAccessRoute("/lms/admin-reports", everything), false, "not even a fully-permissioned staff account opens it");
  assert.equal(canAccessRoute("/lms/lab-reports", { labreports: { view: true } }), true);
  assert.equal(canAccessRoute("/lms/lab-reports", { laborders: { view: true } }), false, "the technician flags do not open the reception report page");
  assert.equal(canAccessRoute("/lms/lab-reports", {}), false);
});

// ---- Role split for the laboratory: the technician works, reception reads reports, the Super Admin runs the lab but does not work it ----
test("the Super Admin does not open Lab Orders, Samples, Results or the Reports worklist; every other laboratory and HMS screen stays open", () => {
  assert.deepEqual([...ADMIN_HIDDEN_ROUTES].sort(), ["/lms/orders", "/lms/reports", "/lms/results", "/lms/samples"]);
  for (const p of ADMIN_HIDDEN_ROUTES) assert.equal(adminCanOpen(p), false, p);
  for (const p of ["/lms/dashboard", "/lms/config", "/lms/backup", "/lms/admin-reports", "/lms/lab-reports", "/", "/staff", "/hospital-setup", "/transactions", "/system", "/patients"]) assert.equal(adminCanOpen(p), true, p);
});

test("the technician still opens the four work screens (the hiding is for the Super Admin only)", () => {
  const TECH = { laborders: { view: true, create: true, edit: true }, labreports: { view: true } };
  for (const p of ADMIN_HIDDEN_ROUTES) assert.equal(canAccessRoute(p, TECH), true, p);
});

test("a receptionist with labreports.view (their default) opens the reception Laboratory Reports page and none of the technician screens", () => {
  const REC = { feecollection: { create: true, view: true }, labreports: { view: true } };
  assert.equal(canAccessRoute("/lms/lab-reports", REC), true);
  for (const p of [...ADMIN_HIDDEN_ROUTES, "/lms/dashboard", "/lms/config", "/lms/backup", "/lms/admin-reports"]) assert.equal(canAccessRoute(p, REC), false, p);
});
