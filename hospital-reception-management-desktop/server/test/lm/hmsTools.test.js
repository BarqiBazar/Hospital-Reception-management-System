const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const PouchDB = require("pouchdb");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("../helpers/fakeDb");
const { withoutLmDocs, isLmDocId, cloudPushOptions } = require("../../lm/database/exclusions");
const { makeTempDb, makeTempDir } = require("./helpers");

/**
 * The existing HMS system tools (backup, restore, cloud push, reset) must never export, overwrite, push or
 * wipe laboratory documents. HMS restore in particular upserts WITHOUT a revision check, so an old HMS
 * backup could otherwise silently replace newer laboratory results.
 */

const LMS_DOC = { _id: "lms:order:tx-1", type: "lms_order", hospitalId: "admin-1", status: "received" };
const LEGACY = { _id: "legacy-1", name: "Old catalogue entry", admin: "admin-1" };

test("isLmDocId / withoutLmDocs", () => {
  assert.equal(isLmDocId("lms:order:1"), true);
  assert.equal(isLmDocId("order:lm:1"), false);
  assert.equal(isLmDocId(undefined), false);
  assert.deepEqual(withoutLmDocs([LMS_DOC, LEGACY, null]).map((d) => d && d._id), ["legacy-1", null]);
  assert.equal(withoutLmDocs(undefined), undefined);
});

test("CLOUD PUSH: replicating with the LM filter sends legacy documents but never an lm: document", async () => {
  const src = await makeTempDb("cloud-src", { withDesign: false });
  const dst = await makeTempDb("cloud-dst", { withDesign: false });
  try {
    await src.db.put({ ...LEGACY });
    await src.db.put({ ...LMS_DOC });
    await src.db.put({ _id: "lms:result:9", type: "lms_result", hospitalId: "admin-1" });
    const r = await src.db.replicate.to(dst.db, cloudPushOptions({ create_target: true }));
    assert.equal(r.ok, true);
    const ids = (await dst.db.allDocs()).rows.map((x) => x.id);
    assert.deepEqual(ids, ["legacy-1"], "only the legacy document reached the target");
  } finally { await src.cleanup(); await dst.cleanup(); }
});

test("CLOUD PUSH without the filter WOULD leak (proves the filter is what protects)", async () => {
  const src = await makeTempDb("cloud-src2", { withDesign: false });
  const dst = await makeTempDb("cloud-dst2", { withDesign: false });
  try {
    await src.db.put({ ...LMS_DOC });
    await src.db.replicate.to(dst.db);
    assert.deepEqual((await dst.db.allDocs()).rows.map((x) => x.id), ["lms:order:tx-1"]);
  } finally { await src.cleanup(); await dst.cleanup(); }
});

// ---- the real system controller, with fake databases ----------------------------------------------
class AllDocsDb extends FakeDb {
  async allDocs(opts = {}) {
    const rows = this.all().map((d) => ({ id: d._id, key: d._id, value: { rev: d._rev }, ...(opts.include_docs ? { doc: { ...d } } : {}) }));
    return { rows };
  }
}

const loadSystem = (labtestsDocs) => {
  const dbLabTests = new AllDocsDb().seed(labtestsDocs);
  const others = {};
  for (const n of ["dbStaff", "dbAdmin", "dbAppointments", "dbPatients", "dbPatientsId", "dbSettings", "dbTransactions", "dbTransactionsRef", "dbExpenses", "dbExpenseCategories", "dbDoctors", "dbOpds", "dbVisitCategories", "dbLocations", "dbClosings", "dbPharmacy"]) others[n] = new AllDocsDb();
  mockDbConfig({ ...others, dbLabTests, HMS_ENV: "production", COUCH_DB_URI: "", SYNC_ENABLED: false });
  const controller = freshRequire("controllers/system.controller");
  return { controller, dbLabTests };
};
const superAdmin = { role: "admin", _id: "admin-1" };

