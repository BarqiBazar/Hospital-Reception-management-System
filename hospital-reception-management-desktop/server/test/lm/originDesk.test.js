/**
 * The desk a laboratory order was raised from: copied to the LM order once, shown to the technician, the ordering account
 * and the Super Admin, and no help to anyone else. Report ownership itself is unchanged (the creating account).
 */
const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { setup, tx, H, admin } = require("./phase5Env");
const { fingerprintOf, buildOrder } = require("../../lm/orders/orderService");
const { createLmRouter } = require("../../lm/routes");

const recep = (id, desk) => ({ _id: id, adminId: "admin-1", staffRole: "receptionist", name: id, username: id, allowedOpds: [desk], permissions: { labreports: { view: true } } });
const general = recep("rcp-general-1", "general");
const emergency = recep("rcp-emergency-1", "emergency");
const labDesk = recep("rcp-lab-1", "laboratory");
const deskTx = (id, user, originDesk, over = {}) => tx({
  _id: id, createdBy: user._id, createdByUser: { _id: user._id, role: "staff", name: user.name, username: user.username, staffRole: "receptionist", adminId: "admin-1" },
  ...(originDesk ? { originDesk } : {}), ...over,
});

test("the order keeps a known desk only, outside the change fingerprint", () => {
  const base = deskTx("tx-f", general, null);
  assert.equal("originDesk" in buildOrder(base, "2026-11-12T09:00:00.000Z"), false, "older visits: nothing is invented");
  assert.equal("originDesk" in buildOrder({ ...base, originDesk: "pharmacy" }, "2026-11-12T09:00:00.000Z"), false);
  assert.equal(buildOrder({ ...base, originDesk: "general" }, "2026-11-12T09:00:00.000Z").originDesk, "general");
  assert.equal(fingerprintOf({ ...base, originDesk: "general" }), fingerprintOf(base), "adding the desk must not flag existing orders as changed");
});

test("an order from the General desk: its account and the Super Admin see the report with the desk; other desks do not", async () => {
  const s = await setup();
  try {
    assert.equal((await s.orders.syncFromTransaction(deskTx("tx-g1", general, "general", { orderNumber: "G-1", patient_ref: "P-000201" }))).result, "created");
    await s.submitted("tx-g1", 1);
    const rows = async (user) => (await s.reports.deskSearch({ hospitalId: H, user })).filter((r) => r.transactionId === "tx-g1");
    const mine = await rows(general);
    assert.ok(mine.length && mine.every((r) => r.originDesk === "general"));
    assert.ok((await rows(admin)).every((r) => r.originDesk === "general"));
    for (const other of [emergency, labDesk, recep("rcp-general-2", "general")]) assert.deepEqual(await rows(other), [], other.name);
    await assert.rejects(s.reports.downloadForReception({ hospitalId: H, user: emergency, txId: "tx-g1", lineNo: 1 }), { code: "LMS_NOT_FOUND" });
    assert.ok((await s.reports.downloadForReception({ hospitalId: H, user: general, txId: "tx-g1", lineNo: 1 })).buffer.length > 0);
    assert.equal((await s.reports.adminDetail({ hospitalId: H, txId: "tx-g1", lineNo: 1 })).order.originDesk, "general");
    const worklist = await s.reports.getReport({ hospitalId: H, txId: "tx-g1", lineNo: 1 });
    assert.equal(worklist.report.originDesk, "general");
  } finally { await s.cleanup(); }
});

test("an order built without the desk gets it once from the visit; it is never replaced afterwards", async () => {
  const s = await setup();
  try {
    const first = deskTx("tx-g2", general, null, { orderNumber: "G-2" });
    await s.orders.syncFromTransaction(first);
    const get = () => s.orders.get({ hospitalId: H, orderId: "lms:order:tx-g2" });
    assert.equal((await get()).originDesk, undefined);
    assert.equal((await s.orders.syncFromTransaction({ ...first, originDesk: "general" })).result, "duplicate");
    assert.equal((await get()).originDesk, "general");
    assert.equal((await get()).reviewRequired, null);
    await s.orders.syncFromTransaction({ ...first, originDesk: "emergency" });
    assert.equal((await get()).originDesk, "general");
  } finally { await s.cleanup(); }
});

test("token status: another account's order is not found for a desk that does not work the laboratory", async () => {
  const order = { orderedBy: { accountId: general._id }, opdId: "opd-laboratory" };
  const app = express();
  app.use((req, res, next) => { req.user = [general, emergency, labDesk, admin].find((u) => u._id === req.get("x-user")); next(); });
  app.use(createLmRouter({
    orders: { get: async () => order }, audit: { record: async () => {} }, config: {}, samples: {}, results: {}, reports: {}, backup: {}, dashboard: {},
    tokenStatus: async () => ({ orderNumber: "G-1", cancelled: false, lines: [] }),
  }));
  app.use((err, req, res, next) => { res.status(err.status || 500).json({ code: err.code }); });   // eslint-disable-line no-unused-vars
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const status = async (u) => (await fetch(`http://127.0.0.1:${server.address().port}/orders/tx-g1/token-status`, { headers: { "x-user": u._id } })).status;
    assert.equal(await status(emergency), 404);
    for (const u of [general, labDesk, admin]) assert.equal(await status(u), 200, u.name);
  } finally { server.close(); }
});
