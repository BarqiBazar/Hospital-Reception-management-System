const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * POST /admin/register has no login in front of it, and an administrator can download and restore the whole database.
 * It may only create the FIRST administrator, and only for someone sitting at the server computer.
 */

const adminViews = {
  "admin/byEmail": (docs, opts) =>
    docs.filter((d) => d.email === opts.key).map((d) => ({ id: d._id, key: d.email, doc: { ...d } })),
};

const designDoc = { _id: "_design/admin", _rev: "1-x" };
const seeded = { _id: "superadmin", _rev: "1-x", email: "admin@hospital.test", role: "admin" };

const register = async (docs, remoteAddress, headers = {}) => {
  const dbAdmin = new FakeDb(adminViews).seed(docs);
  mockDbConfig({ dbAdmin });
  const { registerAdmin } = freshRequire("controllers/admin.controller");
  const res = mockRes();
  const body = { name: "New Admin", email: "new@example.com", password: "long-enough-password" };
  await registerAdmin({ body, headers, socket: { remoteAddress } }, res);
  return { res, admins: dbAdmin.all().filter((d) => d.role === "admin") };
};

test("refused once an administrator exists, even from the server computer", async () => {
  const { res, admins } = await register([designDoc, seeded], "127.0.0.1");
  assert.equal(res.statusCode, 403);
  assert.deepEqual(admins.map((a) => a._id), ["superadmin"]);
});

test("refused from another computer, even when there is no administrator yet", async () => {
  const { res, admins } = await register([designDoc], "192.168.1.50");
  assert.equal(res.statusCode, 403);
  assert.equal(admins.length, 0);
});

test("a forwarding header cannot pretend to be the server computer", async () => {
  const { res } = await register([designDoc], "192.168.1.50", { "x-forwarded-for": "127.0.0.1" });
  assert.equal(res.statusCode, 403);
});

for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
  test(`the first administrator can be created from this computer (${address})`, async () => {
    const { res, admins } = await register([designDoc], address);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(admins.length, 1);
    assert.notEqual(admins[0].password, "long-enough-password");
  });
}
