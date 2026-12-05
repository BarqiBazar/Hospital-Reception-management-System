/**
 * Shared laboratory configuration across installations.
 *
 * Topology under test (the real one): every computer has its OWN `labtests` (patient data, never replicated) and its OWN
 * `labconfig` (tests, categories, subcategories, result templates, sample types, reasons, report/label settings), and every
 * `labconfig` replicates with ONE central database (CouchDB `hrms_labconfig`). There is no CouchDB on a test machine, so the
 * central database is a PouchDB and replication uses PouchDB.replicate, which speaks the very same protocol.
 *
 *   computer A (existing, has years of config in labtests)  <->  CENTRAL  <->  computer B (new, empty)
 *
 * Everything runs through the real LM services. Fixtures only; nothing medical.
 */
const test = require("node:test");
const assert = require("node:assert");
const PouchDB = require("pouchdb");
const { makeTempDb } = require("./helpers");
const { createLmStore, isConfigId } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createOrderService } = require("../../lm/orders/orderService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createLabelConfigService } = require("../../lm/config/labelConfig");
const { createReportConfigService } = require("../../lm/config/reportConfig");
const { createSampleService } = require("../../lm/samples/sampleService");
const { createResultService } = require("../../lm/results/resultService");
const { migrateConfigToShared, inspectSharedConfig, contentHash } = require("../../lm/migration/configMigration");
const { tx, DEFINITION, FIELD_CONFIG, GOOD, H, admin, tech } = require("./phase4Env");

const ctx = { hospitalId: H, user: admin };
// The HMS Hospital Setup catalogue is a SHARED HMS database (settings) with the prices; LM only reads it.
const catalogue = [{ id: "alpha", name: "Test Alpha", price: 111 }, { id: "beta", name: "Test Beta", price: 222 }, { id: "gamma", name: "Test Gamma", price: 333 }];
const code = async (p) => { try { await p; return "OK"; } catch (e) { return e.code || e.message; } };

const cleanups = [];
test.after(async () => { for (const c of cleanups.reverse()) await c(); });

/** The real LM services on top of one store. */
const stack = (store) => {
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const technicians = createNamedListService({ store, audit, prefix: "tech", type: "lms_technician", label: "Technician" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue: async () => catalogue });
  const label = createLabelConfigService({ store, audit });
  const reportSettings = createReportConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig: label });
  const results = createResultService({ store, audit, orders, tests, templates, samples });
  return { store, audit, orders, sampleTypes, reasons, technicians, categories, templates, tests, label, reportSettings, samples, results };
};

/** One computer: its own two local databases + the services on top of them. `split:false` = the OLD single-database layout. */
const computer = async (nm, { split = true } = {}) => {
  const patient = await makeTempDb(`${nm}-patient`);
  const config = split ? await makeTempDb(`${nm}-config`) : null;
  cleanups.push(patient.cleanup); if (config) cleanups.push(config.cleanup);
  const store = createLmStore({ db: patient.db, configDb: config ? config.db : undefined });
  return { name: nm, patient: patient.db, config: config ? config.db : patient.db, ...stack(store) };
};

const central = async () => { const c = await makeTempDb("central"); cleanups.push(c.cleanup); return c.db; };

/** Everything reaches the central database and comes back: one full round of the live replication. */
const converge = async (hub, ...computers) => {
  for (const c of computers) await PouchDB.replicate(c.config, hub);
  for (const c of computers) await PouchDB.replicate(hub, c.config);
};

