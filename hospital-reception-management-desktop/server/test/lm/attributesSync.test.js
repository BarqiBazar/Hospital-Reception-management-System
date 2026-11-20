/**
 * Attribute documents (`lms:attr:`) across PCs and in backups. Same topology as sharedConfig.test.js: every computer has its own
 * `labtests` (patient data, never replicated) and `labconfig`; each `labconfig` replicates with one central database
 * (a PouchDB here: the CouchDB replication protocol is the same). Fixtures only.
 */
const test = require("node:test");
const assert = require("node:assert");
const PouchDB = require("pouchdb");
const { makeTempDb } = require("./helpers");
const { createLmStore, isConfigId } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createAttributeService } = require("../../lm/config/attributes");
const { isLmDocId, withoutLmDocs } = require("../../lm/database/exclusions");
const { DEFINITION, FIELD_CONFIG, H, admin } = require("./phase4Env");

const ctx = { hospitalId: H, user: admin };
const catalogue = [{ id: "alpha", name: "Test Alpha", price: 1 }];
const cleanups = [];
test.after(async () => { for (const c of cleanups.reverse()) await c(); });

const computer = async (nm) => {
  const patient = await makeTempDb(`${nm}-patient`); const config = await makeTempDb(`${nm}-config`);
  cleanups.push(patient.cleanup, config.cleanup);
  const store = createLmStore({ db: patient.db, configDb: config.db });
  const audit = createAuditService({ store });
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => catalogue });
  const attributes = createAttributeService({ store, audit, tests, templates });
  return { patient, config, store, categories, sampleTypes, templates, tests, attributes };
};
const sync = async (a, hub, b) => { for (const [x, y] of [[a.config.db, hub], [hub, b.config.db], [b.config.db, hub], [hub, a.config.db]]) await PouchDB.replicate(x, y); };

test("an attribute lives in labconfig (shared), never in labtests; it is excluded from HMS backup/cloud tools", async () => {
  const a = await computer("A");
  assert.ok(isConfigId("lms:attr:TA:HB")); assert.ok(isLmDocId("lms:attr:TA:HB"));
  assert.equal(withoutLmDocs([{ _id: "lms:attr:TA:HB" }, { _id: "other" }]).length, 1);
  await a.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await a.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await a.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TA", name: "Lab TA", hmsTestId: "alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "HB", name: "Hemoglobin", price: 120, fieldCodes: ["N"] } });
  await assert.rejects(a.patient.db.get("lms:attr:TA:HB"), (e) => e.status === 404);          // not in the never-replicated database
  assert.equal((await a.config.db.get("lms:attr:TA:HB")).price, 120);
  // the LM backup reads every document including the attribute (config documents come from labconfig)
  const all = await a.store.allLmDocs();
  assert.ok(all.some((d) => d._id === "lms:attr:TA:HB"));
  assert.equal(await a.store.countLmDocs(), all.length);
});

test("attributes and price edits replicate between two PCs; nothing is lost on either side", async () => {
  const hub = new PouchDB(`${require("os").tmpdir()}/lm-attr-hub-${Date.now()}`); cleanups.push(() => hub.destroy());
  const a = await computer("A2"); const b = await computer("B2");
  await a.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await a.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await a.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TA", name: "Lab TA", hmsTestId: "alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "HB", name: "Hemoglobin", price: 120, fieldCodes: ["N"] } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "WBC", name: "WBC", price: 80, fieldCodes: ["D"] } });
  await sync(a, hub, b);
  assert.deepEqual((await b.attributes.list(H, "TA")).map((x) => [x.code, x.price]), [["HB", 120], ["WBC", 80]]);
  const pricing = await b.attributes.pricingByHmsTest(H);                                    // the other PC prices from the same attributes
  assert.deepEqual(pricing.get("alpha").attributes.map((x) => x.price), [120, 80]);
  // edit on B, delete on A: both arrive on both PCs
  await b.attributes.update({ ...ctx, testCode: "TA", code: "HB", body: { price: 130 } });
  await a.attributes.remove({ ...ctx, testCode: "TA", code: "WBC" });
  await sync(a, hub, b);
  for (const c of [a, b]) assert.deepEqual((await c.attributes.list(H, "TA")).map((x) => [x.code, x.price]), [["HB", 130]]);
  // patient data stays local
  assert.equal((await b.patient.db.allDocs({ startkey: "lms:attr:", endkey: "lms:attr:￰" })).rows.length, 0);
});

