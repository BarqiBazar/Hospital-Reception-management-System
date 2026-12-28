/**
 * Field prices (`fieldPrices` on the test document, config database) across PCs and in backups, plus the LEGACY attribute documents
 * (`lms:attr:`) that older installations still hold. Same topology as sharedConfig.test.js: every computer has its own `labtests`
 * (patient data, never replicated) and `labconfig`; each `labconfig` replicates with one central database (a PouchDB here: the CouchDB
 * replication protocol is the same). Fixtures only.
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
/** The shared fixture on computer `a`: category, sample type, template and an active test TA. */
const seed = async (a) => {
  await a.categories.create({ ...ctx, body: { code: "cat", name: "Category" } });
  await a.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Sample A" } });
  await a.templates.create({ ...ctx, body: { code: "tpl", name: "Template", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TA", name: "Lab TA", hmsTestId: "alpha", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });
};
const setPrices = (c, fieldPrices, extra = {}) => c.tests.update({ ...ctx, code: "TA", body: { fieldPrices, ...extra } });
const sync = async (a, hub, b) => { for (const [x, y] of [[a.config.db, hub], [hub, b.config.db], [b.config.db, hub], [hub, a.config.db]]) await PouchDB.replicate(x, y); };
const LEGACY = { _id: "lms:attr:TA:HB", type: "lms_attribute", schemaVersion: 1, hospitalId: H, testCode: "TA", code: "HB", name: "Hemoglobin", price: 90, active: true, deleted: false, fieldCodes: ["N"], sortOrder: 10 };

test("field prices live on the test document in labconfig (shared), never in labtests; old attribute ids stay config/backup-only ids", async () => {
  const a = await computer("A");
  assert.ok(isConfigId("lms:attr:TA:HB")); assert.ok(isLmDocId("lms:attr:TA:HB"));            // legacy documents are still treated as shared config
  assert.equal(withoutLmDocs([{ _id: "lms:attr:TA:HB" }, { _id: "other" }]).length, 1);
  await seed(a);
  await setPrices(a, { N: 120 });
  await assert.rejects(a.patient.db.get("lms:test:TA"), (e) => e.status === 404);              // not in the never-replicated database
  assert.deepEqual((await a.config.db.get("lms:test:TA")).fieldPrices, { N: 120 });
  assert.equal((await a.config.db.get("lms:testver:TA:1")).fieldPrices, undefined);            // the immutable version copy never carries a price
  const all = await a.store.allLmDocs();                                                       // the LM backup reads config documents from labconfig
  assert.equal(all.find((d) => d._id === "lms:test:TA").fieldPrices.N, 120);
  assert.equal(await a.store.countLmDocs(), all.length);
});

test("field prices replicate between two PCs; nothing is lost on either side", async () => {
  const hub = new PouchDB(`${require("os").tmpdir()}/lm-attr-hub-${Date.now()}`); cleanups.push(() => hub.destroy());
  const a = await computer("A2"); const b = await computer("B2");
  await seed(a); await setPrices(a, { N: 120, D: 80 });
  await sync(a, hub, b);
  assert.deepEqual((await b.tests.get(H, "TA")).fieldPrices, { N: 120, D: 80 });
  const pricing = await b.attributes.pricingByHmsTest(H);                                      // the other PC prices from the same fields
  assert.deepEqual(pricing.get("alpha").attributes.map((x) => [x.code, x.price]), [["N", 120], ["D", 80]]);
  // edit on B, sync, then clear a price on A, sync: both arrive on both PCs
  await setPrices(b, { N: 130, D: 80 }); await sync(a, hub, b);
  await setPrices(a, { N: 130 }); await sync(a, hub, b);
  for (const c of [a, b]) assert.deepEqual((await c.attributes.pricingByHmsTest(H)).get("alpha").attributes.map((x) => [x.code, x.price]), [["N", 130]]);
  // patient data stays local
  assert.equal((await b.patient.db.allDocs({ startkey: "lms:test:", endkey: "lms:test:￰" })).rows.length, 0);
});

test("LM backup carries the field prices and any LEGACY attribute document; restoreMissing puts a lost one back into labconfig", async () => {
  const path = require("path");
  const { createFileStore } = require("../../lm/files/fileStore");
  const { createBackupService } = require("../../lm/backup/backupService");
  const { makeTempDir } = require("./helpers");
  const a = await computer("BK");
  await seed(a); await setPrices(a, { N: 120.5 });
  await a.store.create({ ...LEGACY });                                                         // an older installation's attribute document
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
  assert.equal(manifest.countsByType.lms_attribute, 1); assert.equal(manifest.countsByType.lms_test, 1);
  const test1 = await service.restoreTest();                                                   // restore into a temporary database and compare
  assert.equal(test1.ok, true, JSON.stringify(test1));
  for (const id of ["lms:test:TA", "lms:attr:TA:HB"]) { const cur = await a.config.db.get(id); await a.config.db.remove(cur); }   // simulate loss
  const r = await service.restoreMissing();
  assert.equal(r.ok, true); assert.ok(r.added >= 2);
  assert.deepEqual((await a.config.db.get("lms:test:TA")).fieldPrices, { N: 120.5 });          // back in the shared database with the price intact
  assert.equal((await a.config.db.get("lms:attr:TA:HB")).price, 90);
  await assert.rejects(a.patient.db.get("lms:test:TA"), (e) => e.status === 404);
  for (const t of temps) await t.cleanup();
});

test("field prices and the minimum percentage replicate, survive a content edit of the test, and both PCs bill the same minimum", async () => {
  const { computeBill } = require("../../utils/feeEngine");
  const hub = new PouchDB(`${require("os").tmpdir()}/lm-minpct-hub-${Date.now()}`); cleanups.push(() => hub.destroy());
  const a = await computer("A3"); const b = await computer("B3");
  await seed(a); await setPrices(a, { N: 100, D: 300 }, { minPricePercent: 40 });
  await sync(a, hub, b);
  assert.equal((await b.attributes.pricingSummary(H, "TA")).minPricePercent, 40);
  const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 5 }], patientTypes: [{ name: "Civil" }] };
  const billOn = async (c) => computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: await c.attributes.pricingByHmsTest(H), attributeSelections: { "test alpha": ["TA:N"] } }).fee.tests[0];
  const [la, lb] = [await billOn(a), await billOn(b)];
  assert.equal(la.price, 160); assert.equal(lb.price, 160);                                   // 40% of 400 = 160 > 100 selected, on BOTH computers
  assert.deepEqual(la.pricing, lb.pricing);
  // a normal content edit of the test on B must not wipe the prices or the percentage (neither is versioned content)
  const v0 = (await b.tests.get(H, "TA")).version;
  await b.tests.update({ ...ctx, code: "TA", body: { description: "edited on B" } });
  assert.equal((await b.attributes.pricingSummary(H, "TA")).minPricePercent, 40);
  assert.deepEqual((await b.tests.get(H, "TA")).fieldPrices, { N: 100, D: 300 });
  await b.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 50 });
  assert.equal((await b.tests.get(H, "TA")).version, v0 + 1, "only the description edit bumped the version");
  await sync(a, hub, b);
  for (const c of [a, b]) { const p = await c.attributes.pricingSummary(H, "TA"); assert.deepEqual([p.minPricePercent, p.minPrice], [50, 200]); }
  assert.equal((await billOn(a)).price, 200);
});
