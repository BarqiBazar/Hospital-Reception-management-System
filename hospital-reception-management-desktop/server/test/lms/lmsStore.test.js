const { test } = require("node:test");
const assert = require("node:assert");
const { createLmsStore, assertLmsDoc } = require("../../lms/database/lmsStore");
const { makeTempDb } = require("./helpers");

const good = (over = {}) => ({ _id: "lms:test:1", type: "lms_test", hospitalId: "admin-1", lmsCreatedAt: "2026-11-12T00:00:00.000Z", ...over });

test("assertLmsDoc accepts a well-formed LMS document", () => {
  assert.doesNotThrow(() => assertLmsDoc(good()));
});

test("assertLmsDoc rejects ids without the lms: prefix, wrong types, missing hospital", () => {
  assert.throws(() => assertLmsDoc(good({ _id: "order:1" })), (e) => e.code === "LMS_DOC_ID");
  assert.throws(() => assertLmsDoc(good({ _id: "_design/lms" })), (e) => e.code === "LMS_DOC_ID");
  assert.throws(() => assertLmsDoc(good({ type: "audit" })), (e) => e.code === "LMS_DOC_TYPE");
  assert.throws(() => assertLmsDoc(good({ type: undefined })), (e) => e.code === "LMS_DOC_TYPE");
  assert.throws(() => assertLmsDoc(good({ hospitalId: "" })), (e) => e.code === "LMS_DOC_HOSPITAL");
  assert.throws(() => assertLmsDoc(null), (e) => e.code === "LMS_DOC_INVALID");
});

test("assertLmsDoc rejects every HMS field name that HMS views key on", () => {
  for (const f of ["admin", "adminId", "createdBy", "createdAt", "category", "customer", "patient_ref"]) {
    assert.throws(() => assertLmsDoc(good({ [f]: "x" })), (e) => e.code === "LMS_DOC_FIELD", f);
  }
});

test("create stores a document, and a second create with the same _id is a duplicate", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const store = createLmsStore({ db });
    const saved = await store.create(good());
    assert.ok(saved._rev);
    await assert.rejects(() => store.create(good()), (e) => e.code === "LMS_DUPLICATE" && e.status === 409);
    assert.equal((await store.allLmsDocs()).length, 1);
  } finally { await cleanup(); }
});

test("create refuses a document that already carries a _rev", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    await assert.rejects(() => createLmsStore({ db }).create(good({ _rev: "1-abc" })), (e) => e.code === "LMS_DOC_REV");
  } finally { await cleanup(); }
});

test("get returns null for a missing document and refuses ids outside the lms: namespace", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const store = createLmsStore({ db });
    assert.equal(await store.get("lms:nope"), null);
    await assert.rejects(() => store.get("some-hms-id"), (e) => e.code === "LMS_DOC_ID");
    await assert.rejects(() => store.get("_design/lms"), (e) => e.code === "LMS_DOC_ID");
  } finally { await cleanup(); }
});

test("update applies the mutator on the current revision and reports changed", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const store = createLmsStore({ db });
    await store.create(good({ n: 1 }));
    const r = await store.update("lms:test:1", (d) => { d.n = 2; return d; });
    assert.equal(r.changed, true);
    assert.equal((await store.get("lms:test:1")).n, 2);
    const same = await store.update("lms:test:1", () => null);
    assert.equal(same.changed, false);
    await assert.rejects(() => store.update("lms:missing", (d) => d), (e) => e.code === "LMS_NOT_FOUND");
  } finally { await cleanup(); }
});

test("update retries when a concurrent writer wins, and never loses either write", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const store = createLmsStore({ db });
    await store.create(good({ n: 0 }));
    // Eight concurrent increments: every one must land exactly once.
    await Promise.all(Array.from({ length: 8 }, () => store.update("lms:test:1", (d) => { d.n += 1; return d; }, { retries: 20 })));
    assert.equal((await store.get("lms:test:1")).n, 8);
  } finally { await cleanup(); }
});

test("update cannot turn a document into something that is not an LMS document", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const store = createLmsStore({ db });
    await store.create(good());
    await assert.rejects(() => store.update("lms:test:1", (d) => { d.adminId = "x"; return d; }), (e) => e.code === "LMS_DOC_FIELD");
    await assert.rejects(() => store.update("lms:test:1", (d) => { d.type = "order"; return d; }), (e) => e.code === "LMS_DOC_TYPE");
  } finally { await cleanup(); }
});

test("allLmsDocs returns only lms: documents: legacy labtests documents and design documents are never read", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    await db.put({ _id: "legacy-catalogue-1", name: "Old test", admin: "admin-1" });   // a legacy HMS document
    await db.put({ _id: "zzz-other", createdBy: "x" });
    const store = createLmsStore({ db });
    await store.create(good({ _id: "lms:a:1" }));
    await store.create(good({ _id: "lms:a:2" }));
    const ids = (await store.allLmsDocs()).map((d) => d._id).sort();
    assert.deepEqual(ids, ["lms:a:1", "lms:a:2"]);
    assert.equal(await store.countLmsDocs(), 2);
  } finally { await cleanup(); }
});

test("LMS documents are invisible to the existing HMS labtests views", async () => {
  const { db, cleanup } = await makeTempDb();
  try {
    const { labTestDesignDoc } = require("../../designDocs/labtest.design");
    await db.put({ ...labTestDesignDoc });
    await db.put({ _id: "legacy-1", name: "Old", admin: "admin-1" });
    await createLmsStore({ db }).create(good());
    const byAdmin = await db.query("labtests/byAdminOrStaff", { key: "admin-1" });
    assert.deepEqual(byAdmin.rows.map((r) => r.id), ["legacy-1"], "only the legacy document is emitted");
    const all = await db.query("labtests/byAdminOrStaff");
    assert.ok(!all.rows.some((r) => String(r.id).startsWith("lms:")));
  } finally { await cleanup(); }
});