test("LM backup includes attribute documents and restoreMissing puts a lost attribute back into labconfig (price intact)", async () => {
  const path = require("path");
  const { createFileStore } = require("../../lm/files/fileStore");
  const { createBackupService } = require("../../lm/backup/backupService");
  const { makeTempDir } = require("./helpers");
  const a = await computer("BK");
  await a.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await a.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await a.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TA", name: "Lab TA", hmsTestId: "alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "HB", name: "Hemoglobin", price: 120.5, fieldCodes: ["N"] } });
  const dirs = makeTempDir("attr-bk"); cleanups.push(async () => dirs.cleanup());
  const temps = [];
  const service = createBackupService({
    store: a.store, fileStore: createFileStore({ dir: path.join(dirs.dir, "files") }),
    getSettings: () => ({ enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups") }),
    statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
    createTempDb: async () => { const t = await makeTempDb("attr-bk-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; }, appVersion: "test",
  });
  const run = await service.runBackup();
  assert.equal(run.ok, true, JSON.stringify(run));
  const manifest = JSON.parse(require("fs").readFileSync(path.join(dirs.dir, "backups", run.name, "manifest.json"), "utf8"));
  assert.equal(manifest.countsByType.lms_attribute, 1);
  const test1 = await service.restoreTest();                                                // restore into a temporary database and compare
  assert.equal(test1.ok, true, JSON.stringify(test1));
  const cur = await a.config.db.get("lms:attr:TA:HB"); await a.config.db.remove(cur);            // simulate loss
  const r = await service.restoreMissing();
  assert.equal(r.ok, true); assert.ok(r.added >= 1);
  const back = await a.config.db.get("lms:attr:TA:HB");                                         // back in the shared database, not labtests
  assert.equal(back.price, 120.5);
  await assert.rejects(a.patient.db.get("lms:attr:TA:HB"), (e) => e.status === 404);
  for (const t of temps) await t.cleanup();
});

test("the minimum-price percentage replicates between PCs, survives a content edit of the test, and both PCs bill the same minimum", async () => {
  const { computeBill } = require("../../utils/feeEngine");
  const hub = new PouchDB(`${require("os").tmpdir()}/lm-minpct-hub-${Date.now()}`); cleanups.push(() => hub.destroy());
  const a = await computer("A3"); const b = await computer("B3");
  await a.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await a.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await a.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TA", name: "Lab TA", hmsTestId: "alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "HB", name: "Hemoglobin", price: 100, fieldCodes: ["N"] } });
  await a.attributes.create({ ...ctx, testCode: "TA", body: { code: "WBC", name: "WBC", price: 300, fieldCodes: ["D"] } });
  await a.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
  await sync(a, hub, b);
  assert.equal((await b.attributes.pricingSummary(H, "TA")).minPricePercent, 40);
  const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 5 }], patientTypes: [{ name: "Civil" }] };
  const billOn = async (c) => computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: await c.attributes.pricingByHmsTest(H), attributeSelections: { "test alpha": ["TA:HB"] } }).fee.tests[0];
  const [la, lb] = [await billOn(a), await billOn(b)];
  assert.equal(la.price, 160); assert.equal(lb.price, 160);                                   // 40% of 400 = 160 > 100 selected, on BOTH computers
  assert.deepEqual(la.pricing, lb.pricing);
  // a normal content edit of the test on B must not wipe the percentage (and the percentage itself is not versioned content)
  const v0 = (await b.tests.get(H, "TA")).version;
  await b.tests.update({ ...ctx, code: "TA", body: { description: "edited on B" } });
  assert.equal((await b.attributes.pricingSummary(H, "TA")).minPricePercent, 40);
  await b.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 50 });
  assert.equal((await b.tests.get(H, "TA")).version, v0 + 1, "only the description edit bumped the version");
  await sync(a, hub, b);
  for (const c of [a, b]) { const p = await c.attributes.pricingSummary(H, "TA"); assert.deepEqual([p.minPricePercent, p.minPrice], [50, 200]); }
  assert.equal((await billOn(a)).price, 200);
});
