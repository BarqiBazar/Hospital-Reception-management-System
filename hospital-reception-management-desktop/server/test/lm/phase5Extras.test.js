const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createBackupService } = require("../../lm/backup/backupService");
const { withoutLmDocs } = require("../../lm/database/exclusions");
const { makeTempDb, makeTempDir } = require("./helpers");
const { setup, recep, H, GOOD } = require("./phase5Env");

const LM = path.resolve(__dirname, "..", "..", "lm");

test("BACKUP covers report heads, report versions AND the PDF files; a restore after loss brings the very same PDF back; HMS tools skip it all", async () => {
  const s = await setup(); const dirs = makeTempDir("p5-backup"); const temps = [];
  try {
    await s.submitted("tx-1", 1);
    await s.reports.approve({ ...s.r(), expectedVersion: 1 });
    await s.reports.generate(s.r());
    await s.reports.publish(s.r());
    const original = (await s.reports.downloadForLab(s.r())).buffer;

    const cfg = { enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups") };
    const backup = createBackupService({ store: s.store, fileStore: s.files, getSettings: () => cfg, statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
      createTempDb: async () => { const t = await makeTempDb("p5-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; } });
    const run = await backup.runBackup();
    assert.equal(run.ok, true, JSON.stringify(run));
    const manifest = JSON.parse(fs.readFileSync(path.join(cfg.rootDir, run.name, "manifest.json"), "utf8"));
    assert.equal(manifest.countsByType.lms_report, 1); assert.equal(manifest.countsByType.lms_report_version, 1);
    assert.equal(manifest.files.length, 1, "the PDF is in the backup");
    const t = await backup.restoreTest();
    assert.equal(t.ok, true, t.detail);

    // disaster: heads, versions and the file are all gone
    const ver = await s.store.get("lms:reportver:tx-1:1:1");
    await s.db.remove(await s.store.get("lms:report:tx-1:1")); await s.db.remove(ver);
    fs.unlinkSync(path.join(s.dir, ver.file.id));
    assert.equal((await s.reports.deskList({ hospitalId: H, user: recep })).length, 0);
    const r = await backup.restoreMissing();
    assert.equal(r.ok, true); assert.equal(r.differs.length, 0); assert.equal(r.filesRestored, 1);
    const back = await s.reports.downloadForReception(s.r("tx-1", 1, recep));
    assert.ok(back.buffer.equals(original), "byte-identical PDF after restore");
    assert.equal((await s.reports.getReport(s.r())).report.stage, "published".replace("published", "viewed"), "the reception view was recorded in the head and restored with it");
    assert.equal(withoutLmDocs(await s.store.allLmDocs()).length, 0, "none of it is part of an HMS backup");
  } finally { await s.cleanup(); dirs.cleanup(); }
});

test("static guards: reports are never edited, deleted or overwritten by code; files are never removed; no route patches or deletes", () => {
  const svc = fs.readFileSync(path.join(LM, "reports", "reportService.js"), "utf8");
  assert.ok(!/store\.update\(\s*verId\(/.test(svc), "a report version is never updated");
  assert.equal((svc.match(/store\.create\(doc\)/g) || []).length, 1, "versions are created in exactly one place");
  assert.ok(!/files\.(remove|delete|unlink)|fs\.|_deleted|\.destroy\(/.test(svc), "the service never deletes anything");
  const routes = fs.readFileSync(path.join(LM, "routes", "reports.js"), "utf8");
  // The one PUT is the presentation-only report DESIGN choice for an order; it never edits a report, result or file.
  const withoutDesign = routes.replace(/router\.put\("\/orders\/:id\/design"[^\n]*\n/, "");
  assert.equal((routes.match(/router\.put\(/g) || []).length, 1, "exactly one PUT route (the design choice)");
  assert.ok(!/router\.(patch|delete|put)\(/.test(withoutDesign), "no PUT/PATCH/DELETE report routes");
  assert.ok(/Cache-Control|no-store/.test(fs.readFileSync(path.join(LM, "routes", "index.js"), "utf8")), "no-store on every LM route");
  const pdf = fs.readFileSync(path.join(LM, "reports", "reportPdf.js"), "utf8");
  assert.ok(!/\bprice\b|\bfee\b/i.test(pdf.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")), "the report layout has no money fields");
  const writer = fs.readFileSync(path.join(LM, "reports", "pdfWriter.js"), "utf8");
  assert.ok(!/require\((?!["']\.)/.test(writer.replace(/\/\*[\s\S]*?\*\//g, "")), "the PDF writer has no dependency");
});

test("reports hold no price-like data at any depth", async () => {
  const s = await setup();
  try {
    await s.submitted("tx-1", 1);
    await s.reports.approve({ ...s.r(), expectedVersion: 1 });
    await s.reports.generate(s.r());
    const docs = (await s.store.allLmDocs()).filter((x) => /^lms_report/.test(x.type));
    assert.equal(docs.length, 2);
    assert.ok(!/"(price|prices|fee|fees|amount|cost|charge)"/i.test(JSON.stringify(docs)));
  } finally { await s.cleanup(); }
});

test("a re-approval after a correction keeps every earlier report file and record (history is append-only)", async () => {
  const s = await setup();
  try {
    await s.submitted("tx-1", 1);
    await s.reports.approve({ ...s.r(), expectedVersion: 1 }); await s.reports.generate(s.r()); await s.reports.publish(s.r());
    const h = (await s.results.getResult(s.r())).result;
    const st = (await s.results.startCorrection({ ...s.r(), reason: "fix it", expectedRev: h.rev })).result;
    const cd = (await s.results.saveDraft({ ...s.r(), values: { ...GOOD, N: "7" }, expectedRev: st.rev, correction: true })).result;
    await s.results.submitCorrection({ ...s.r(), expectedRev: cd.rev });
    await s.reports.approve({ ...s.r(), expectedVersion: 2 }); await s.reports.generate(s.r());
    assert.equal(s.files.list().length, 2, "both PDFs are kept");
    const head = await s.store.get("lms:report:tx-1:1");
    assert.equal(head.history.length, 1); assert.equal(head.history[0].stage, "published"); assert.equal(head.reportCount, 2);
    assert.ok(await s.store.get("lms:reportver:tx-1:1:1") && await s.store.get("lms:reportver:tx-1:1:2"));
  } finally { await s.cleanup(); }
});

test("generation failure leaves the stage unchanged: no head change when the PDF cannot be stored", async () => {
  const s = await setup();
  try {
    await s.submitted("tx-1", 1);
    await s.reports.approve({ ...s.r(), expectedVersion: 1 });
    const realPut = s.files.put;
    s.files.put = () => { throw new Error("disk full"); };
    await assert.rejects(() => s.reports.generate(s.r()), /disk full/);
    s.files.put = realPut;
    assert.equal((await s.reports.getReport(s.r())).report.stage, "approved");
    assert.equal((await s.store.allLmDocs()).filter((x) => x.type === "lms_report_version").length, 0);
    assert.equal((await s.reports.generate(s.r())).report.stage, "generated", "retry works");
  } finally { await s.cleanup(); }
});
