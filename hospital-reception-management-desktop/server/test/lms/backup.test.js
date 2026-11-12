const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createLmsStore } = require("../../lms/database/lmsStore");
const { createFileStore, sha256 } = require("../../lms/files/fileStore");
const { createBackupService } = require("../../lms/backup/backupService");
const { makeTempDb, makeTempDir } = require("./helpers");

const doc = (id, over = {}) => ({ _id: `lms:thing:${id}`, type: "lms_thing", hospitalId: "admin-1", lmsCreatedAt: "2026-11-12T00:00:00.000Z", n: 1, ...over });

/** A full LMS environment: live db, private files, backup folder, status file, a real temporary restore db. */
const env = async ({ now, settings = {} } = {}) => {
  const live = await makeTempDb("bk-live");
  const dirs = makeTempDir("bk");
  const store = createLmsStore({ db: live.db });
  const fileStore = createFileStore({ dir: path.join(dirs.dir, "lms-files") });
  const cfg = { enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups"), ...settings };
  const temps = [];
  const service = createBackupService({
    store, fileStore, getSettings: () => cfg, statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
    createTempDb: async () => { const t = await makeTempDb("bk-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; },
    now: now || (() => new Date()), appVersion: "test",
  });
  return {
    store, fileStore, service, cfg, dirs, live, temps,
    cleanup: async () => { await live.cleanup(); dirs.cleanup(); },
  };
};

test("a backup contains every LMS document and every file, with a manifest and checksums, and verifies", async () => {
  const e = await env();
  try {
    await e.store.create(doc("a")); await e.store.create(doc("b"));
    const f1 = e.fileStore.put(Buffer.from("PDF-ONE")); const f2 = e.fileStore.put(Buffer.from("PDF-TWO"));
    const r = await e.service.runBackup();
    assert.equal(r.ok, true, JSON.stringify(r));
    const dir = path.join(e.cfg.rootDir, r.name);
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    assert.equal(manifest.docCount, 2);
    assert.deepEqual(manifest.countsByType, { lms_thing: 2 });
    assert.deepEqual(manifest.files.map((f) => f.id).sort(), [f1.id, f2.id].sort());
    assert.equal(manifest.dataSha256, sha256(fs.readFileSync(path.join(dir, "lms-data.json"))));
    for (const f of manifest.files) assert.ok(fs.existsSync(path.join(e.cfg.rootDir, "pool", f.sha256)));
    assert.equal(e.service.verifyBackup(r.name).ok, true);
    const st = e.service.readStatus();
    assert.equal(st.lastVerify.ok, true); assert.equal(st.lastDocCount, 2); assert.equal(st.lastFileCount, 2); assert.equal(st.lastError, null);
  } finally { await e.cleanup(); }
});

test("legacy labtests documents are never included in an LMS backup", async () => {
  const e = await env();
  try {
    await e.live.db.put({ _id: "legacy-1", name: "old catalogue entry", admin: "admin-1" });
    await e.store.create(doc("a"));
    const r = await e.service.runBackup();
    const data = JSON.parse(fs.readFileSync(path.join(e.cfg.rootDir, r.name, "lms-data.json"), "utf8"));
    assert.deepEqual(data.docs.map((d) => d._id), ["lms:thing:a"]);
    assert.ok(!JSON.stringify(data).includes("legacy"));
  } finally { await e.cleanup(); }
});

test("the same file is copied into the pool once, however many backups are taken", async () => {
  const e = await env();
  try {
    e.fileStore.put(Buffer.from("SAME-PDF"));
    await e.service.runBackup(); await new Promise((r) => setTimeout(r, 5)); await e.service.runBackup();
    assert.equal(fs.readdirSync(path.join(e.cfg.rootDir, "pool")).length, 1);
    assert.equal(e.service.listBackups().length, 2);
  } finally { await e.cleanup(); }
});

test("RESTORE TEST: the newest backup restores into a temporary database with identical documents and revisions", async () => {
  const e = await env();
  try {
    await e.store.create(doc("a")); await e.store.create(doc("b", { nested: { x: [1, 2, { y: "z" }] } }));
    await e.store.update("lms:thing:a", (d) => { d.n = 2; return d; });           // revision 2-...
    e.fileStore.put(Buffer.from("PDF"));
    await e.service.runBackup();
    const t = await e.service.restoreTest();
    assert.equal(t.ok, true, t.detail);
    assert.match(t.detail, /2 documents and 1 files/);
    assert.equal(e.service.readStatus().lastRestoreTest.ok, true);
    assert.equal(e.temps.length, 1, "a temporary database was used");
    assert.equal(fs.existsSync(e.temps[0].dir), false, "and removed afterwards");
    assert.equal((await e.store.get("lms:thing:a")).n, 2, "the live database was not touched");
  } finally { await e.cleanup(); }
});

test("restore test reports when there is no backup yet", async () => {
  const e = await env();
  try {
    const t = await e.service.restoreTest();
    assert.equal(t.ok, false); assert.match(t.detail, /No backup/);
  } finally { await e.cleanup(); }
});

test("a corrupted data file is caught by the integrity check and the restore test", async () => {
  const e = await env();
  try {
    await e.store.create(doc("a"));
    const r = await e.service.runBackup();
    fs.appendFileSync(path.join(e.cfg.rootDir, r.name, "lms-data.json"), " ");
    const v = e.service.verifyBackup(r.name);
    assert.equal(v.ok, false); assert.ok(v.problems.join().includes("lms-data.json"));
    const t = await e.service.restoreTest(r.name);
    assert.equal(t.ok, false); assert.match(t.detail, /integrity/);
    assert.equal(e.temps.length, 0, "no restore is attempted from a corrupt backup");
  } finally { await e.cleanup(); }
});

test("a corrupted or missing PDF in the pool is caught", async () => {
  const e = await env();
  try {
    e.fileStore.put(Buffer.from("IMPORTANT-REPORT"));
    const r = await e.service.runBackup();
    const [poolFile] = fs.readdirSync(path.join(e.cfg.rootDir, "pool"));
    fs.writeFileSync(path.join(e.cfg.rootDir, "pool", poolFile), "tampered");
    assert.equal(e.service.verifyBackup(r.name).ok, false);
    fs.rmSync(path.join(e.cfg.rootDir, "pool", poolFile));
    assert.match(e.service.verifyBackup(r.name).problems.join(), /missing from pool/);
  } finally { await e.cleanup(); }
});

test("an unreadable manifest is reported, not thrown", async () => {
  const e = await env();
  try {
    await e.store.create(doc("a"));
    const r = await e.service.runBackup();
    fs.writeFileSync(path.join(e.cfg.rootDir, r.name, "manifest.json"), "{not json");
    assert.equal(e.service.verifyBackup(r.name).ok, false);
  } finally { await e.cleanup(); }
});

test("retention keeps the newest N backups and removes pool files nothing references any more", async () => {
  let t = 0;
  const e = await env({ now: () => new Date(Date.UTC(2026, 10, 12, 0, 0, t++)) });
  try {
    const first = e.fileStore.put(Buffer.from("ONLY-IN-FIRST"));
    await e.service.runBackup();                              // backup 1 references the file
    fs.rmSync(e.fileStore.absolutePath(first.id));            // later backups no longer have it
    for (let i = 0; i < 4; i += 1) await e.service.runBackup();
    assert.equal(e.service.listBackups().length, 3, "keep = 3");
    assert.deepEqual(fs.readdirSync(path.join(e.cfg.rootDir, "pool")), [], "pool file of the pruned backup is gone");
  } finally { await e.cleanup(); }
});

test("REAL RESTORE adds missing documents and files, and never overwrites an existing document", async () => {
  const e = await env();
  try {
    await e.store.create(doc("keep")); await e.store.create(doc("lost")); await e.store.create(doc("changed"));
    const f = e.fileStore.put(Buffer.from("REPORT-BYTES"));
    await e.service.runBackup();

    // disaster: a document and the file disappear; another document was legitimately updated since the backup
    const lost = await e.store.get("lms:thing:lost");
    await e.live.db.remove(lost);
    fs.rmSync(e.fileStore.absolutePath(f.id));
    await e.store.update("lms:thing:changed", (d) => { d.n = 99; return d; });

    const r = await e.service.restoreMissing();
    assert.equal(r.ok, true);
    assert.equal(r.added, 1);
    assert.equal(r.unchanged, 1);
    assert.deepEqual(r.differs, ["lms:thing:changed"], "the live (newer) copy is reported, not replaced");
    assert.equal(r.filesRestored, 1);
    assert.ok((await e.store.get("lms:thing:lost")));
    assert.equal((await e.store.get("lms:thing:changed")).n, 99, "newer live data survived the restore");
    assert.equal(e.fileStore.read(f.id).toString(), "REPORT-BYTES");
    assert.equal(e.service.readStatus().lastRestore.added, 1);
  } finally { await e.cleanup(); }
});

test("restore refuses a backup that fails its integrity check", async () => {
  const e = await env();
  try {
    await e.store.create(doc("a"));
    const r = await e.service.runBackup();
    fs.appendFileSync(path.join(e.cfg.rootDir, r.name, "lms-data.json"), "x");
    const out = await e.service.restoreMissing(r.name);
    assert.equal(out.ok, false); assert.match(out.error, /integrity/);
    assert.equal((await e.store.allLmsDocs()).length, 1);
  } finally { await e.cleanup(); }
});

test("restore with no backup is a clean error", async () => {
  const e = await env();
  try { assert.equal((await e.service.restoreMissing()).ok, false); } finally { await e.cleanup(); }
});

test("MONITORING: warnings for no backup, stale backup, failed test, untested restore, same-drive folder", async () => {
  let clock = new Date("2026-11-12T00:00:00.000Z");
  const e = await env({ now: () => clock });
  try {
    let o = e.service.getOverview();
    assert.equal(o.healthy, false);
    assert.ok(o.warnings.some((w) => /No LMS backup has been made/.test(w)));
    assert.ok(o.warnings.some((w) => /restore has not been tested/.test(w)));

    await e.store.create(doc("a"));
    await e.service.runBackup(); await e.service.restoreTest();
    o = e.service.getOverview();
    assert.ok(!o.warnings.some((w) => /No LMS backup|not been tested|older than twice|FAILED|integrity/.test(w)), JSON.stringify(o.warnings));

    clock = new Date("2026-11-15T00:00:00.000Z");              // 3 days later, interval 24h
    assert.ok(e.service.getOverview().warnings.some((w) => /older than twice/.test(w)));
    clock = new Date("2026-11-30T00:00:00.000Z");
    assert.ok(e.service.getOverview().warnings.some((w) => /restore test is overdue/.test(w)));

    e.service.restoreTest = e.service.restoreTest;
    const st = e.service.readStatus();
    fs.writeFileSync(path.join(e.dirs.dir, "status.json"), JSON.stringify({ ...st, lastRestoreTest: { ...st.lastRestoreTest, ok: false } }));
    assert.ok(e.service.getOverview().warnings.some((w) => /restore test FAILED/.test(w)));
  } finally { await e.cleanup(); }
});

test("MONITORING: a backup folder on the same drive as the live data is flagged", async () => {
  const e = await env();
  try {
    const sameDrive = createBackupService({
      store: e.store, fileStore: e.fileStore, getSettings: () => ({ ...e.cfg }), statusFile: path.join(e.dirs.dir, "s2.json"),
      liveDataDir: e.dirs.dir, createTempDb: async () => { throw new Error("n/a"); },
    });
    assert.ok(sameDrive.getOverview().warnings.some((w) => /same drive/.test(w)));
  } finally { await e.cleanup(); }
});

test("a failing backup is recorded in the status instead of throwing", async () => {
  const e = await env();
  try {
    e.store.allLmsDocs = async () => { throw new Error("database offline"); };
    const r = await e.service.runBackup();
    assert.equal(r.ok, false);
    assert.match(e.service.readStatus().lastError, /database offline/);
    assert.ok(e.service.getOverview().warnings.some((w) => /database offline/.test(w)));
  } finally { await e.cleanup(); }
});
