const { test } = require("node:test");
const assert = require("node:assert");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { makeTempDb } = require("./helpers");

/**
 * Permanent deletion of a named-list entry (Technician, Pathologist): allowed only once inactive, and only (when a
 * `usageCheck` is given) once nothing references it. A used entry stays, deactivated. Fixtures are fake.
 */
const H = "admin-1";
const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const ctx = { hospitalId: H, user: admin };
const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

const setup = async (usageCheck) => {
  const t = await makeTempDb("namedlist-delete");
  const store = createLmStore({ db: t.db });
  const audit = createAuditService({ store });
  const svc = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician", usageCheck });
  return { ...t, store, audit, svc };
};

test("an entry still active cannot be deleted: deactivate first", async () => {
  const s = await setup();
  try {
    await s.svc.create({ ...ctx, body: { code: "T1", name: "Ali" } });
    await fails(() => s.svc.remove({ ...ctx, code: "T1" }), "LMS_STILL_ACTIVE");
    assert.ok(await s.svc.get(H, "T1"), "nothing was removed");
  } finally { await s.cleanup(); }
});

test("an unknown code is 404", async () => {
  const s = await setup();
  try { await fails(() => s.svc.remove({ ...ctx, code: "NOPE" }), "LMS_NOT_FOUND"); } finally { await s.cleanup(); }
});

test("an inactive, unused entry is deleted for good (gone from the store)", async () => {
  const s = await setup(async () => 0);
  try {
    await s.svc.create({ ...ctx, body: { code: "T1", name: "Ali" } });
    await s.svc.setActive({ ...ctx, code: "T1", active: false });
    const removed = await s.svc.remove({ ...ctx, code: "T1" });
    assert.deepEqual(removed, { code: "T1", name: "Ali" });
    assert.equal(await s.svc.get(H, "T1"), null);
    assert.equal(await s.store.get("lms:tech:T1"), null, "the document itself is gone, not just hidden");
  } finally { await s.cleanup(); }
});

test("an inactive but USED entry refuses deletion and stays (deactivated, not gone)", async () => {
  const s = await setup(async () => 3);
  try {
    await s.svc.create({ ...ctx, body: { code: "T1", name: "Ali" } });
    await s.svc.setActive({ ...ctx, code: "T1", active: false });
    await fails(() => s.svc.remove({ ...ctx, code: "T1" }), "LMS_IN_USE");
    const kept = await s.svc.get(H, "T1");
    assert.ok(kept, "the entry is kept");
    assert.equal(kept.active, false, "deactivated, not reactivated by the refused delete");
  } finally { await s.cleanup(); }
});

test("without a usageCheck, deletion needs only 'inactive' (e.g. categories/sample types/reasons never offer delete, so this never matters in practice, but the service itself does not require one)", async () => {
  const s = await setup(/* no usageCheck */);
  try {
    await s.svc.create({ ...ctx, body: { code: "T1", name: "Ali" } });
    await s.svc.setActive({ ...ctx, code: "T1", active: false });
    await s.svc.remove({ ...ctx, code: "T1" });
    assert.equal(await s.svc.get(H, "T1"), null);
  } finally { await s.cleanup(); }
});

test("a delete is audited", async () => {
  const s = await setup(async () => 0);
  try {
    await s.svc.create({ ...ctx, body: { code: "T1", name: "Ali" } });
    await s.svc.setActive({ ...ctx, code: "T1", active: false });
    await s.svc.remove({ ...ctx, code: "T1" });
    const entries = (await s.store.allLmDocs()).filter((d) => d.type === "lms_audit" && d.action === "tech.delete");
    assert.equal(entries.length, 1);
    assert.equal(entries[0].target.id, "T1");
  } finally { await s.cleanup(); }
});
