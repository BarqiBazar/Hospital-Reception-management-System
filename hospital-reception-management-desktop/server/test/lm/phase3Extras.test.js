const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { can, describe, PERMISSIONS } = require("../../lm/authorization/access");
const { createLmStore } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { createFileStore } = require("../../lm/files/fileStore");
const { createBackupService } = require("../../lm/backup/backupService");
const { withoutLmDocs } = require("../../lm/database/exclusions");
const { makeTempDb, makeTempDir, labTx } = require("./helpers");

const tech = (laborders) => ({ _id: "t", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders } });
const superAdmin = { role: "admin", _id: "admin-1" };

test("PERMISSIONS: the existing laborders row drives everything: view / create / edit; configuration changes stay Super Admin only", () => {
  const want = (u) => Object.keys(PERMISSIONS).filter((p) => can(u, p)).sort();
  assert.deepEqual(want(tech({ view: true })), ["lms.config.view", "lms.dashboard.view", "lms.me", "lms.orders.view", "lms.reports.worklist", "lms.results.view", "lms.samples.view"]);
  assert.deepEqual(want(tech({ view: true, create: true })), ["lms.config.view", "lms.dashboard.view", "lms.me", "lms.orders.view", "lms.reports.worklist", "lms.results.enter", "lms.results.view", "lms.samples.create", "lms.samples.view"]);
  assert.deepEqual(want(tech({ view: true, edit: true })), ["lms.config.view", "lms.dashboard.view", "lms.me", "lms.orders.view", "lms.reports.approve", "lms.reports.worklist", "lms.results.correct", "lms.results.view", "lms.samples.edit", "lms.samples.view"]);
  assert.deepEqual(want(tech({ view: true, create: true, edit: true })), ["lms.config.view", "lms.dashboard.view", "lms.me", "lms.orders.view", "lms.reports.approve", "lms.reports.worklist", "lms.results.correct", "lms.results.enter", "lms.results.view", "lms.samples.create", "lms.samples.edit", "lms.samples.view"]);
  assert.equal(can(tech({ view: true, create: true, edit: true }), "lms.config.manage"), false, "a fully-flagged technician cannot configure");
  assert.deepEqual(want(tech({ create: true })), ["lms.me"], "create without view grants nothing useful");
  assert.equal(want(superAdmin).length, Object.keys(PERMISSIONS).filter((p) => !PERMISSIONS[p].work).length, "the Super Admin holds every permission except the technician's daily work");
});

test("PERMISSIONS: no other role gets any laboratory permission from laborders flags", () => {
  for (const staffRole of ["receptionist", "admin", "accountant", undefined]) {
    const u = { _id: "x", adminId: "admin-1", staffRole, permissions: { laborders: { view: true, create: true, edit: true } } };
    assert.deepEqual(Object.keys(PERMISSIONS).filter((p) => can(u, p)), ["lms.me"], String(staffRole));
  }
  assert.equal(describe(tech({ view: true })).role, "laboratory_technician");
});

test("TRUE flags only: truthy lookalikes grant nothing", () => {
  for (const v of ["true", 1, "yes", {}, []]) assert.equal(can(tech({ view: v, create: v, edit: v }), "lms.samples.create"), false, JSON.stringify(v));
});

test("NOTHING IS SEEDED: lm/index.js never creates configuration; the only writer of config documents is a Super Admin API call", () => {
  const text = fs.readFileSync(path.resolve(__dirname, "..", "..", "lm", "index.js"), "utf8");
  assert.ok(!/\.(create|setActive|save|register)\(/.test(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "")), "startup code calls no create/save function");
  const startersFile = fs.readFileSync(path.resolve(__dirname, "..", "..", "lm", "config", "templates.js"), "utf8");
  assert.match(startersFile, /createFromStarter/, "starters exist only as an explicit copy action");
});

test("BACKUP covers every Phase 3 document type, restores them identically into a temporary database, and the HMS tools skip them all", async () => {
  const live = await makeTempDb("p3-backup");
  const dirs = makeTempDir("p3-backup");
  const temps = [];
  try {
    const H = "admin-1"; const ctx = { hospitalId: H, user: superAdmin }; const techUser = { _id: "t-1", staffRole: "lab_technician", name: "Tech" };
    const store = createLmStore({ db: live.db }); const audit = createAuditService({ store }); const orders = createOrderService({ store });
    const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
    const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Reason" });
    const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
    const categories = createCategoryService({ store, audit }); const templates = createTemplateService({ store, audit });
    const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 1 }] });
    const label = createLabelConfigService({ store, audit });
    const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig: label });
    await categories.create({ ...ctx, body: { code: "c", name: "C" } });
    await sampleTypes.create({ ...ctx, body: { code: "s", name: "S" } });
    await reasons.create({ ...ctx, body: { code: "r", name: "R" } });
    await technicians.create({ ...ctx, body: { code: "T1", name: "Tech One" } });
    await templates.createFromStarter({ ...ctx, body: { starter: "narrative", code: "tp", name: "TP" } });
    await tests.create({ ...ctx, body: { code: "t", name: "T", hmsTestId: "alpha", categoryCode: "C", sampleRequirements: [{ sampleTypeCode: "S" }], templateCode: "TP", fieldConfig: {}, active: true } });
    await label.save({ ...ctx, body: { widthMm: 60, heightMm: 40 } });
    await orders.syncFromTransaction(labTx({ _id: "tx-1", createdAt: new Date(Date.now() - 3600000).toISOString(), fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
    const sample = await samples.register({ ...ctx, user: techUser, txId: "tx-1", body: { sampleTypeCode: "S", lineNos: [1], performedByCode: "T1" } });
    await samples.reject({ ...ctx, user: techUser, sampleId: sample.sampleId, body: { reasonCode: "R" } });

    const fileStore = createFileStore({ dir: path.join(dirs.dir, "files") });
    const cfg = { enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups") };
    const backup = createBackupService({ store, fileStore, getSettings: () => cfg, statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
      createTempDb: async () => { const t = await makeTempDb("p3-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; } });
    const run = await backup.runBackup();
    assert.equal(run.ok, true, JSON.stringify(run));
    const manifest = JSON.parse(fs.readFileSync(path.join(cfg.rootDir, run.name, "manifest.json"), "utf8"));
    for (const type of ["lms_category", "lms_sample_type", "lms_rejection_reason", "lms_template", "lms_template_version", "lms_test", "lms_test_version", "lms_config", "lms_sample", "lms_seq", "lms_order", "lms_audit"]) {
      assert.ok(manifest.countsByType[type] >= 1, `backup contains ${type}`);
    }
    const t = await backup.restoreTest();
    assert.equal(t.ok, true, t.detail);
    assert.equal(fs.existsSync(temps[0].dir), false);
    const all = await store.allLmDocs();
    assert.equal(withoutLmDocs(all).length, 0, "the HMS backup filter removes every one of these documents");
    assert.ok(all.every((d) => d._id.startsWith("lms:")));
  } finally { await live.cleanup(); dirs.cleanup(); }
});
