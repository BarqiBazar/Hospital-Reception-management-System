const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createBackupService } = require("../../lms/backup/backupService");
const { createFileStore } = require("../../lms/files/fileStore");
const { withoutLmsDocs } = require("../../lms/database/exclusions");
const { validateDefinition } = require("../../lms/config/templates");
const { makeTempDb, makeTempDir } = require("./helpers");
const { setup, tech, H, GOOD } = require("./phase4Env");

const LMS = path.resolve(__dirname, "..", "..", "lms");

test("EVERY version document type is immutable in the store (template, test and result versions); other documents stay editable", async () => {
  const s = await setup();
  try {
    await s.sample(); const d = await s.draft(); await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    const versions = (await s.store.allLmsDocs()).filter((x) => /_version$/.test(x.type));
    assert.deepEqual([...new Set(versions.map((v) => v.type))].sort(), ["lms_result_version", "lms_template_version", "lms_test_version"]);
    for (const v of versions) await assert.rejects(() => s.store.update(v._id, (x) => { x.note = "changed"; return x; }), (e) => e.code === "LMS_IMMUTABLE", v._id);
    await assert.doesNotReject(() => s.store.update("lms:test:TA", (x) => { x.description = "edited"; return x; }), "a test head is still editable (its changes create new versions)");
  } finally { await s.cleanup(); }
});

test("static guard: no route or service code updates or deletes a version document, and there is no PUT/PATCH/DELETE for a result version", () => {
  const routes = fs.readFileSync(path.join(LMS, "routes", "results.js"), "utf8");
  assert.ok(!/router\.(patch|delete)\(/.test(routes), "no PATCH or DELETE route for results");
  assert.ok(!/versions\/:version`?[^)]*\)/.test(routes.split("\n").filter((l) => /router\.(put|post|patch|delete)\(/.test(l) && /versions/.test(l)).join("\n")), "versions are only readable");
  const svc = fs.readFileSync(path.join(LMS, "results", "resultService.js"), "utf8");
  assert.ok(!/store\.update\(\s*verId\(/.test(svc), "the service never updates a version");
  assert.ok(!/\.remove\(|\.destroy\(|_deleted/.test(svc), "the service never deletes");
  assert.equal((svc.match(/store\.create\(ver\)/g) || []).length, 1, "versions are only ever created, in one place");
});

test("template/test field codes that collide with the no-prices guard are refused when configuring", () => {
  for (const code of ["PRICE", "fee", "Amount", "COST", "charges"]) {
    assert.throws(() => validateDefinition({ sections: [{ code: "S", title: "t", fields: [{ code, label: "x", type: "text", required: false }] }] }), (e) => e.code === "LMS_VALIDATION" && /reserved/.test(e.message), code);
  }
  assert.doesNotThrow(() => validateDefinition({ sections: [{ code: "S", title: "t", fields: [{ code: "PRICELESS", label: "x", type: "text", required: false }] }] }));
});

test("results hold no price-like data and no money field can be stored", async () => {
  const s = await setup();
  try {
    await s.sample(); const d = await s.draft(); await s.results.submit({ ...s.ref(), expectedRev: d.rev });
    const docs = (await s.store.allLmsDocs()).filter((x) => /^lms_result/.test(x.type));
    assert.ok(docs.length >= 2);
    assert.ok(!/"(price|prices|fee|fees|amount|cost|charge)"/i.test(JSON.stringify(docs)));
  } finally { await s.cleanup(); }
});

test("BACKUP covers result heads and every result version, restores them identically into a temporary database, and the HMS tools skip them", async () => {
  const s = await setup(); const dirs = makeTempDir("p4-backup"); const temps = [];
  try {
    await s.sample("tx-1", [1, 2], "received");
    const d = await s.draft(GOOD, "tx-1", 1);
    let h = (await s.results.submit({ ...s.ref("tx-1", 1), expectedRev: d.rev })).result;
    const st = (await s.results.startCorrection({ ...s.ref("tx-1", 1), reason: "backup check", expectedRev: h.rev })).result;
    const cd = (await s.results.saveDraft({ ...s.ref("tx-1", 1), values: { ...GOOD, N: "6" }, expectedRev: st.rev, correction: true })).result;
    h = (await s.results.submitCorrection({ ...s.ref("tx-1", 1), expectedRev: cd.rev })).result;
    await s.draft(GOOD, "tx-1", 2);                                                          // an open draft on the other line

    const fileStore = createFileStore({ dir: path.join(dirs.dir, "files") });
    const cfg = { enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups") };
    const backup = createBackupService({ store: s.store, fileStore, getSettings: () => cfg, statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
      createTempDb: async () => { const t = await makeTempDb("p4-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; } });
    const run = await backup.runBackup();
    assert.equal(run.ok, true, JSON.stringify(run));
    const manifest = JSON.parse(fs.readFileSync(path.join(cfg.rootDir, run.name, "manifest.json"), "utf8"));
    assert.equal(manifest.countsByType.lms_result, 2, "two result heads (one submitted twice, one draft)");
    assert.equal(manifest.countsByType.lms_result_version, 2, "both versions of the corrected result");
    const t = await backup.restoreTest();
    assert.equal(t.ok, true, t.detail);
    // real restore after deleting the heads and versions
    for (const id of ["lms:result:tx-1:1", "lms:result:tx-1:2", "lms:resultver:tx-1:1:1", "lms:resultver:tx-1:1:2"]) { const doc = await s.store.get(id); await s.db.remove(doc); }
    assert.equal((await s.store.allLmsDocs()).filter((x) => /^lms_result/.test(x.type)).length, 0);
    const r = await backup.restoreMissing();
    assert.equal(r.ok, true); assert.equal(r.differs.length, 0);
    const back = await s.results.getResult(s.ref("tx-1", 1));
    assert.deepEqual([back.result.status, back.result.currentVersion, back.versions.length], ["submitted", 2, 2]);
    assert.deepEqual((await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 1 })).values, GOOD, "version 1 restored unchanged");
    assert.equal((await s.results.getResult(s.ref("tx-1", 2))).result.status, "draft");
    assert.equal(withoutLmsDocs(await s.store.allLmsDocs()).length, 0, "none of it is part of an HMS backup");
  } finally { await s.cleanup(); dirs.cleanup(); }
});

test("a draft saved by one technician can be continued by another account with the same permissions; both are in the audit trail", async () => {
  const s = await setup();
  try {
    await s.sample();
    const d = (await s.results.saveDraft({ hospitalId: H, user: tech, txId: "tx-1", lineNo: 1, values: { N: "1" } })).result;
    const other = { _id: "t-9", adminId: "admin-1", staffRole: "lab_technician", name: "Second Tech" };
    const d2 = (await s.results.saveDraft({ hospitalId: H, user: other, txId: "tx-1", lineNo: 1, values: { N: "2" }, expectedRev: d.rev })).result;
    assert.equal(d2.draft.savedBy.name, "Second Tech");
    const who = (await s.store.allLmsDocs()).filter((x) => x.action === "result.draft").map((x) => x.actor.name).sort();
    assert.deepEqual(who, ["Second Tech", "Tech One"]);
  } finally { await s.cleanup(); }
});
