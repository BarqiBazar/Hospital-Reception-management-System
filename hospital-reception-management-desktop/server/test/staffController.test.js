const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Staff create/update — the controller where every reported bug of this session lived:
 *   • a design-doc view that did not exist, so ANY username/CNIC/contact change returned a blanket
 *     500 "Error editing staff details" that named nothing;
 *   • duplicate errors that would not say WHICH field clashed;
 *   • `allowedOpds` never persisted, so multi-desk access looked saved and was not;
 *   • a blank password on edit silently becoming the new password.
 */

// The one index staff uniqueness is allowed to use: [adminId, value] over username / cnic / contact.
const staffViews = {
  "staff/byAdminIdUsernameCnicAndContactNumber": (docs, opts) => {
    const [admin, value] = opts.key || [];
    return docs
      .filter((d) => d.adminId === admin && [d.username, d.cnic, d.contactNumber].includes(value))
      .map((d) => ({ id: d._id, key: opts.key, value: null }));
  },
  "staff/byUserIdAndId": (docs, opts) => {
    const [admin, id] = opts.key || [];
    return docs.filter((d) => d.adminId === admin && d._id === id).map((d) => ({ id: d._id, doc: { ...d }, value: { ...d } }));
  },
  "staff/byAdminId": (docs, opts) =>
    docs.filter((d) => d.adminId === opts.key).map((d) => ({ id: d._id, value: { ...d } })),
};

const existing = {
  _id: "s-1", _rev: "1-x", adminId: "admin-1", name: "Adnan Lone", username: "adnan",
  cnic: "11111-1111111-1", contactNumber: "0300-1111111", password: "HASHED-ORIGINAL",
  staffRole: "receptionist", allowedOpds: ["general"], opdType: "general",
  permissions: { feecollection: { create: true, view: true } },
};
const other = {
  _id: "s-2", _rev: "1-x", adminId: "admin-1", name: "Kashif", username: "kashif",
  cnic: "22222-2222222-2", contactNumber: "0300-2222222", password: "H2", staffRole: "receptionist",
};

const load = (seed = [existing, other]) => {
  const dbStaff = new FakeDb(staffViews).seed(seed.map((d) => ({ ...d })));
  mockDbConfig({ dbStaff, dbAdmin: new FakeDb(), dbTransactions: new FakeDb(), dbPatients: new FakeDb() });
  const controller = freshRequire("controllers/staff.controller");
  return { dbStaff, controller };
};

const superAdmin = { role: "admin", _id: "admin-1" };
const runUpdate = async (body, seed) => {
  const { dbStaff, controller } = load(seed);
  const res = mockRes();
  await controller.editStaff({ user: superAdmin, params: { id: body.id }, body }, res);
  return { res, dbStaff };
};

test("changing a username no longer 500s (the missing-view bug)", async () => {
  const { res, dbStaff } = await runUpdate({
    id: "s-1", name: "Adnan Lone", username: "adnan.lone", staffRole: "receptionist",
    permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 200, `expected success, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
  assert.equal(dbStaff.docs.get("s-1").username, "adnan.lone");
  // And it used the index that actually exists.
  assert.ok(dbStaff.calls.some((c) => c.name === "staff/byAdminIdUsernameCnicAndContactNumber"));
});

test("a clashing username is refused, and the response names the field", async () => {
  const { res } = await runUpdate({
    id: "s-1", name: "Adnan Lone", username: "kashif", staffRole: "receptionist",
    permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.field, "username");
  assert.match(res.body.message, /kashif/);
});

test("a clashing CNIC is refused and named as the CNIC, not as 'one of three fields'", async () => {
  const { res } = await runUpdate({
    id: "s-1", name: "Adnan Lone", cnic: "22222-2222222-2", staffRole: "receptionist",
    permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.field, "cnic");
});

test("keeping your own username is not a clash with yourself", async () => {
  const { res } = await runUpdate({
    id: "s-1", name: "Adnan Renamed", username: "adnan", cnic: "11111-1111111-1",
    contactNumber: "0300-1111111", staffRole: "receptionist", permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 200);
});

test("multi-desk access is actually persisted", async () => {
  const { res, dbStaff } = await runUpdate({
    id: "s-1", name: "Adnan Lone", staffRole: "receptionist",
    allowedOpds: ["general", "laboratory"], opdType: "general", permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(dbStaff.docs.get("s-1").allowedOpds, ["general", "laboratory"]);
});

test("an omitted password keeps the existing one; a blank one does not wipe it", async () => {
  for (const body of [
    { id: "s-1", name: "Adnan Lone", staffRole: "receptionist", permissions: existing.permissions },
    { id: "s-1", name: "Adnan Lone", password: "", staffRole: "receptionist", permissions: existing.permissions },
  ]) {
    const { res, dbStaff } = await runUpdate(body);
    assert.equal(res.statusCode, 200);
    assert.equal(dbStaff.docs.get("s-1").password, "HASHED-ORIGINAL");
  }
});

test("a too-short password is refused rather than hashed", async () => {
  const { res, dbStaff } = await runUpdate({
    id: "s-1", name: "Adnan Lone", password: "123", staffRole: "receptionist", permissions: existing.permissions,
  });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.field, "password");
  assert.equal(dbStaff.docs.get("s-1").password, "HASHED-ORIGINAL");
});

test("creating a staff member validates before writing anything", async () => {
  const cases = [
    [{ name: "", username: "x", password: "Passw0rd" }, "name"],
    [{ name: "X", username: "", password: "Passw0rd" }, "username"],
    [{ name: "X", username: "x", password: "123" }, "password"],
  ];
  for (const [body, field] of cases) {
    const { dbStaff, controller } = load();
    const res = mockRes();
    await controller.createStaffMember({ user: superAdmin, body: { ...body, staffRole: "receptionist" } }, res);
    assert.equal(res.statusCode, 400, `expected ${field} to be rejected`);
    assert.equal(res.body.field, field);
    assert.equal(dbStaff.docs.size, 2, "nothing should have been written");
  }
});

test("a new staff member keeps every desk they were given", async () => {
  const { dbStaff, controller } = load();
  const res = mockRes();
  await controller.createStaffMember({
    user: superAdmin,
    body: {
      name: "New Desk", username: "newdesk", password: "Passw0rd", cnic: "33333-3333333-3",
      contactNumber: "0300-3333333", staffRole: "receptionist",
      allowedOpds: ["emergency", "specialist"], opdType: "emergency",
      permissions: { feecollection: { create: true } },
    },
  }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const created = dbStaff.all().find((d) => d.username === "newdesk");
  assert.deepEqual(created.allowedOpds, ["emergency", "specialist"]);
  assert.equal(created.opdType, "emergency");
});
