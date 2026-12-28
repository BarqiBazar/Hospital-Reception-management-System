const { test } = require("node:test");
const assert = require("node:assert");
const { PERMISSIONS, can, describe, hospitalIdOf } = require("../../lm/authorization/access");
const { requirePermission } = require("../../lm/authorization/requirePermission");
const { mockRes } = require("../helpers/fakeDb");

const superAdmin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const technician = { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders: { view: true }, labreports: { view: true } } };
const technicianNoFlags = { _id: "t-2", adminId: "admin-1", staffRole: "lab_technician", permissions: {} };
const receptionistReports = { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { labreports: { view: true, edit: true }, feecollection: { create: true } } };
const receptionistPlain = { _id: "r-2", adminId: "admin-1", staffRole: "receptionist", permissions: { feecollection: { create: true } } };
const medicalSuperintendent = { _id: "ms-1", adminId: "admin-1", staffRole: "admin", permissions: { staff: { view: true }, patientflow: { view: true } } };
const accountant = { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } };

const ADMIN_ONLY = ["lms.audit.view", "lms.backup.view", "lms.backup.manage", "lms.sync.run"];

// The technician's daily work: the Super Admin runs the laboratory but does not do this work (server-enforced, not only hidden).
const TECHNICIAN_WORK = ["lms.orders.view", "lms.samples.view", "lms.samples.create", "lms.samples.edit", "lms.results.view", "lms.results.enter", "lms.results.correct", "lms.reports.worklist", "lms.reports.approve"];

test("the Super Admin (role admin) holds every LM permission EXCEPT the technician's daily work", () => {
  for (const p of Object.keys(PERMISSIONS)) assert.equal(can(superAdmin, p), !TECHNICIAN_WORK.includes(p), p);
  for (const p of ["lms.config.manage", "lms.config.view", "lms.dashboard.admin", "lms.reports.admin", "lms.audit.view", "lms.backup.manage", "lms.sync.run"]) assert.equal(can(superAdmin, p), true, p);
});

test("the technician's work rules are exactly the ones marked work:true (nothing else is hidden from the Super Admin)", () => {
  assert.deepEqual(Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].work).sort(), [...TECHNICIAN_WORK].sort());
});

test("the Medical Superintendent (staffRole admin) and the Accountant get NO LM permission except asking who they are", () => {
  for (const u of [medicalSuperintendent, accountant]) {
    for (const p of Object.keys(PERMISSIONS)) assert.equal(can(u, p), p === "lms.me", `${u.staffRole} ${p}`);
  }
});

test("staffRole 'admin' is never treated as the Super Admin", () => {
  assert.equal(can({ ...medicalSuperintendent, role: undefined }, "lms.backup.manage"), false);
  assert.equal(describe(medicalSuperintendent).role, "other");
});

test("the technician gets only the permissions the Administrator flagged, and never an admin-only one", () => {
  assert.equal(can(technician, "lms.orders.view"), true);
  assert.equal(can(technician, "lms.reports.view"), true);
  assert.equal(can(technician, "lms.reports.confirm"), false);
  for (const p of ADMIN_ONLY) assert.equal(can(technician, p), false, p);
  for (const p of Object.keys(PERMISSIONS)) assert.equal(can(technicianNoFlags, p), p === "lms.me", p);
});

test("lab flags only count for the technician role, not for a receptionist who happens to carry them", () => {
  const sneaky = { ...receptionistPlain, permissions: { laborders: { view: true } } };
  assert.equal(can(sneaky, "lms.orders.view"), false);
  assert.equal(can(sneaky, "lms.reports.view"), false, "no labreports flag, no report access");
});

test("a receptionist sees finalized reports only through labreports flags and has no laboratory management", () => {
  assert.equal(can(receptionistReports, "lms.reports.view"), true);
  assert.equal(can(receptionistReports, "lms.reports.confirm"), true);
  for (const p of ["lms.orders.view", ...ADMIN_ONLY]) assert.equal(can(receptionistReports, p), false, p);
  for (const p of Object.keys(PERMISSIONS)) assert.equal(can(receptionistPlain, p), p === "lms.me", p);
});

test("confirming receipt is the receptionist's act: the technician cannot, even if the flag is set on the account", () => {
  const t = { ...technician, permissions: { labreports: { view: true, edit: true } } };
  assert.equal(can(t, "lms.reports.confirm"), false);
  assert.equal(can(t, "lms.reports.view"), true);
});

test("flags must be exactly true: truthy strings and numbers do not grant access", () => {
  for (const v of ["true", 1, "yes", {}]) {
    assert.equal(can({ ...technician, permissions: { laborders: { view: v } } }, "lms.orders.view"), false, String(v));
  }
});

test("deny by default: unknown permission, no user, hostile user objects", () => {
  assert.equal(can(superAdmin, "lm.nonexistent"), false);
  assert.equal(can(null, "lms.me"), false);
  assert.equal(can(undefined, "lms.orders.view"), false);
  assert.equal(can({ role: "ADMIN" }, "lms.audit.view"), false, "role must match exactly");
  assert.equal(can({ role: ["admin"] }, "lms.audit.view"), false);
  assert.equal(can({ staffRole: "lab_technician", permissions: null }, "lms.orders.view"), false);
});