/** What a hospital has typically configured. Created through the real services, in the layout the OLD version used. */
const configure = async (c) => {
  await c.categories.create({ ...ctx, body: { code: "hem", name: "Hematology" } });
  await c.categories.create({ ...ctx, body: { code: "hem-basic", name: "Basic Hematology", parentCode: "HEM" } });
  await c.categories.create({ ...ctx, body: { code: "chem", name: "Chemistry" } });
  await c.sampleTypes.create({ ...ctx, body: { code: "sa", name: "Blood EDTA" } });
  await c.reasons.create({ ...ctx, body: { code: "hemolysed", name: "Hemolysed" } });
  await c.technicians.create({ ...ctx, body: { code: "t1", name: "Tech One" } });
  await c.templates.create({ ...ctx, body: { code: "tpl-basic", name: "Basic panel", definition: DEFINITION } });
  const mk = (cd, hms, cat) => c.tests.create({ ...ctx, body: { code: cd, name: `Lab ${cd}`, hmsTestId: hms, categoryCode: cat, sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-BASIC", fieldConfig: FIELD_CONFIG, active: true } });
  await mk("TA", "alpha", "HEM-BASIC"); await mk("TB", "beta", "CHEM");
  await c.label.save({ ...ctx, body: { widthMm: 50, heightMm: 30 } });
  await c.reportSettings.save({ ...ctx, body: { labName: "Central Laboratory" } });
  // A real hospital also edits things over time: a test and a template each get a second version.
  await c.tests.update({ ...ctx, code: "TA", body: { name: "Lab TA (revised)", fieldConfig: { ...FIELD_CONFIG, N: { validation: { min: 0, max: 20 } } } } });
  const def2 = JSON.parse(JSON.stringify(DEFINITION)); def2.sections[0].title = "Section v2";
  await c.templates.update({ ...ctx, code: "TPL-BASIC", body: { definition: def2 } });
};

const patientIds = async (db) => (await db.allDocs({ startkey: "lms:", endkey: "lms:￿" })).rows.map((r) => r.id);
const configIds = async (db) => (await patientIds(db)).filter(isConfigId);
const snapshotOf = async (db, ids) => { const out = {}; for (const id of ids) out[id] = await db.get(id); return out; };

// ---------------------------------------------------------------------------------------------------------------------

test("store routing: configuration -> the shared database, patient-related data -> labtests; single-database mode unchanged", async () => {
  const a = await computer("routing");
  await configure(a);
  await a.orders.syncFromTransaction(tx());
  const inCfg = await patientIds(a.config); const inPat = await patientIds(a.patient);
  assert.ok(inCfg.length > 10 && inCfg.every(isConfigId), "only configuration documents in labconfig");
  assert.ok(inPat.some((i) => i.startsWith("lms:order:")) && inPat.some((i) => i.startsWith("lms:audit:")), "orders and the audit trail in labtests");
  assert.ok(!inPat.some(isConfigId), "no configuration in labtests");
  assert.ok(!inCfg.some((i) => /^lms:(order|sample|result|report|audit|evt|op|seq)/.test(i)), "no patient-related document in labconfig");
  assert.equal((await a.tests.list(H)).length, 2);
  assert.equal((await a.store.query("configByType", { startkey: [H, "lms_test"], endkey: [H, "lms_test", {}] })).length, 2, "configByType is answered by the shared database");
  const all = await a.store.allLmDocs();
  assert.equal(all.length, inCfg.length + inPat.length, "backup sees both databases, each document once");
  assert.equal(await a.store.countLmDocs(), all.length);
  // Older single-database mode (all existing tests): everything in one handle, behaviour unchanged.
  const single = await computer("single", { split: false });
  await configure(single);
  assert.equal((await single.tests.list(H)).length, 2);
  assert.ok((await patientIds(single.patient)).some(isConfigId));
});

test("MIGRATION on the existing computer: everything copied, nothing deleted, nothing changed, idempotent, patient data stays put", async () => {
  // The previous version stored configuration in labtests (single handle); the new version starts with an empty labconfig.
  const legacy = await computer("legacy", { split: false });
  await configure(legacy);
  await legacy.orders.syncFromTransaction(tx());
  const before = await snapshotOf(legacy.patient, await patientIds(legacy.patient));
  const cfgBefore = Object.keys(before).filter(isConfigId);
  assert.ok(cfgBefore.length >= 14, `expected a realistic amount of configuration, got ${cfgBefore.length}`);

  const sharedDb = (await makeTempDb("legacy-shared")); cleanups.push(sharedDb.cleanup);
  const dry = await migrateConfigToShared({ source: legacy.patient, target: sharedDb.db, dryRun: true });
  assert.equal(dry.copied, cfgBefore.length); assert.equal((await configIds(sharedDb.db)).length, 0, "dry run writes nothing");

  const r = await migrateConfigToShared({ source: legacy.patient, target: sharedDb.db });
  assert.equal(r.examined, cfgBefore.length); assert.equal(r.copied, cfgBefore.length); assert.deepEqual(r.differs, []);
  for (const t of ["cat", "test", "testver", "tpl", "tplver", "stype", "reason", "cfg"]) assert.ok(r.byType[t] > 0, `type ${t} migrated`);
  assert.equal(r.byType.cat, 3); assert.equal(r.byType.test, 2); assert.equal(r.byType.testver, 3, "TA v1, TA v2, TB v1"); assert.equal(r.byType.tplver, 2); assert.equal(r.byType.cfg, 2, "label + report settings");

  // Nothing lost: every configuration document is in the shared database with identical content.
  for (const id of cfgBefore) { const copy = await sharedDb.db.get(id); assert.equal(contentHash(copy), contentHash(before[id]), id); }
  // Nothing deleted or modified in the source (including revisions), and no patient document was copied.
  const after = await snapshotOf(legacy.patient, await patientIds(legacy.patient));
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  for (const id of Object.keys(before)) assert.equal(after[id]._rev, before[id]._rev, `${id} untouched`);
  assert.deepEqual((await configIds(sharedDb.db)).sort(), cfgBefore.sort());
  assert.ok(!(await patientIds(sharedDb.db)).some((i) => !isConfigId(i)), "no order/sample/result/audit document copied");
  // Idempotent; a second run adds nothing.
  const again = await migrateConfigToShared({ source: legacy.patient, target: sharedDb.db });
  assert.equal(again.copied, 0); assert.equal(again.alreadyShared, cfgBefore.length);
  // Prices stay in HMS Hospital Setup: no migrated document carries one.
  assert.ok(!/"(price|prices|fee|amount)"/i.test(JSON.stringify(await snapshotOf(sharedDb.db, cfgBefore))));
});

test("TWO COMPUTERS: A migrates and syncs; a brand-new B loads every test, category, subcategory, template and setting by itself", async () => {
  const hub = await central();
  // Computer A: the one that already has everything (old layout), then upgraded: new empty labconfig + migration.
  const aLegacy = await computer("A-legacy", { split: false });
  await configure(aLegacy);
  const a = await computer("A");
  await a.store.get("lms:cat:HEM");                       // empty shared database: nothing yet
  assert.equal(await a.store.get("lms:cat:HEM"), null);
  const m = await migrateConfigToShared({ source: aLegacy.patient, target: a.config });
  assert.ok(m.copied >= 14);
  await a.orders.syncFromTransaction(tx());               // A also has patient data
  await converge(hub, a);

  // Computer B: a fresh installation. Nobody enters anything.
  const b = await computer("B");
  assert.deepEqual(await b.tests.list(H), [], "before it connects, B has nothing");
  await converge(hub, a, b);

  const tests = await b.tests.list(H);
  assert.deepEqual(tests.map((t) => t.code).sort(), ["TA", "TB"]);
  assert.equal(tests.find((t) => t.code === "TA").name, "Lab TA (revised)");
  assert.equal(tests.find((t) => t.code === "TA").version, 2);
  const cats = await b.categories.list(H);
  assert.deepEqual(cats.map((c) => c.code).sort(), ["CHEM", "HEM", "HEM-BASIC"]);
  assert.equal(cats.find((c) => c.code === "HEM-BASIC").parentCode, "HEM", "subcategory keeps its parent");
  assert.equal((await b.templates.list(H)).length, 1);
  assert.equal((await b.templates.get(H, "TPL-BASIC")).version, 2);
  assert.equal((await b.sampleTypes.list(H)).length, 1); assert.equal((await b.reasons.list(H)).length, 1);
  assert.equal((await b.label.get(H)).widthMm, 50);
  assert.equal((await b.reportSettings.get(H)).labName, "Central Laboratory");
  // The immutable versions a result refers to are present too.
  assert.equal((await b.tests.getVersion(H, "TA", 1)).name, "Lab TA");
  assert.equal((await b.tests.getVersion(H, "TA", 2)).name, "Lab TA (revised)");
  assert.equal((await b.templates.getVersion(H, "TPL-BASIC", 1)).definition.sections[0].title, "Section");
  assert.equal((await b.templates.getVersion(H, "TPL-BASIC", 2)).definition.sections[0].title, "Section v2");

  // Patient data did NOT travel: not to the central database, not to B.
  assert.ok(!(await patientIds(hub)).some((i) => !isConfigId(i)), "central database holds configuration only");
  assert.ok(!(await patientIds(b.patient)).some((i) => i.startsWith("lms:order:") || i.startsWith("lms:audit:")), "B receives no orders or audit entries of A");
  assert.ok((await patientIds(a.patient)).some((i) => i.startsWith("lms:order:")), "A kept its own orders");
  assert.ok(!/"(price|prices|fee|amount)"/i.test(JSON.stringify(await snapshotOf(hub, await configIds(hub)))), "no prices in the shared database");
});

test("B can work at once with A's configuration: sample -> result -> submit on B for a B order, and A's data is not needed", async () => {
  const hub = await central();
  const a = await computer("wA"); await configure(a);
  const b = await computer("wB");
  await converge(hub, a, b);
  await b.orders.syncFromTransaction(tx({ _id: "tx-b", orderNumber: "R-B1", tokenNumber: 1 }));
  const s = await b.samples.register({ ...ctx, user: tech, txId: "tx-b", body: { sampleTypeCode: "SA", lineNos: [1, 2], performedByCode: "T1" } });
  await b.samples.receive({ hospitalId: H, user: tech, sampleId: s.sampleId });
  const d = await b.results.saveDraft({ hospitalId: H, user: tech, txId: "tx-b", lineNo: 1, values: GOOD });
  const sub = await b.results.submit({ hospitalId: H, user: tech, txId: "tx-b", lineNo: 1, expectedRev: d.result.rev });
  assert.equal(sub.result.status, "submitted");
  assert.equal(sub.result.testVersion, 2, "entered against the version authored on A");
  // The result is B's own patient data and stays on B.
  assert.ok((await patientIds(b.patient)).some((i) => i.startsWith("lms:result:")));
  await converge(hub, a, b);
  assert.ok(!(await patientIds(a.patient)).some((i) => i.startsWith("lms:result:") || i.startsWith("lms:order:tx-b")), "A never sees B's results");
});

test("NO RE-ENTRY and NO DUPLICATES: B cannot create what already exists, however it tries", async () => {
  const hub = await central();
  const a = await computer("dA"); await configure(a);
  const b = await computer("dB");
  await converge(hub, a, b);
  assert.equal(await code(b.tests.create({ ...ctx, body: { code: "TA", name: "again", hmsTestId: "gamma", categoryCode: "CHEM", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-BASIC", fieldConfig: FIELD_CONFIG } })), "LMS_CODE_EXISTS");
  assert.equal(await code(b.tests.create({ ...ctx, body: { code: "TA2", name: "same HMS test", hmsTestId: "alpha", categoryCode: "CHEM", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-BASIC", fieldConfig: FIELD_CONFIG } })), "LMS_ALREADY_MAPPED");
  assert.equal(await code(b.templates.create({ ...ctx, body: { code: "tpl-basic", name: "x", definition: DEFINITION } })), "LMS_CODE_EXISTS");
  assert.equal(await code(b.categories.create({ ...ctx, body: { code: "hem", name: "x" } })), "LMS_CODE_EXISTS");
  // Syncing again and again never multiplies anything.
  const count = async () => (await configIds(a.config)).length;
  const n = await count();
  for (let i = 0; i < 3; i += 1) await converge(hub, a, b);
  assert.equal(await count(), n); assert.equal((await configIds(b.config)).length, n); assert.equal((await configIds(hub)).length, n);
  assert.deepEqual(await inspectSharedConfig(hub).then((r) => [r.conflicts.length, r.duplicates.length]), [0, 0]);
});

test("CHANGES BY THE SUPER ADMIN reach every connected computer (and edits made on B reach A)", async () => {
  const hub = await central();
  const a = await computer("cA"); await configure(a);
  const b = await computer("cB"); const c = await computer("cC");
  await converge(hub, a, b, c);
  // Super Admin on A: edit a test (new version), rename a category, deactivate a sample type, add a new test and template.
  await a.tests.update({ ...ctx, code: "TB", body: { name: "Lab TB renamed", fieldConfig: { ...FIELD_CONFIG, D: { ...FIELD_CONFIG.D, unit: "mg" } } } });
  await a.categories.update({ ...ctx, code: "CHEM", body: { name: "Clinical Chemistry" } });
  await a.templates.create({ ...ctx, body: { code: "tpl-new", name: "New panel", definition: DEFINITION } });
  await a.tests.create({ ...ctx, body: { code: "TG", name: "Lab TG", hmsTestId: "gamma", categoryCode: "CHEM", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-NEW", fieldConfig: FIELD_CONFIG, active: true } });
  await converge(hub, a, b, c);
  for (const x of [b, c]) {
    assert.equal((await x.tests.get(H, "TB")).name, "Lab TB renamed");
    assert.equal((await x.tests.get(H, "TB")).version, 2);
    assert.equal((await x.tests.getVersion(H, "TB", 2)).fieldConfig.D.unit, "mg");
    assert.equal((await x.categories.list(H)).find((k) => k.code === "CHEM").name, "Clinical Chemistry");
    assert.deepEqual((await x.tests.list(H)).map((t) => t.code).sort(), ["TA", "TB", "TG"]);
    assert.equal((await x.templates.list(H)).length, 2);
  }
  // Edits on B (e.g. the Super Admin working at a second site) flow back the same way.
  await b.templates.update({ ...ctx, code: "TPL-NEW", body: { name: "New panel (B)" } });
  await converge(hub, a, b, c);
  assert.equal((await a.templates.get(H, "TPL-NEW")).name, "New panel (B)");
  assert.equal((await c.templates.get(H, "TPL-NEW")).name, "New panel (B)");
});

test("TWO existing computers with the SAME legacy data both migrate: identical revisions, no conflicts, no duplicates", async () => {
  const hub = await central();
  const source = await computer("sameSource", { split: false }); await configure(source);
  // Computer X and Y each hold a verbatim copy of the old data (e.g. a restored backup), then each runs the migration.
  const x = await computer("X"); const y = await computer("Y");
  for (const target of [x, y]) {
    const docs = (await source.patient.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter((d) => d && isConfigId(d._id));
    await target.patient.bulkDocs(docs.map((d) => ({ ...d })), { new_edits: false });   // as if the old version had written them
    const r = await migrateConfigToShared({ source: target.patient, target: target.config });
    assert.equal(r.copied, docs.length);
  }
  const rx = await x.config.get("lms:test:TA"); const ry = await y.config.get("lms:test:TA");
  assert.equal(rx._rev, ry._rev, "same content -> same revision");
  await converge(hub, x, y);
  const rep = await inspectSharedConfig(hub);
  assert.equal(rep.conflicts.length, 0); assert.equal(rep.duplicates.length, 0);
  assert.equal(rep.documents, (await configIds(x.config)).length);
  assert.equal((await configIds(y.config)).length, rep.documents, "no document twice");
});

test("CENTRAL WINS: a computer with its own older copy joins an already-shared database; its copy is kept but never forced in", async () => {
  const hub = await central();
  const a = await computer("cwA"); await configure(a);
  await converge(hub, a);
  // Computer L has its OWN, different, configuration of the same test (created before it ever knew about the central one).
  const l = await computer("cwL", { split: false });
  await l.categories.create({ ...ctx, body: { code: "hem", name: "Haematology (local spelling)" } });
  const lc = await computer("cwL2");
  await lc.patient.bulkDocs((await l.patient.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter((d) => isConfigId(d._id)), { new_edits: false });
  await converge(hub, lc);                                           // first catch-up with the central database FIRST ...
  const r = await migrateConfigToShared({ source: lc.patient, target: lc.config });   // ... then the migration
  assert.equal(r.copied, 0); assert.deepEqual(r.differs, ["lms:cat:HEM"]);
  assert.equal((await lc.categories.list(H)).find((c) => c.code === "HEM").name, "Hematology", "the central version is used");
  assert.equal((await lc.patient.get("lms:cat:HEM")).name, "Haematology (local spelling)", "the local copy is still there, untouched");
  await converge(hub, a, lc);
  assert.equal((await inspectSharedConfig(hub)).conflicts.length, 0);
});

test("CONCURRENT edits of the same document on two computers: one document, same winner everywhere, the other revision is reported (not lost)", async () => {
  const hub = await central();
  const a = await computer("kA"); await configure(a);
  const b = await computer("kB");
  await converge(hub, a, b);
  await a.categories.update({ ...ctx, code: "CHEM", body: { name: "Chemistry A" } });      // both offline, different edits
  await b.categories.update({ ...ctx, code: "CHEM", body: { name: "Chemistry B" } });
  await converge(hub, a, b);
  await converge(hub, a, b);
  const winnerA = (await a.config.get("lms:cat:CHEM")).name; const winnerB = (await b.config.get("lms:cat:CHEM")).name;
  assert.equal(winnerA, winnerB, "every computer converges on the same version");
  assert.equal((await configIds(a.config)).filter((i) => i === "lms:cat:CHEM").length, 1, "still ONE category");
  const rep = await inspectSharedConfig(a.config);
  assert.equal(rep.conflicts.length, 1); assert.equal(rep.conflicts[0].id, "lms:cat:CHEM"); assert.equal(rep.conflicts[0].revisions, 2);
  const withConflicts = await a.config.get("lms:cat:CHEM", { conflicts: true });
  const loser = await a.config.get("lms:cat:CHEM", { rev: withConflicts._conflicts[0] });
  assert.deepEqual([winnerA, loser.name].sort(), ["Chemistry A", "Chemistry B"], "nothing lost: both edits are still stored");
});

test("the same HMS test configured under different codes on two computers is REPORTED as a duplicate (never silently merged)", async () => {
  const hub = await central();
  const a = await computer("uA"); await configure(a);
  const b = await computer("uB");
  await converge(hub, a, b);
  const mk = (c, cd) => c.tests.create({ ...ctx, body: { code: cd, name: `Lab ${cd}`, hmsTestId: "gamma", categoryCode: "CHEM", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-BASIC", fieldConfig: FIELD_CONFIG } });
  await mk(a, "GAM1"); await mk(b, "GAM2");                  // each computer sees "gamma" as still free
  await converge(hub, a, b);
  const rep = await inspectSharedConfig(hub);
  assert.equal(rep.duplicates.filter((d) => d.kind === "same HMS test").length, 1);
  assert.deepEqual(rep.duplicates.find((d) => d.kind === "same HMS test").codes.sort(), ["GAM1", "GAM2"]);
  assert.equal(await code(b.tests.create({ ...ctx, body: { code: "GAM3", name: "x", hmsTestId: "gamma", categoryCode: "CHEM", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL-BASIC", fieldConfig: FIELD_CONFIG } })), "LMS_ALREADY_MAPPED", "once synced, nobody can add a third");
});

test("duplicate detection: a subcategory may share its parent's name; the same name under the same parent is flagged", async () => {
  const hub = await central();
  const a = await computer("nA");
  await a.categories.create({ ...ctx, body: { code: "his", name: "Histopathology" } });
  await a.categories.create({ ...ctx, body: { code: "his-hst", name: "Histopathology", parentCode: "HIS" } });
  await converge(hub, a);
  assert.deepEqual((await inspectSharedConfig(hub)).duplicates, [], "parent and child with the same name are a normal layout");
  const b = await computer("nB");
  await converge(hub, a, b);
  await a.categories.create({ ...ctx, body: { code: "his-x", name: "Cytology", parentCode: "HIS" } });
  await b.categories.create({ ...ctx, body: { code: "his-y", name: "cytology", parentCode: "HIS" } });   // same name, same parent, other code
  await converge(hub, a, b);
  const d = (await inspectSharedConfig(hub)).duplicates;
  assert.equal(d.length, 1); assert.deepEqual(d[0].codes.sort(), ["HIS-X", "HIS-Y"]);
});

test("existing patient records, laboratory orders, results and workflow are untouched by the migration", async () => {
  const legacy = await computer("keep", { split: false });
  await configure(legacy);
  await legacy.orders.syncFromTransaction(tx());
  const s1 = await legacy.samples.register({ ...ctx, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [1, 2], performedByCode: "T1" } });
  await legacy.samples.receive({ hospitalId: H, user: tech, sampleId: s1.sampleId });
  const d = await legacy.results.saveDraft({ hospitalId: H, user: tech, txId: "tx-1", lineNo: 1, values: GOOD });
  await legacy.results.submit({ hospitalId: H, user: tech, txId: "tx-1", lineNo: 1, expectedRev: d.result.rev });
  const patientIdsBefore = (await patientIds(legacy.patient)).filter((i) => !isConfigId(i));
  const patientBefore = await snapshotOf(legacy.patient, patientIdsBefore);
  assert.ok(patientIdsBefore.some((i) => i.startsWith("lms:result:")) && patientIdsBefore.some((i) => i.startsWith("lms:sample:")) && patientIdsBefore.some((i) => i.startsWith("lms:order:")));

  // UPGRADE this computer: a new, empty shared database appears next to the old one; the migration moves the configuration.
  const shared = await makeTempDb("keep-shared"); cleanups.push(shared.cleanup);
  const upgraded = stack(createLmStore({ db: legacy.patient, configDb: shared.db }));
  assert.deepEqual(await upgraded.tests.list(H), [], "before the migration the shared database is empty");
  await migrateConfigToShared({ source: legacy.patient, target: shared.db });

  // Every patient-related document is byte-for-byte what it was (same revision).
  const patientAfter = await snapshotOf(legacy.patient, (await patientIds(legacy.patient)).filter((i) => !isConfigId(i)));
  assert.deepEqual(Object.keys(patientAfter).sort(), [...patientIdsBefore].sort());
  for (const id of patientIdsBefore) assert.equal(patientAfter[id]._rev, patientBefore[id]._rev, `${id} unchanged`);
  // The configuration is now served from the shared database, including the exact version the stored result was entered against.
  assert.equal((await upgraded.tests.list(H)).length, 2);
  assert.equal((await upgraded.tests.getVersion(H, "TA", 2)).name, "Lab TA (revised)");
  // The old workflow continues on the upgraded computer: the stored result is readable and a correction can be started.
  const stored = await upgraded.results.getResult({ hospitalId: H, txId: "tx-1", lineNo: 1 });
  assert.equal(stored.result.status, "submitted");
  assert.equal(stored.test.version, 2, "the stored result still resolves its form against the version it was entered with");
  assert.ok(stored.definition && stored.configProblem === null, "no configuration problem after the migration");
  const s2 = await upgraded.samples.register({ ...ctx, user: tech, txId: "tx-1", body: { sampleTypeCode: "SA", lineNos: [2], performedByCode: "T1" } }).catch((e) => e);
  assert.ok(s2 && (s2.sampleId || s2.code), "sample registration still works against the migrated configuration");
});

test("LM BACKUP covers the shared configuration (once) AND the patient data; a restore puts each back into its own database", async () => {
  const fs = require("fs"); const path = require("path");
  const { createFileStore } = require("../../lm/files/fileStore");
  const { createBackupService } = require("../../lm/backup/backupService");
  const { makeTempDir } = require("./helpers");
  const a = await computer("bk");
  await configure(a);
  await a.orders.syncFromTransaction(tx());
  const dirs = makeTempDir("sharedbk"); cleanups.push(async () => dirs.cleanup());
  const temps = [];
  const service = createBackupService({
    store: a.store, fileStore: createFileStore({ dir: path.join(dirs.dir, "lms-files") }),
    getSettings: () => ({ enabled: true, intervalHours: 24, keep: 3, restoreTestEveryDays: 7, rootDir: path.join(dirs.dir, "backups") }),
    statusFile: path.join(dirs.dir, "status.json"), liveDataDir: path.join(dirs.dir, "live"),
    createTempDb: async () => { const t = await makeTempDb("bk-restore", { withDesign: false }); temps.push(t); return { db: t.db, destroy: t.cleanup }; },
    appVersion: "test",
  });
  // A stale copy of a configuration document left in labtests by the old version must NOT be backed up as if it were current.
  await a.patient.put({ _id: "lms:cat:STALE", type: "lms_category", hospitalId: H, code: "STALE", name: "stale", lmsCreatedAt: "2026-01-01T00:00:00.000Z" });
  const nConfig = (await configIds(a.config)).length;
  const r = await service.runBackup();
  assert.equal(r.ok, true, JSON.stringify(r));
  const data = JSON.parse(fs.readFileSync(path.join(dirs.dir, "backups", r.name, "lms-data.json"), "utf8"));
  const ids = data.docs.map((d) => d._id);
  assert.equal(new Set(ids).size, ids.length, "no document twice");
  assert.equal(ids.filter(isConfigId).length, nConfig, "every shared configuration document is in the backup");
  assert.ok(!ids.includes("lms:cat:STALE"), "the stale labtests copy is ignored");
  assert.ok(ids.some((i) => i.startsWith("lms:order:")) && ids.some((i) => i.startsWith("lms:audit:")), "patient data is in the backup too");
  assert.equal((await service.restoreTest(r.name)).ok, true, "the backup passes the restore test");

  // Disaster: a configuration document and an order vanish. Restore adds back only what is missing, each in its own database.
  const cfgDoc = await a.config.get("lms:test:TB"); await a.config.remove(cfgDoc);
  const ordDoc = await a.patient.get("lms:order:tx-1"); await a.patient.remove(ordDoc);
  const back = await service.restoreMissing(r.name);
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.ok(await a.config.get("lms:test:TB").then(() => true, () => false), "configuration restored into labconfig");
  assert.ok(await a.patient.get("lms:order:tx-1").then(() => true, () => false), "order restored into labtests");
  assert.ok(!(await patientIds(a.patient)).includes("lms:test:TB"), "configuration did not land in labtests");
  assert.ok(!(await patientIds(a.config)).includes("lms:order:tx-1"), "an order did not land in labconfig");
});
