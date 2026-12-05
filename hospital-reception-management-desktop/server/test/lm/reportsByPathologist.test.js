const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { makeTempDb } = require("./helpers");

/**
 * The `reportsByPathologist` view (server/designDocs/lm.design.js) and the "cannot delete a used Pathologist" rule
 * it feeds (server/lm/index.js wires it into `pathologists`'s `usageCheck`, exactly like `samplesByTechnician` for
 * Technicians — see samples.test.js). Report documents are written directly here (the shape reportService.js's
 * `approve()` produces): this file tests the view and the deletion rule, not the full order -> result -> approval
 * pipeline, which is covered elsewhere (reports.test.js).
 */
const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const ctx = { hospitalId: H, user: admin };
const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

const setup = async () => {
  const t = await makeTempDb("reports-by-pathologist");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  const usageCheck = async (hospitalId, code) => (await store.query("reportsByPathologist", { startkey: [hospitalId, code], endkey: [hospitalId, code, {}] })).length;
  const pathologists = createNamedListService({ store, audit, prefix: "pathologist", type: "lms_pathologist", label: "Pathologist", usageCheck });
  for (const code of ["P1", "P2"]) await pathologists.create({ ...ctx, body: { code, name: `Dr ${code}` } });
  for (const code of ["P1", "P2"]) await pathologists.setActive({ ...ctx, code, active: false });
  return { ...t, store, audit, pathologists };
};

/** A minimal `lms_report` head, written the way reportService.js shapes it (only the fields this view reads). */
const reportDoc = (id, approval, history = []) => ({
  _id: id, type: "lms_report", schemaVersion: 1, hospitalId: H,
  lmsCreatedAt: "2026-01-01T00:00:00.000Z", lmsUpdatedAt: "2026-01-01T00:00:00.000Z",
  orderId: "lms:order:tx-1", hmsTransactionId: "tx-1", hmsOrderNumber: "R-1001", lineNo: 1,
  status: "approved", resultVersion: 1, approval, history, currentReport: 0, reportCount: 0, revocations: [],
});

test("the view indexes the CURRENT approval's pathologist", async () => {
  const s = await setup();
  try {
    await s.store.create(reportDoc("lms:report:tx-1:1", { resultVersion: 1, at: "2026-01-02T00:00:00.000Z", by: { id: "t-1", name: "Tech" }, note: "", pathologist: { code: "P1", name: "Dr P1" } }));
    const rows = await s.store.query("reportsByPathologist", { startkey: [H, "P1"], endkey: [H, "P1", {}] });
    assert.equal(rows.length, 1);
    assert.equal((await s.store.query("reportsByPathologist", { startkey: [H, "P2"], endkey: [H, "P2", {}] })).length, 0);
  } finally { await s.cleanup(); }
});

test("the view also indexes a SUPERSEDED approval kept in history (a correction's new approval does not erase the old one's trace)", async () => {
  const s = await setup();
  try {
    await s.store.create(reportDoc(
      "lms:report:tx-1:1",
      { resultVersion: 2, at: "2026-01-03T00:00:00.000Z", by: { id: "t-1", name: "Tech" }, note: "", pathologist: null },   // the current approval names no pathologist
      [{ resultVersion: 1, reportNo: 1, stage: "published", approval: { resultVersion: 1, at: "2026-01-02T00:00:00.000Z", by: { id: "t-1", name: "Tech" }, pathologist: { code: "P1", name: "Dr P1" } }, supersededAt: "2026-01-03T00:00:00.000Z" }],
    ));
    assert.equal((await s.store.query("reportsByPathologist", { startkey: [H, "P1"], endkey: [H, "P1", {}] })).length, 1);
  } finally { await s.cleanup(); }
});

test("an unused Pathologist can be deleted for good; one still referenced by a report refuses and stays", async () => {
  const s = await setup();
  try {
    await s.store.create(reportDoc("lms:report:tx-1:1", { resultVersion: 1, at: "2026-01-02T00:00:00.000Z", by: { id: "t-1", name: "Tech" }, note: "", pathologist: { code: "P1", name: "Dr P1" } }));

    await fails(() => s.pathologists.remove({ ...ctx, code: "P1" }), "LMS_IN_USE");
    const kept = await s.pathologists.get(H, "P1");
    assert.ok(kept && !kept.active, "P1 stays, deactivated, not deleted");

    await s.pathologists.remove({ ...ctx, code: "P2" });   // never referenced by any report
    assert.equal(await s.pathologists.get(H, "P2"), null);
  } finally { await s.cleanup(); }
});