test("hospital scope: the Super Admin's own _id, staff accounts' adminId", () => {
  assert.equal(hospitalIdOf(superAdmin), "admin-1");
  assert.equal(hospitalIdOf(technician), "admin-1");
  assert.equal(hospitalIdOf({ staffRole: "lab_technician" }), null);
  assert.equal(hospitalIdOf(null), null);
});

test("requirePermission: 401 without a user, 403 without the permission, next() with it and scope attached", () => {
  const run = (user, perm) => {
    const req = { user }; const res = mockRes(); let called = false;
    requirePermission(perm)(req, res, () => { called = true; });
    return { res, called, req };
  };
  assert.equal(run(undefined, "lms.orders.view").res.statusCode, 401);
  const denied = run(accountant, "lms.orders.view");
  assert.equal(denied.res.statusCode, 403); assert.equal(denied.called, false); assert.equal(denied.res.body.code, "LMS_FORBIDDEN");
  const ok = run(technician, "lms.orders.view");
  assert.equal(ok.called, true); assert.equal(ok.req.lm.hospitalId, "admin-1"); assert.equal(ok.req.lm.user._id, "t-1");
  assert.equal(run(superAdmin, "lm.nonexistent").res.statusCode, 403, "unknown permission is refused");
  assert.equal(run({ staffRole: "lab_technician", permissions: { laborders: { view: true } } }, "lms.orders.view").res.statusCode, 403, "no hospital scope");
});

test("describe() lists what the interface may show", () => {
  assert.deepEqual(describe(superAdmin).permissions.sort(), Object.keys(PERMISSIONS).filter((p) => !TECHNICIAN_WORK.includes(p)).sort());
  assert.equal(describe(technician).role, "laboratory_technician");
  assert.deepEqual(describe(accountant).permissions, ["lms.me"]);
});

// ---- permissions of STAFF come from the verified token, because HMS strips them from req.user -------------------
const jwt = require("jsonwebtoken");
const { effectiveUser } = require("../../lm/authorization/requirePermission");

const withSecret = (fn) => { const prev = process.env.JWT_SECRET; process.env.JWT_SECRET = "unit-test-secret"; try { return fn(); } finally { if (prev === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prev; } };
const staffReq = (permissions, { secret = "unit-test-secret", header } = {}) => {
  // req.user exactly as HMS builds it for staff: the document WITHOUT password, token and permissions.
  const token = jwt.sign({ id: "t-1", username: "tech", permissions }, secret);
  return { user: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", username: "tech" }, headers: { authorization: header || `Bearer ${token}` } };
};
const guard = (req, perm) => withSecret(() => { const res = mockRes(); let called = false; requirePermission(perm)(req, res, () => { called = true; }); return { res, called, req }; });

test("STAFF PERMISSIONS: read from the verified token when req.user has none (as HMS builds it)", () => {
  const ok = guard(staffReq({ laborders: { view: true } }), "lms.orders.view");
  assert.equal(ok.called, true);
  assert.deepEqual(ok.req.lm, { hospitalId: "admin-1", user: { ...ok.req.user, permissions: { laborders: { view: true } } } });
  assert.equal(guard(staffReq({ laborders: { view: false } }), "lms.orders.view").res.statusCode, 403);
  assert.equal(guard(staffReq({}), "lms.orders.view").res.statusCode, 403);
});

test("STAFF PERMISSIONS: a token signed with another secret, a missing token or garbage grant nothing", () => {
  assert.equal(guard(staffReq({ laborders: { view: true } }, { secret: "attacker-secret" }), "lms.orders.view").res.statusCode, 403);
  assert.equal(guard({ user: staffReq({}).user, headers: {} }, "lms.orders.view").res.statusCode, 403);
  assert.equal(guard({ user: staffReq({}).user }, "lms.orders.view").res.statusCode, 403);
  assert.equal(guard(staffReq({ laborders: { view: true } }, { header: "Bearer not.a.jwt" }), "lms.orders.view").res.statusCode, 403);
  assert.equal(guard(staffReq({ laborders: { view: true } }, { header: "Basic abc" }), "lms.orders.view").res.statusCode, 403);
});

test("STAFF PERMISSIONS: a token claiming permissions as a non-object grants nothing", () => {
  assert.equal(guard(staffReq("laborders.view"), "lms.orders.view").res.statusCode, 403);
  assert.equal(guard(staffReq(["laborders"]), "lms.orders.view").res.statusCode, 403);
});

test("STAFF PERMISSIONS: the Super Admin needs no token permissions; role is never taken from the token", () => {
  assert.equal(effectiveUser({ user: superAdmin, headers: {} }).role, "admin");
  const forged = jwt.sign({ id: "t-1", role: "admin", permissions: { laborders: { view: true } } }, "unit-test-secret");
  const r = guard({ user: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician" }, headers: { authorization: `Bearer ${forged}` } }, "lms.backup.manage");
  assert.equal(r.res.statusCode, 403, "a role claim inside the token does not make a staff account the Super Admin");
});
