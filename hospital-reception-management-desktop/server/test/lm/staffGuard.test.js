const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("../helpers/fakeDb");
const { checkGrant, labFlags } = require("../../lm/authorization/staffGuard");

const superAdmin = { role: "admin", _id: "admin-1" };
const ms = { _id: "ms-1", adminId: "admin-1", staffRole: "admin" };

test("labFlags keeps only true flags of laboratory modules", () => {
  assert.deepEqual(labFlags({ laborders: { view: true, edit: false }, labreports: { view: true, edit: true }, patients: { view: true } }),
    { laborders: ["view"], labreports: ["edit", "view"] });
  assert.deepEqual(labFlags(null), {});
  assert.deepEqual(labFlags({ laborders: null, labx: "str" }), {});
});

test("the Super Admin may assign the technician role and lab permissions", () => {
  assert.equal(checkGrant(superAdmin, { staffRole: "lab_technician", permissions: { laborders: { view: true } } }, null), null);
});

test("the Medical Superintendent cannot create a technician or grant lab permissions", () => {
  assert.match(checkGrant(ms, { staffRole: "lab_technician" }, null), /Laboratory Technician/);
  assert.match(checkGrant(ms, { staffRole: "receptionist", permissions: { labreports: { view: true, edit: true } } }, null), /laboratory permissions/, "confirming receipt (edit) stays Super Admin only");
  assert.match(checkGrant(ms, { staffRole: "accountant", permissions: { labreports: { view: true } } }, null), /laboratory permissions/, "only a RECEPTIONIST gets the view-only baseline");
  assert.match(checkGrant(ms, { staffRole: "lab_technician" }, { staffRole: "receptionist" }), /Laboratory Technician/, "promoting an existing account");
});

test("the Medical Superintendent can still edit other details of an account that already holds lab permissions", () => {
  const existing = { staffRole: "lab_technician", permissions: { laborders: { view: true }, patients: { view: true } } };
  assert.equal(checkGrant(ms, { staffRole: "lab_technician", permissions: { laborders: { view: true }, patients: { view: false } } }, existing), null);
  assert.match(checkGrant(ms, { permissions: { laborders: { view: false } } }, existing), /change laboratory permissions/, "removing a lab flag is still a lab permission change");
  assert.equal(checkGrant(ms, { name: "x" }, existing), null, "permissions not sent = not changed");
});

test("a receptionist's view-only access to laboratory reports is a baseline the Medical Superintendent may keep or remove", () => {
  assert.equal(checkGrant(ms, { staffRole: "receptionist", permissions: { feecollection: { create: true }, labreports: { view: true, edit: false } } }, null), null);
  const existing = { staffRole: "receptionist", permissions: { labreports: { view: true } } };
  assert.equal(checkGrant(ms, { permissions: { labreports: { view: false } } }, existing), null);
});

test("ordinary (non-lab) staff management by the Medical Superintendent is unaffected", () => {
  assert.equal(checkGrant(ms, { staffRole: "receptionist", permissions: { feecollection: { create: true }, patients: { view: true } } }, null), null);
});

// ---- through the REAL staff controller ----
const views = {
  "staff/byAdminIdUsernameCnicAndContactNumber": () => [],
  "staff/byUserIdAndId": (docs, opts) => docs.filter((d) => d.adminId === (opts.key || [])[0] && d._id === (opts.key || [])[1]).map((d) => ({ id: d._id, doc: { ...d }, value: { ...d } })),
  "staff/byAdminId": (docs, opts) => docs.filter((d) => d.adminId === opts.key).map((d) => ({ id: d._id, value: { ...d } })),
};
const load = (seed = []) => {
  const dbStaff = new FakeDb(views).seed(seed);
  mockDbConfig({ dbStaff, dbAdmin: new FakeDb(), dbTransactions: new FakeDb(), dbPatients: new FakeDb() });
  return { dbStaff, controller: freshRequire("controllers/staff.controller") };
};
const body = (over = {}) => ({ name: "Lab Tech", username: "labtech", password: "secret1", cnic: "11111-1111111-1", contactNumber: "0300-0000000", staffRole: "lab_technician", permissions: { laborders: { view: true } }, ...over });

test("staff controller: the Super Admin creates the technician; the Medical Superintendent is refused", async () => {
  const a = load(); const resA = mockRes();
  await a.controller.createStaffMember({ user: superAdmin, body: body() }, resA);
  assert.equal(resA.statusCode, 201, JSON.stringify(resA.body));
  assert.equal(a.dbStaff.all()[0].staffRole, "lab_technician");
  assert.equal(a.dbStaff.all()[0].adminId, "admin-1");

  const b = load(); const resB = mockRes();
  await b.controller.createStaffMember({ user: ms, body: body() }, resB);
  assert.equal(resB.statusCode, 403);
  assert.equal(b.dbStaff.all().length, 0);
});

test("staff controller: the Medical Superintendent cannot grant lab permissions to a receptionist, but can create one without", async () => {
  const a = load(); const denied = mockRes();
  await a.controller.createStaffMember({ user: ms, body: body({ staffRole: "receptionist", username: "r1", permissions: { labreports: { view: true, edit: true } } }) }, denied);
  assert.equal(denied.statusCode, 403);
  const b = load(); const ok = mockRes();
  await b.controller.createStaffMember({ user: ms, body: body({ staffRole: "receptionist", username: "r2", permissions: { feecollection: { create: true } }, allowedOpds: ["general"], opdType: "general" }) }, ok);
  assert.equal(ok.statusCode, 201, JSON.stringify(ok.body));
});

test("staff controller: a Medical Superintendent may create a receptionist with the view-only laboratory report baseline", async () => {
  const a = load(); const res = mockRes();
  await a.controller.createStaffMember({ user: ms, body: body({ staffRole: "receptionist", username: "r3", permissions: { feecollection: { create: true }, labreports: { view: true, edit: false } }, allowedOpds: ["general"], opdType: "general" }) }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
});

test("staff controller: a Medical Superintendent cannot add a lab permission on update", async () => {
  const existing = { _id: "s-1", _rev: "1-x", adminId: "admin-1", name: "Rec", username: "rec", cnic: "2", contactNumber: "3", password: "H", staffRole: "receptionist", permissions: { feecollection: { create: true } } };
  const { controller, dbStaff } = load([existing]);
  const res = mockRes();
  await controller.editStaff({ user: ms, params: { id: "s-1" }, body: { permissions: { feecollection: { create: true }, labreports: { view: true, edit: true } } } }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(dbStaff.all()[0].permissions.labreports, undefined);
});