test("HMS DOWNLOAD BACKUP does not contain laboratory documents (but keeps legacy labtests documents)", async () => {
  const { controller } = loadSystem([{ ...LEGACY, _rev: "1-x" }, { ...LMS_DOC, _rev: "1-x" }]);
  const res = mockRes();
  await controller.getBackup({ user: superAdmin }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.labtests.map((d) => d._id), ["legacy-1"]);
  assert.ok(!JSON.stringify(res.body).includes("lms:order"));
});

test("HMS RESTORE never overwrites laboratory documents with an old backup, and still restores everything else", async () => {
  const { controller, dbLabTests } = loadSystem([{ ...LMS_DOC, status: "NEWER-LIVE-RESULT", _rev: "5-x" }]);
  const res = mockRes();
  const backup = { type: "hrms-backup", data: { labtests: [{ ...LMS_DOC, status: "old" }, { ...LEGACY }, { _id: "lms:result:7", type: "lms_result", hospitalId: "admin-1" }] } };
  await controller.restoreBackup({ user: superAdmin, body: backup }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.summary.labtests, 1, "only the legacy document counted");
  assert.equal((await dbLabTests.get("lms:order:tx-1")).status, "NEWER-LIVE-RESULT", "the live laboratory record is untouched");
  assert.equal((await dbLabTests.get("legacy-1")).name, "Old catalogue entry", "non-LM restore still works");
  await assert.rejects(() => dbLabTests.get("lms:result:7"), (e) => e.status === 404, "no lm: document is created by an HMS restore");
});

test("HMS tools stay Super-Admin only (unchanged)", async () => {
  const { controller } = loadSystem([]);
  const res = mockRes();
  await controller.getBackup({ user: { _id: "x", staffRole: "accountant", adminId: "admin-1" } }, res);
  assert.equal(res.statusCode, 403);
});

// ---- source-level guards for the pieces that need a real database to run ----------------------------
const SERVER = path.resolve(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(SERVER, rel), "utf8");

test("reset-local (controller) and reset-to-base (script) skip lm: documents", () => {
  assert.match(read("controllers/system.controller.js"), /!isLmDocId\(r\.id\)/);
  assert.match(read("scripts/reset-to-base.js"), /!r\.id\.startsWith\("lms:"\)/);
});

test("the cloud push applies the LM filter to labtests", () => {
  assert.match(read("controllers/system.controller.js"), /name === "labtests" \? cloudPushOptions/);
});

test("HMS backup util excludes lm: documents", () => {
  assert.match(read("utils/backup.js"), /withoutLmDocs\(/);
});

test("REPLICATION: the laboratory records (labtests), their report PDFs (labfiles), the shared configuration (labconfig) and every other database are synced", () => {
  const src = read("db/config.js");
  const active = [...src.matchAll(/^syncDatabase\((db\w+),\s*"(\w+)"\);?\s*$/gm)].map((m) => m[2]);
  assert.ok(active.includes("labtests"), "labtests (orders, samples, results, reports) is replicated to CouchDB (hrms_labtests)");
  assert.ok(active.includes("labfiles"), "labfiles (the report PDFs as attachments) is replicated to CouchDB (hrms_labfiles)");
  assert.ok(active.includes("labconfig"), "labconfig (tests, categories, templates: no patient data) must be synchronised");
  assert.ok(/^syncDatabase\(dbLabTests/m.test(src));
  const expected = ["staff", "admin", "appointments", "patients", "patients_id", "settings", "transactions", "expenses", "expensecategories",
    "products", "stock", "stock_history", "refund", "refund_ref", "doctor", "opds", "visitcategories", "procedures", "locations", "closings", "ledger", "claims", "rollups", "audit", "labconfig", "labtests", "labfiles", "ambulance", "pharmacy"];
  assert.deepEqual([...active].sort(), [...expected].sort(), "the 24 previously synced databases plus the shared laboratory configuration, the laboratory records, the report PDFs and the ambulance module");
});

test("temp databases used by these tests are cleaned up", async () => {
  const t = makeTempDir("sanity");
  t.cleanup();
  assert.equal(fs.existsSync(t.dir), false);
  assert.ok(PouchDB);
});
