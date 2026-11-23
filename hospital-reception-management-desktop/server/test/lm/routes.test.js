const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createFileStore } = require("../../lm/files/fileStore");
const { createBackupService } = require("../../lm/backup/backupService");
const { createLmRouter } = require("../../lm/routes");
const { makeTempDb, makeTempDir, labTx } = require("./helpers");

/**
 * HTTP-level tests on Express 4 (the real HMS version): every route against every kind of account.
 * Authentication is replaced by a header carrying the user object, exactly what authenticateToken would
 * have put in req.user.
 */
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  technician: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech", permissions: { laborders: { view: true } } },
  technicianNoFlags: { _id: "t-2", adminId: "admin-1", staffRole: "lab_technician", permissions: {} },
  receptionist: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { labreports: { view: true, edit: true } } },
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", permissions: { staff: { view: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  otherHospitalAdmin: { role: "admin", _id: "admin-2", name: "Other" },
};

let server; let base; let tdb; let tdir; let store; let orders;
const fetchedWindows = [];

before(async () => {
  tdb = await makeTempDb("routes");
  tdir = makeTempDir("routes-files");
  store = createLmStore({ db: tdb.db });
  const audit = createAuditService({ store });
  orders = createOrderService({ store });
  const fileStore = createFileStore({ dir: `${tdir.dir}/files` });
  const backup = createBackupService({
    store, fileStore, statusFile: `${tdir.dir}/status.json`,
    getSettings: () => ({ enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: `${tdir.dir}/backups` }),
    createTempDb: async () => { const t = await makeTempDb("rt", { withDesign: false }); return { db: t.db, destroy: t.cleanup }; },
  });
  const fetchTransactions = async (hospitalId, since) => { fetchedWindows.push({ hospitalId, since }); return [labTx({ _id: "late", orderNumber: "R-LATE" })]; };

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {                       // stand-in for HMS authenticateToken
    const h = req.headers["x-test-user"];
    if (h) req.user = USERS[h];
    next();
  });
  app.use("/lms", createLmRouter({ orders, audit, backup, fetchTransactions }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;

  await orders.syncFromTransaction(labTx({ _id: "t1", orderNumber: "R-1" }));
  await orders.syncFromTransaction(labTx({ _id: "t2", orderNumber: "R-2", status: "void" }));
  await orders.syncFromTransaction(labTx({ _id: "o2", orderNumber: "R-X", adminId: "admin-2" }));
});

after(async () => {
  await new Promise((r) => server.close(r));
  await tdb.cleanup();
  tdir.cleanup();
});

const call = async (method, path, user, body) => {
  const res = await fetch(`${base}/lms${path}`, {
    method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};

// route -> who may call it (everyone else must get 403; nobody signed in gets 401)
const ROUTES = [
  { method: "GET", path: "/me", allow: Object.keys(USERS) },
  // Lab Orders is the technician's work: the Super Admin (either hospital) is refused on the server, not just hidden in the menu.
  { method: "GET", path: "/orders", allow: ["technician"] },
  { method: "GET", path: "/orders/t1", allow: ["technician"] },
  { method: "POST", path: "/orders/reconcile", allow: ["superadmin", "otherHospitalAdmin"], body: { days: 3 } },
  { method: "GET", path: "/audit", allow: ["superadmin", "otherHospitalAdmin"] },
  { method: "GET", path: "/backup/status", allow: ["superadmin", "otherHospitalAdmin"] },
  { method: "POST", path: "/backup/run", allow: ["superadmin", "otherHospitalAdmin"], body: {} },
  { method: "POST", path: "/backup/restore-test", allow: ["superadmin", "otherHospitalAdmin"], body: {} },
  { method: "POST", path: "/backup/restore", allow: ["superadmin", "otherHospitalAdmin"], body: { confirm: "RESTORE" } },
];

test("every route refuses an unauthenticated request with 401", async () => {
  for (const r of ROUTES) assert.equal((await call(r.method, r.path, null, r.body)).status, 401, `${r.method} ${r.path}`);
});

test("PERMISSION MATRIX: every route against every account (deny by default)", async () => {
  for (const r of ROUTES) {
    for (const u of Object.keys(USERS)) {
      const res = await call(r.method, r.path, u, r.body);
      if (r.allow.includes(u)) {
        const expected404 = r.notFoundFor && r.notFoundFor.includes(u);
        assert.ok(expected404 ? res.status === 404 : res.status === 200, `${r.method} ${r.path} as ${u} should be allowed, got ${res.status} ${JSON.stringify(res.json)}`);
      } else {
        assert.equal(res.status, 403, `${r.method} ${r.path} as ${u} must be forbidden, got ${res.status}`);
      }
    }
  }
});

test("the Super Admin is refused Lab Orders on the server (and keeps configuration, backup and audit)", async () => {
  for (const u of ["superadmin", "otherHospitalAdmin"]) {
    for (const p of ["/orders", "/orders/t1"]) assert.equal((await call("GET", p, u)).status, 403, `${u} ${p}`);
  }
  assert.equal((await call("GET", "/audit", "superadmin")).status, 200);
  assert.equal((await call("GET", "/backup/status", "superadmin")).status, 200);
});

test("patient data is never cacheable", async () => {
  const r = await call("GET", "/orders", "technician");
  assert.equal(r.headers.get("cache-control"), "no-store");
});

test("/me tells the interface what the account may do", async () => {
  assert.equal((await call("GET", "/me", "technician")).json.role, "laboratory_technician");
  assert.deepEqual((await call("GET", "/me", "ms")).json.permissions, ["lms.me"]);
  assert.equal((await call("GET", "/me", "superadmin")).json.role, "administrator");
});

test("orders list is scoped to the caller's hospital and supports the exact lookups", async () => {
  const mine = await call("GET", "/orders", "technician");
  // (the permission-matrix test above ran a reconcile, which may have added R-LATE; it is not what this test is about)
  assert.deepEqual(mine.json.orders.map((o) => o.hmsOrderNumber).filter((n) => n !== "R-LATE").sort(), ["R-1", "R-2"]);
  assert.ok(!mine.json.orders.some((o) => o.hospitalId !== "admin-1"));
  assert.equal((await call("GET", "/orders?orderNumber=R-1", "technician")).json.orders.length, 1);
  assert.equal((await call("GET", "/orders?orderNumber=R-X", "technician")).json.orders.length, 0, "another hospital's order is invisible");
  assert.deepEqual((await call("GET", "/orders?status=cancelled", "technician")).json.orders.map((o) => o.hmsOrderNumber), ["R-2"]);
});

test("orders: bad filters and ids are rejected, unknown orders are 404", async () => {
  assert.equal((await call("GET", "/orders?status=bogus", "technician")).status, 400);
  assert.equal((await call("GET", "/orders/..%2F..%2Fx", "technician")).status, 400);
  assert.equal((await call("GET", "/orders/does-not-exist", "technician")).status, 404);
  const one = await call("GET", "/orders/t1", "technician");
  assert.equal(one.json.order.hmsOrderNumber, "R-1");
});

test("reconcile creates missing orders from HMS laboratory transactions, audits it, and clamps days", async () => {
  const r = await call("POST", "/orders/reconcile", "superadmin", { days: 99999 });
  assert.equal(r.json.days, 400);
  assert.equal(r.json.examined, 1);
  assert.equal(r.json.created + r.json.duplicate, 1, "the HMS transaction is now (or already was) an LM order");
  assert.equal(fetchedWindows.at(-1).hospitalId, "admin-1");
  assert.equal((await call("GET", "/orders?orderNumber=R-LATE", "technician")).json.orders.length, 1);
  const audit = await call("GET", "/audit", "superadmin");
  assert.ok(audit.json.entries.some((e) => e.action === "orders.reconcile" && e.actor.id === "admin-1"), "reconcile is in the audit trail");
  assert.equal((await call("POST", "/orders/reconcile", "superadmin", { days: 5 })).json.created, 0, "second run is idempotent");
});

test("audit entries come from the session: the actor is the authenticated account, not client input", async () => {
  await call("POST", "/backup/run", "superadmin", { actor: { id: "attacker" } });
  const entries = (await call("GET", "/audit", "superadmin")).json.entries;
  const e = entries.find((x) => x.action === "backup.run");
  assert.ok(e);
  assert.equal(e.actor.id, "admin-1");
  assert.equal(e.actor.role, "superadmin");
});

test("backup status, run and restore test work end to end over HTTP and show up in the overview", async () => {
  const run = await call("POST", "/backup/run", "superadmin", {});
  assert.equal(run.status, 200); assert.equal(run.json.ok, true);
  const test2 = await call("POST", "/backup/restore-test", "superadmin", {});
  assert.equal(test2.status, 200); assert.equal(test2.json.result.ok, true);
  const status = (await call("GET", "/backup/status", "superadmin")).json;
  assert.ok(status.status.lastBackupAt);
  assert.equal(status.status.lastRestoreTest.ok, true);
  assert.equal(status.status.lastVerify.ok, true);
});

test("real restore needs the explicit confirmation word", async () => {
  assert.equal((await call("POST", "/backup/restore", "superadmin", {})).status, 400);
  assert.equal((await call("POST", "/backup/restore", "superadmin", { confirm: "yes" })).status, 400);
  const ok = await call("POST", "/backup/restore", "superadmin", { confirm: "RESTORE" });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.added, 0, "nothing is missing, nothing is overwritten");
  assert.deepEqual(ok.json.differs, []);
});

test("internal errors never leak details to the client", async () => {
  const realList = orders.list;
  orders.list = async () => { throw new Error("secret C:\\path\\leveldb failure"); };
  try {
    const r = await call("GET", "/orders", "technician");
    assert.equal(r.status, 500);
    assert.equal(r.json.message, "Internal server error");
    assert.ok(!JSON.stringify(r.json).includes("leveldb"));
  } finally { orders.list = realList; }
});
