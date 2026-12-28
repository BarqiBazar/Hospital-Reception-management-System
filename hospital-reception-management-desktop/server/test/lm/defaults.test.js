/**
 * The DEFAULT LABORATORY PACKAGE: a new hospital starts with our master laboratory configuration.
 *
 * Everything runs against the REAL package file (lm/defaults/defaultPackage.json), real PouchDB (LevelDB) databases and the real
 * LM configuration services. Several computers and hospitals are simulated with separate database sets; the central CouchDB is a
 * PouchDB (same replication protocol), exactly as in sharedConfig.test.js. Fixtures only; nothing medical is invented here.
 */
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const PouchDB = require("pouchdb");
const { makeTempDb } = require("./helpers");
const { createLmStore, assertLmDoc, isConfigId } = require("../../lm/database/lmStore");
const { createAuditService } = require("../../lm/audit/auditService");
const { createNamedListService } = require("../../lm/config/namedList");
const { createCategoryService } = require("../../lm/config/categories");
const { createTemplateService } = require("../../lm/config/templates");
const { createTestService } = require("../../lm/config/tests");
const { createAttributeService } = require("../../lm/config/attributes");
const { createRegistrationCatalogue } = require("../../lm/catalogue/registrationCatalogue");
const { inspectSharedConfig, readConfigDocs } = require("../../lm/migration/configMigration");
const { createDefaultsService, MARKER_ID } = require("../../lm/defaults/defaultsService");
const { validatePackage, buildPackage, DEFAULT_ACTOR } = require("../../lm/defaults/packageBuilder");
const { createLmRouter } = require("../../lm/routes");
const { LmError } = require("../../lm/common/errors");
const { withItemIds } = require("../../utils/patientBilling");
const PKG = require("../../lm/defaults/defaultPackage.json");

/** The lab catalogue a brand-new HMS install carries in Hospital Setup (scripts/build-base.js). */
const FACTORY = [["CBC (Complete Blood Count)", 400], ["Blood Sugar (Random)", 150], ["Blood Sugar (Fasting)", 150], ["Urine R/E", 200], ["Liver Function Test (LFT)", 800], ["Renal Function Test (RFT)", 800], ["Lipid Profile", 900], ["HbA1c", 700], ["Thyroid Profile (T3/T4/TSH)", 1200], ["Dengue NS1", 600], ["Malaria ICT", 300], ["Typhoid (Widal)", 350], ["Hepatitis B (HBsAg)", 500], ["Hepatitis C (Anti-HCV)", 500], ["Pregnancy Test", 250], ["X-Ray Chest", 600]].map(([name, price]) => ({ name, price }));
const clone = (o) => JSON.parse(JSON.stringify(o));
const cleanups = [];
test.after(async () => { for (const c of cleanups.reverse()) { try { await c(); } catch (e) { /* ignore */ } } });
const tmp = (label) => path.join(os.tmpdir(), `lm-defaults-${label}-${crypto.randomUUID()}`);

/** One computer of one hospital: its own labtests, labconfig and settings databases and the real services over them. */
const computer = async (nm, hospitalId, { edited = false, operating = false, settingsDoc } = {}) => {
  const patient = await makeTempDb(`${nm}-patient`); const config = await makeTempDb(`${nm}-config`);
  const sdir = tmp(`${nm}-settings`); const settingsDb = new PouchDB(sdir);
  cleanups.push(patient.cleanup, config.cleanup, async () => { await settingsDb.destroy(); fs.rmSync(sdir, { recursive: true, force: true }); });
  // settingsDoc: undefined = a brand-new install's Hospital Setup, null = no Hospital Setup document at all (not synced yet)
  const doc = settingsDoc !== undefined ? settingsDoc : { _id: "settings-main", createdBy: hospitalId, labTests: clone(FACTORY), createdAt: "2026-01-01T00:00:00.000Z", ...(edited ? { updatedAt: "2026-02-01T00:00:00.000Z" } : {}) };
  if (doc) await settingsDb.put(doc);
  const store = createLmStore({ db: patient.db, configDb: config.db });
  const audit = createAuditService({ store });
  const sampleTypes = createNamedListService({ store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type" });
  const categories = createCategoryService({ store, audit });
  const templates = createTemplateService({ store, audit });
  const settings = {
    read: async (h) => { try { const d = await settingsDb.get("settings-main"); return d.createdBy === h ? d : null; } catch (e) { return null; } },
    // the same contract as lm/index.js: re-read, let the caller edit the list in place, stamp updatedAt, save (or skip when told there is nothing to write)
    update: async (h, mutate) => {
      const d = await settings.read(h); if (!d) throw new LmError("LMS_NOT_FOUND", "Hospital Setup has not been saved yet.", 404);
      const list = withItemIds(d.labTests); const result = mutate(list, LmError, d);
      if (result && result.noWrite) return result;
      d.labTests = list; d.updatedAt = new Date().toISOString(); await settingsDb.put(d); return result;
    },
  };
  const fetchCatalogue = async (h) => { const d = await settings.read(h); return withItemIds(d && d.labTests).map((t) => ({ id: t.id, name: t.name, price: Number(t.price) || 0 })); };
  const tests = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const attributes = createAttributeService({ store, audit, tests, templates });
  const state = { operating };
  const defaults = createDefaultsService({ configDb: config.db, settings, isFresh: async () => !state.operating, audit });
  const user = { role: "admin", _id: hospitalId, name: "Super Admin" };
  return { hospitalId, user, patient, config, settingsDb, settings, store, audit, categories, sampleTypes, templates, tests, attributes, defaults, state, fetchCatalogue };
};
const sync = async (a, hub, b) => { for (const [x, y] of [[a.config.db, hub], [hub, b.config.db], [b.config.db, hub], [hub, a.config.db]]) await PouchDB.replicate(x, y); };
const syncSettings = async (a, hub, b) => { for (const [x, y] of [[a.settingsDb, hub], [hub, b.settingsDb]]) await PouchDB.replicate(x, y); };
const hub = () => { const d = tmp("hub"); const db = new PouchDB(d); cleanups.push(async () => { await db.destroy(); fs.rmSync(d, { recursive: true, force: true }); }); return db; };
const configDocs = async (c) => (await readConfigDocs(c.config.db)).filter((d) => d.hospitalId === c.hospitalId);
const counts = async (c) => { const d = await configDocs(c); const n = (t) => d.filter((x) => x.type === t).length; return { cat: n("lms_category"), stype: n("lms_sample_type"), reason: n("lms_rejection_reason"), tpl: n("lms_template"), tplv: n("lms_template_version"), test: n("lms_test"), testv: n("lms_test_version"), attr: n("lms_attribute"), all: d.length }; };

// ------------------------------------------------------------------------------------------------------------------------------
test("THE PACKAGE: valid, hospital-neutral, configuration only (no patient, order, result, billing, user or identity data)", () => {
  assert.deepEqual(validatePackage(PKG), []);
  assert.equal(PKG.counts.documents, PKG.docs.length);
  const allowedPrefixes = ["lms:cat:", "lms:stype:", "lms:reason:", "lms:tpl:", "lms:tplver:", "lms:test:", "lms:testver:", "lms:attr:"];
  for (const d of PKG.docs) {
    assert.ok(allowedPrefixes.some((p) => d._id.startsWith(p)), `${d._id} is a configuration document`);
    assert.ok(isConfigId(d._id));
    assert.equal(d.hospitalId, undefined, `${d._id} carries no hospital`); assert.equal(d._rev, undefined);
    assert.equal(d.source, "default"); assert.deepEqual(d.lmsCreatedBy, DEFAULT_ACTOR);
    assert.doesNotThrow(() => assertLmDoc({ ...d, hospitalId: "h" }), d._id);      // the store's own guards (no HMS fields, no money outside attributes)
  }
  const json = JSON.stringify(PKG);
  for (const word of ["superadmin", "Super Admin", "admin@", "Starter catalogue seed", "password", "patient_", "receiptNumber", "orderNumber", "grandTotal", "lms:order", "lms:sample:", "lms:result", "lms:report", "lms:audit", "lms:cfg:"]) assert.equal(json.includes(word), false, `the package never mentions "${word}"`);
  // the report header / footer text is the hospital's own identity: it is not part of the package
  assert.equal(PKG.docs.some((d) => d.type === "lms_config"), false);
});

test("THE PACKAGE: the figures a hospital relies on are all there (units, reference ranges, input types, sample types, categories)", () => {
  const tests = PKG.docs.filter((d) => d.type === "lms_test");
  assert.ok(tests.length >= 100 && PKG.docs.filter((d) => d.type === "lms_category").length >= 20 && PKG.docs.filter((d) => d.type === "lms_template").length >= 20);
  assert.ok(PKG.docs.filter((d) => d.type === "lms_category").some((c) => c.parentCode) && PKG.docs.filter((d) => d.type === "lms_category").some((c) => !c.parentCode), "categories AND subcategories");
  const cbc = tests.find((t) => t.code === "CBC"); assert.ok(cbc);
  const hgb = cbc.fieldConfig.HGB; assert.ok(hgb && hgb.unit && hgb.referenceRanges.length > 0, "CBC haemoglobin has a unit and reference ranges");
  const types = new Set(PKG.docs.filter((d) => d.type === "lms_template").flatMap((t) => t.definition.sections.flatMap((s) => s.fields.map((f) => f.type))));
  for (const t of ["numeric", "decimal", "text", "dropdown"]) assert.ok(types.has(t), `input type ${t}`);
  assert.ok(PKG.docs.filter((d) => d.type === "lms_sample_type").length >= 10 && PKG.docs.filter((d) => d.type === "lms_rejection_reason").length >= 5);
  assert.equal(PKG.catalogue.length, tests.length, "one whole-test catalogue item per test");
  assert.ok(PKG.catalogue.every((i) => i.price > 0));
});

test("EVERY test of the package is priced by field: equal shares that add up exactly to the test's catalogue price, on every template field except the unpriced Comments field", () => {
  const { sumPrices } = require("../../lm/config/fieldPriceSplit");
  const price = new Map(PKG.catalogue.map((c) => [c.name.trim().toLowerCase(), c.price]));
  const tpl = new Map(PKG.docs.filter((d) => d.type === "lms_template").map((t) => [t.code, t]));
  const tests = PKG.docs.filter((d) => d.type === "lms_test");
  assert.equal(PKG.packageVersion, "3");
  assert.equal(tests.length, 141);
  for (const t of tests) {
    const fields = tpl.get(t.templateCode).definition.sections.flatMap((s) => s.fields.map((f) => f.code)).filter((c) => !/^comments?$/i.test(c));   // Comments is never priced
    assert.deepEqual(Object.keys(t.fieldPrices || {}), fields, `${t.code}: a price on every template field except Comments, in template order`);
    assert.equal(sumPrices(t.fieldPrices), price.get(t.hmsTestName.trim().toLowerCase()), `${t.code}: the field prices add up to the catalogue price`);
    const shares = Object.values(t.fieldPrices).map((v) => Math.round(v * 100));
    assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, `${t.code}: equal shares (at most one paisa apart)`);
    assert.equal(PKG.docs.find((d) => d._id === `lms:testver:${t.code}:1`).fieldPrices, undefined, `${t.code}: the immutable version carries no price`);
  }
});

test("validatePackage refuses a damaged package (nothing is ever written from it)", () => {
  const bad = (mutate, re) => { const p = clone(PKG); mutate(p); assert.match(validatePackage(p).join("\n"), re); };
  bad((p) => { p.docs[0].hospitalId = "x"; }, /must not carry hospitalId/);
  bad((p) => { p.docs[0]._rev = "1-a"; }, /must not carry _rev/);
  bad((p) => { p.format = "other"; }, /Unknown package format/);
  bad((p) => { p.formatVersion = 99; }, /Unsupported package format version/);
  bad((p) => { p.docs.find((d) => d.type === "lms_test").templateCode = "NOPE"; }, /template NOPE is not in the package/);
  bad((p) => { p.docs.find((d) => d.type === "lms_test").categoryCode = "NOPE"; }, /category NOPE/);
  bad((p) => { p.docs.find((d) => d.type === "lms_test").fieldConfig.GHOST = { unit: "x" }; }, /field settings for GHOST/);
  bad((p) => { p.docs = p.docs.filter((d) => !d._id.startsWith("lms:testver:CBC")); p.counts.documents = p.docs.length; }, /version document 1 is missing/);
  bad((p) => { p.docs.push({ ...p.docs.find((d) => d.type === "lms_category"), _id: "lms:cat:DUPE", code: "DUPE", price: 5 }); p.counts.documents = p.docs.length; }, /must not store prices/);
  bad((p) => { p.docs.push({ ...p.docs.find((d) => d.type === "lms_category"), _id: "lms:order:1", type: "lms_order" }); p.counts.documents = p.docs.length; }, /not allowed in a package/);
  bad((p) => { p.docs.find((d) => d.type === "lms_test").fieldPrices.GHOST = 5; }, /field price for GHOST/);
  bad((p) => { const t = p.docs.find((d) => d.type === "lms_test"); t.fieldPrices[Object.keys(t.fieldPrices)[0]] = -1; }, /invalid field price/);
  bad((p) => { p.docs.find((d) => d._id === "lms:testver:CBC:1").fieldPrices = { HGB: 1 }; }, /"fieldPrices" is allowed only/);          // never on an immutable version
  bad((p) => { p.catalogue = p.catalogue.slice(1); }, /the catalogue has no item/);
  bad((p) => { p.catalogue[0].price = -1; }, /invalid price/);
  bad((p) => { p.docs.push({ _id: "lms:attr:CBC:X", type: "lms_attribute", testCode: "CBC", code: "X", name: "X", price: 10, active: true, deleted: false, fieldCodes: ["NOPE"], sortOrder: 10, schemaVersion: 1, source: "default", lmsCreatedBy: DEFAULT_ACTOR, lmsCreatedAt: p.packagedAt, lmsUpdatedAt: p.packagedAt }); p.counts.documents = p.docs.length; }, /field NOPE is not in template/);
});

test("buildPackage: neutral, reproducible, and refuses data it cannot flatten safely", () => {
  const A = "hosp-x"; const at = "2026-03-03T00:00:00.000Z";
  const base = { hospitalId: A, schemaVersion: 1, lmsCreatedAt: "2025-01-01T00:00:00.000Z", lmsUpdatedAt: "2025-02-02T00:00:00.000Z", lmsCreatedBy: { id: "u1", name: "Real User" }, lmsUpdatedBy: { id: "u2", name: "Other" }, _rev: "3-abc" };
  const docs = [
    { ...base, _id: "lms:cat:C1", type: "lms_category", code: "C1", name: "Cat", active: true, source: "starter" },
    { ...base, _id: "lms:stype:S1", type: "lms_sample_type", code: "S1", name: "Blood", active: true },
    { ...base, _id: "lms:tpl:T1", type: "lms_template", code: "T1", name: "Tpl", active: true, version: 3, definition: { sections: [{ code: "A", title: "A", fields: [{ code: "F", label: "F", type: "numeric", required: true }] }] } },
    { ...base, _id: "lms:tplver:T1:3", type: "lms_template_version", code: "T1", version: 3, name: "Tpl", definition: { sections: [{ code: "A", title: "A", fields: [{ code: "F", label: "F", type: "numeric", required: true }] }] } },
    { ...base, _id: "lms:test:X", type: "lms_test", code: "X", hmsTestId: "i-x", hmsTestName: "Test X", name: "Test X", categoryCode: "C1", sampleRequirements: [{ sampleTypeCode: "S1" }], templateCode: "T1", templateVersion: 3, fieldConfig: { F: { unit: "u", precision: 0 } }, active: true, version: 5, minPricePercent: 40 },
    { ...base, _id: "lms:testver:X:5", type: "lms_test_version", code: "X", version: 5, hmsTestId: "i-x", hmsTestName: "Test X", name: "Test X", categoryCode: "C1", sampleRequirements: [{ sampleTypeCode: "S1" }], templateCode: "T1", templateVersion: 3, fieldConfig: { F: { unit: "u", precision: 0 } } },
    { ...base, _id: "lms:attr:X:A1", type: "lms_attribute", testCode: "X", code: "A1", name: "A1", price: 50, active: true, deleted: false, fieldCodes: ["F"], sortOrder: 10 },
    { ...base, _id: "lms:attr:X:OLD", type: "lms_attribute", testCode: "X", code: "OLD", name: "Old", price: 5, active: false, deleted: true, fieldCodes: [], sortOrder: 20 },
    { ...base, _id: "lms:cfg:report", type: "lms_config", hospitalName: "My Hospital" },
    { ...base, hospitalId: "someone-else", _id: "lms:cat:OTHER", type: "lms_category", code: "OTHER", name: "Other hospital", active: true },
  ];
  const settings = { labTests: [{ name: "Test X", price: 99 }], labTestsDemo: { prices: { "i-test-x": 99 } } };
  const { package: p, report } = buildPackage({ docs, settings, hospitalId: A, packagedAt: at, packageVersion: "7", skipAttributes: [] });
  assert.equal(p.docs.length, 7); assert.deepEqual(report.counts, { categories: 1, sampleTypes: 1, rejectionReasons: 0, templates: 1, tests: 1, attributes: 1, catalogueItems: 1, documents: 7 });
  assert.deepEqual(p.docs.map((d) => d._id), ["lms:attr:X:A1", "lms:cat:C1", "lms:stype:S1", "lms:test:X", "lms:testver:X:1", "lms:tpl:T1", "lms:tplver:T1:1"], "versions restart at 1; deleted attribute, report settings and another hospital's data are not shipped");
  const t = p.docs.find((d) => d._id === "lms:test:X");
  assert.equal(t.version, 1); assert.equal(t.templateVersion, 1); assert.equal(t.minPricePercent, 40);
  for (const d of p.docs) { assert.equal(d.hospitalId, undefined); assert.equal(d._rev, undefined); assert.equal(d.lmsUpdatedBy, undefined); assert.deepEqual(d.lmsCreatedBy, DEFAULT_ACTOR); assert.equal(d.lmsCreatedAt, at); }
  assert.deepEqual(p.catalogue, [{ name: "Test X", price: 99, demo: true }]);
  assert.deepEqual(buildPackage({ docs, settings, hospitalId: A, packagedAt: at, packageVersion: "7" }).package, p, "the same input gives the same package");
  assert.equal(buildPackage({ docs, settings, hospitalId: A, packagedAt: at, packageVersion: "7", skipMinPercent: ["X"] }).package.docs.find((d) => d._id === "lms:test:X").minPricePercent, undefined);
  assert.equal(buildPackage({ docs, settings, hospitalId: A, packagedAt: at, packageVersion: "7", skipAttributes: ["lms:attr:X:A1"] }).package.docs.some((d) => d.type === "lms_attribute"), false);
  // a test pinned to an older template version cannot be flattened safely
  const pinned = docs.map((d) => (d._id === "lms:test:X" ? { ...d, templateVersion: 2 } : d));
  assert.throws(() => buildPackage({ docs: pinned, settings, hospitalId: A, packagedAt: at, packageVersion: "7" }), /pinned to template T1 version 2/);
  // an edited test has an edit history in the source; the flattened version-1 document must not claim a previous version
  const edited = docs.map((d) => (d._id === "lms:testver:X:5" ? { ...d, previousVersion: 4, reason: "typing mistake" } : d));
  const flat = buildPackage({ docs: edited, settings, hospitalId: A, packagedAt: at, packageVersion: "7" }).package.docs.find((d) => d._id === "lms:testver:X:1");
  assert.equal(flat.version, 1); assert.equal(flat.previousVersion, undefined); assert.equal(flat.reason, undefined);
  assert.throws(() => buildPackage({ docs, settings: { labTests: [] }, hospitalId: A, packagedAt: at, packageVersion: "7" }), /missing in the source and no fallback price/);
});

// ------------------------------------------------------------------------------------------------------------------------------
test("A NEW HOSPITAL gets the whole default package automatically, linked to its own Hospital Setup", async () => {
  const a = await computer("fresh", "hosp-1");
  const r = await a.defaults.ensure({ hospitalId: a.hospitalId });
  assert.equal(r.status, "applied");
  const c = await counts(a);
  assert.deepEqual([c.cat, c.stype, c.reason, c.tpl, c.tplv, c.test, c.testv], [44, 12, 11, 45, 45, 141, 141]);
  assert.equal(c.all, PKG.docs.length + 1, "every package document plus the marker");
  for (const d of await configDocs(a)) assert.equal(d.hospitalId, "hosp-1", `${d._id} belongs to this hospital`);
  const marker = await a.config.db.get(MARKER_ID);
  assert.deepEqual([marker.status, marker.packageVersion, marker.hospitalId], ["applied", PKG.packageVersion, "hosp-1"]);
  // Hospital Setup: every test links to one of ITS catalogue items; whole-test prices are the package prices; demo prices are flagged
  const setup = await a.settings.read("hosp-1");
  const items = withItemIds(setup.labTests);
  assert.equal(items.length, 141 + 1, "141 package items + the factory 'X-Ray Chest' that is not a laboratory test");
  assert.equal(items.find((i) => i.name === "CBC (Complete Blood Count)").price, 1000, "package price replaces the never-edited factory price");
  assert.equal(items.find((i) => i.name === "X-Ray Chest").price, 600, "an item the package does not define is untouched");
  for (const t of await a.tests.list("hosp-1")) assert.ok(items.some((i) => i.id === t.hmsTestId), `${t.code} is linked to a Hospital Setup item`);
  const demoCount = Object.keys(setup.labTestsDemo.prices).length; assert.equal(demoCount, PKG.catalogue.filter((i) => i.demo).length);
  // the existing registration catalogue code reads it as is
  const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue: a.fetchCatalogue, tests: a.tests, categories: a.categories, attributes: a.attributes });
  const rows = (await registrationCatalogue("hosp-1")).tests;
  const cbcRow = rows.find((x) => x.code === "CBC"); assert.ok(cbcRow && cbcRow.selectable && cbcRow.group && cbcRow.price === 1000);
  assert.equal(rows.filter((x) => x.configured).length, 141);
  const local = (await a.patient.db.allDocs({ startkey: "lms:", endkey: "lms:￰", include_docs: true })).rows.map((r) => r.doc);
  assert.deepEqual(local.map((d) => d.type), ["lms_audit"], "the patient database (labtests, never replicated) holds no configuration: only the one-line audit entry of the install");
  assert.equal(local[0].action, "config.defaults.apply"); assert.equal(local[0].detail.counts.tests, 141);
});

test("EVERY packaged test passes the real configuration validators (active, complete, ready to order) and starts at version 1", async () => {
  const a = await computer("valid", "hosp-v"); await a.defaults.ensure({ hospitalId: "hosp-v" });
  const list = await a.tests.list("hosp-v"); assert.equal(list.length, 141);
  for (const t of list) {
    assert.equal(t.active, true); assert.equal(t.version, 1); assert.equal(t.templateVersion, 1);
    const again = await a.tests.update({ hospitalId: "hosp-v", user: a.user, code: t.code, body: {} });          // re-validates the whole definition as an ACTIVE test
    assert.equal(again.version, 1, `${t.code}: nothing changed, no new version`);
    const v = await a.tests.getVersion("hosp-v", t.code, 1); assert.ok(v && v.fieldConfig, `${t.code}: version 1 exists`);
    assert.ok(await a.templates.getVersion("hosp-v", t.templateCode, 1), `${t.code}: its template version exists`);
  }
  for (const tpl of await a.templates.list("hosp-v")) assert.equal(tpl.version, 1);
  assert.equal((await inspectSharedConfig(a.config.db)).duplicates.length, 0, "no duplicate tests, templates or categories");
});

test("THE HOSPITAL CUSTOMISES EVERYTHING through the normal screens; later restarts never undo it", async () => {
  const a = await computer("custom", "hosp-c"); const H = "hosp-c"; const u = a.user;
  await a.defaults.ensure({ hospitalId: H });
  // test name, category, units, reference ranges (new test version), minimum price and an attribute with its own price
  const cbc = await a.tests.get(H, "CBC");
  const fc = clone(cbc.fieldConfig); fc.HGB.unit = "g/L"; fc.HGB.referenceRanges = [{ gender: "any", low: 120, high: 170 }];
  const t2 = await a.tests.update({ hospitalId: H, user: u, code: "CBC", body: { name: "CBC - our hospital", fieldConfig: fc } });
  assert.equal(t2.version, 2); assert.equal((await a.tests.getVersion(H, "CBC", 1)).fieldConfig.HGB.unit !== "g/L", true, "version 1 keeps what results were entered against");
  const tpl = await a.templates.get(H, cbc.templateCode); const def = clone(tpl.definition); def.sections[0].fields.push({ code: "OURFIELD", label: "Our extra field", type: "text", required: false });
  assert.equal((await a.templates.update({ hospitalId: H, user: u, code: cbc.templateCode, body: { definition: def } })).version, 2);
  const cats = await a.categories.list(H); const cat = cats.find((c) => c.code === cbc.categoryCode);
  await a.categories.update({ hospitalId: H, user: u, code: cat.code, body: { name: "Renamed by the hospital" } });
  const [f1, f2] = Object.keys(cbc.fieldConfig);
  await a.tests.update({ hospitalId: H, user: u, code: "CBC", body: { fieldPrices: { [f1]: 150, [f2]: 250 } } });
  assert.deepEqual((await a.attributes.setMinPercent({ hospitalId: H, user: u, testCode: "CBC", percent: 40 })).minPrice, 160);
  const item = withItemIds((await a.settings.read(H)).labTests).find((i) => i.name === "Urine R/E");
  const setup = await a.settings.read(H); setup.labTests = withItemIds(setup.labTests).map((i) => (i.id === item.id ? { ...i, price: 333 } : i)); setup.updatedAt = new Date().toISOString(); await a.settingsDb.put(setup);
  const before = await configDocs(a);
  // a restart (and a second pass of the installer) changes nothing
  assert.equal((await a.defaults.ensure({ hospitalId: H })).status, "already-initialized");
  const after = await configDocs(a);
  assert.deepEqual(after.map((d) => [d._id, d._rev]), before.map((d) => [d._id, d._rev]), "not one document was rewritten");
  assert.equal((await a.tests.get(H, "CBC")).name, "CBC - our hospital"); assert.equal((await a.attributes.pricingSummary(H, "CBC")).fullPrice, 400);
  assert.equal(withItemIds((await a.settings.read(H)).labTests).find((i) => i.id === item.id).price, 333, "the hospital's own whole-test price is kept");
  // the deliberate 'add what is missing' also leaves every change alone and adds nothing twice
  const dry = await a.defaults.apply({ hospitalId: H, user: u, dryRun: true }); assert.equal(dry.dryRun, true); assert.equal(dry.wouldAdd.tests, 0);
  const manual = await a.defaults.apply({ hospitalId: H, user: u }); assert.deepEqual([manual.wouldAdd.tests, manual.wouldAdd.categories, manual.wouldAdd.templates], [0, 0, 0]);
  assert.equal((await a.tests.get(H, "CBC")).name, "CBC - our hospital"); assert.equal((await a.templates.get(H, cbc.templateCode)).version, 2);
  assert.equal((await counts(a)).test, 141);
  // a hospital can also add its own test, category and template next to the defaults
  assert.ok((await a.categories.list(H)).length >= 44);
});

test("RESTARTS: an interrupted install is finished (never duplicated, never overwriting an edit); a completed one is never repeated", async () => {
  const a = await computer("resume", "hosp-r"); const H = "hosp-r"; const db = a.config.db;
  // the first attempt dies half-way (power cut): only 100 documents reach the database and the marker never does
  const flaky = { get: (...x) => db.get(...x), allDocs: (...x) => db.allDocs(...x), put: (...x) => db.put(...x), bulkDocs: async (docs, o) => { await db.bulkDocs(docs.slice(0, 100), o); throw new Error("power cut"); } };
  const crashing = createDefaultsService({ configDb: flaky, settings: a.settings, isFresh: async () => true });
  await assert.rejects(() => crashing.ensure({ hospitalId: H }), /power cut/);
  assert.equal(await db.get(MARKER_ID).catch(() => null), null, "no marker: the decision was never recorded");
  assert.equal((await counts(a)).all, 100);
  // meanwhile the hospital changes one of the documents that did arrive
  const edited = await a.categories.update({ hospitalId: H, user: a.user, code: PKG.docs.find((d) => d.type === "lms_category").code, body: { name: "Edited" } });
  const r = await a.defaults.ensure({ hospitalId: H });
  assert.equal(r.status, "applied", "an earlier partial install of the package is recognised as ours, not as the hospital's own configuration");
  const c = await counts(a); assert.deepEqual([c.cat, c.test, c.testv, c.tpl, c.stype, c.reason, c.all], [44, 141, 141, 45, 12, 11, PKG.docs.length + 1], "everything is there exactly once");
  assert.equal((await a.categories.get(H, edited.code)).name, "Edited", "a customised document is never overwritten");
  assert.equal((await db.get(MARKER_ID)).status, "applied");
  const revs = (await configDocs(a)).map((d) => d._rev);
  assert.equal((await a.defaults.ensure({ hospitalId: H })).status, "already-initialized");
  assert.deepEqual((await configDocs(a)).map((d) => d._rev), revs, "a further start rewrites nothing");
});

// ------------------------------------------------------------------------------------------------------------------------------
test("EXISTING HOSPITALS ARE PRESERVED: a hospital with its own laboratory configuration, or already operating, gets nothing automatically", async () => {
  const a = await computer("own", "hosp-o"); const H = "hosp-o";
  await a.categories.create({ hospitalId: H, user: a.user, body: { code: "MINE", name: "Our own category" } });
  const before = await configDocs(a);
  const r = await a.defaults.ensure({ hospitalId: H });
  assert.deepEqual([r.status, r.reason], ["not-applied", "existing-configuration"]);
  assert.equal((await counts(a)).test, 0, "no default test was added");
  const after = await configDocs(a);
  assert.deepEqual(after.filter((d) => d._id !== MARKER_ID).map((d) => [d._id, d._rev]), before.map((d) => [d._id, d._rev]));
  assert.equal(withItemIds((await a.settings.read(H)).labTests).find((i) => i.name === "CBC (Complete Blood Count)").price, 400, "Hospital Setup untouched");
  assert.equal((await a.config.db.get(MARKER_ID)).reason, "existing-configuration");
  assert.equal((await a.defaults.ensure({ hospitalId: H })).status, "already-initialized", "the decision is final: nothing appears later");

  const b = await computer("operating", "hosp-b", { operating: true });
  const rb = await b.defaults.ensure({ hospitalId: "hosp-b" });
  assert.deepEqual([rb.status, rb.reason], ["not-applied", "hospital-already-operating"]);
  assert.equal((await counts(b)).all, 1, "only the marker");
  assert.equal(withItemIds((await b.settings.read("hosp-b")).labTests).length, 16);
});

test("Hospital Setup that was already edited keeps every price; only missing items are added", async () => {
  const a = await computer("edited", "hosp-e", { edited: true }); const H = "hosp-e";
  const r = await a.defaults.ensure({ hospitalId: H }); assert.equal(r.status, "applied");
  const items = withItemIds((await a.settings.read(H)).labTests);
  assert.equal(items.find((i) => i.name === "CBC (Complete Blood Count)").price, 400, "the hospital's 400 is kept, not replaced by the package's 1000");
  assert.equal(items.find((i) => i.name === "Lipid Profile").price, 900);
  assert.ok(items.length > 100 && items.some((i) => i.name === "Troponin I" || i.name === "HIV-1 RNA Viral Load (PCR)"), "missing items were added at their package price");
  for (const t of await a.tests.list(H)) assert.ok(items.some((i) => i.id === t.hmsTestId), `${t.code} links to an item`);
});

test("Hospital Setup missing (not synced yet): the installer waits instead of guessing", async () => {
  const a = await computer("nosetup", "hosp-n", { settingsDoc: null });
  assert.deepEqual(await a.defaults.ensure({ hospitalId: "hosp-n" }), { status: "waiting", reason: "hospital-setup-missing" });
  assert.equal((await a.config.db.get(MARKER_ID).catch(() => null)), null, "no marker, nothing decided");
  assert.equal((await counts(a)).test, 0);
});

test("MANUAL 'add what is missing' on a hospital that has its own configuration: additive only, conflicts skipped and reported", async () => {
  const a = await computer("manual", "hosp-m"); const H = "hosp-m";
  // the hospital has its own test with a package code (different content), its own template and one package test mapped under another code
  await a.categories.create({ hospitalId: H, user: a.user, body: { code: "HEM", name: "Our haematology" } });
  const sugar = withItemIds((await a.settings.read(H)).labTests).find((i) => i.name === "Blood Sugar (Random)");
  await a.sampleTypes.create({ hospitalId: H, user: a.user, body: { code: "SERUM", name: "Our serum" } });
  await a.templates.create({ hospitalId: H, user: a.user, body: { code: "OURTPL", name: "Our template", definition: { sections: [{ code: "S", title: "S", fields: [{ code: "R", label: "R", type: "text", required: false }] }] } } });
  await a.tests.create({ hospitalId: H, user: a.user, body: { code: "OURSUGAR", name: "Our sugar", hmsTestId: sugar.id, categoryCode: "HEM", sampleRequirements: [{ sampleTypeCode: "SERUM" }], templateCode: "OURTPL", fieldConfig: {}, active: true } });
  const before = new Map((await configDocs(a)).map((d) => [d._id, d._rev]));
  const dry = await a.defaults.apply({ hospitalId: H, user: a.user, dryRun: true });
  assert.equal(dry.dryRun, true); assert.ok(dry.wouldAdd.tests >= 130);
  assert.equal((await counts(a)).test, 1, "a dry run writes nothing");
  const r = await a.defaults.apply({ hospitalId: H, user: a.user });
  assert.equal(r.applied, true);
  for (const [id, rev] of before) assert.equal((await a.config.db.get(id))._rev, rev, `${id} (the hospital's own) is untouched`);
  assert.ok(r.skipped.incompatible.some((x) => /Blood Sugar|SUGAR|Random/i.test(x) || /already configured as OURSUGAR/.test(x)), "the package's Blood Sugar (Random) test is skipped because the hospital already configured that Hospital Setup test", r.skipped.incompatible);
  assert.equal((await a.tests.get(H, "OURSUGAR")).name, "Our sugar");
  assert.equal((await inspectSharedConfig(a.config.db)).duplicates.filter((d) => d.kind === "same HMS test").length, 0, "no Hospital Setup test is configured twice");
  const again = await a.defaults.apply({ hospitalId: H, user: a.user }); assert.equal(again.wouldAdd.tests, 0, "running it again adds nothing");
  assert.ok((await a.config.db.get(MARKER_ID)).lastManualApply, "the marker records the deliberate apply");
});

// ------------------------------------------------------------------------------------------------------------------------------
test("EACH HOSPITAL HAS ITS OWN INDEPENDENT COPY: customising one never touches another", async () => {
  const h1 = await computer("hosp1", "superadmin"); const h2 = await computer("hosp2", "superadmin");       // every install's Super Admin id is "superadmin"
  await h1.defaults.ensure({ hospitalId: "superadmin" }); await h2.defaults.ensure({ hospitalId: "superadmin" });
  assert.deepEqual(await counts(h1), await counts(h2));
  const same = (await configDocs(h2)).map((d) => [d._id, d._rev].join("|")).sort();
  assert.deepEqual((await configDocs(h1)).map((d) => [d._id, d._rev].join("|")).sort(), same, "two new hospitals start from the identical package (identical revisions)");
  // hospital 1 changes a name, a price, a template, adds an attribute and a minimum price; hospital 2 changes something else
  await h1.tests.update({ hospitalId: "superadmin", user: h1.user, code: "CBC", body: { name: "H1 only", fieldPrices: { [Object.keys((await h1.tests.get("superadmin", "CBC")).fieldConfig)[0]]: 10 } } });
  await h1.attributes.setMinPercent({ hospitalId: "superadmin", user: h1.user, testCode: "CBC", percent: 55 });
  const s1 = await h1.settings.read("superadmin"); s1.labTests = withItemIds(s1.labTests).map((i) => (i.name === "Lipid Profile" ? { ...i, price: 1 } : i)); await h1.settingsDb.put(s1);
  await h2.categories.update({ hospitalId: "superadmin", user: h2.user, code: PKG.docs.find((d) => d.type === "lms_category").code, body: { name: "H2 only" } });
  assert.equal((await h2.tests.get("superadmin", "CBC")).name, "CBC (Complete Blood Count)"); assert.deepEqual((await h2.tests.get("superadmin", "CBC")).fieldPrices, PKG.docs.find((d) => d._id === "lms:test:CBC").fieldPrices, "hospital 2 still has the package's field prices: hospital 1's price edit did not reach it");
  assert.equal((await h2.attributes.pricingSummary("superadmin", "CBC")).minPricePercent, 0);
  assert.equal(withItemIds((await h2.settings.read("superadmin")).labTests).find((i) => i.name === "Lipid Profile").price, 900);
  assert.equal((await h1.categories.get("superadmin", PKG.docs.find((d) => d.type === "lms_category").code)).name !== "H2 only", true);
  assert.equal((await h1.tests.get("superadmin", "CBC")).name, "H1 only");
});

test("a document that belongs to ANOTHER hospital in the same database is never touched or reused", async () => {
  const a = await computer("foreign", "hosp-own"); const H = "hosp-own";
  // another hospital's category with a package code in this very database (a mistake in deployment, but it must be harmless)
  const code = PKG.docs.find((d) => d.type === "lms_category").code;
  await a.config.db.put({ _id: `lms:cat:${code}`, type: "lms_category", schemaVersion: 1, hospitalId: "other-hospital", code, name: "Theirs", active: true, lmsCreatedAt: "2026-01-01T00:00:00.000Z", lmsUpdatedAt: "2026-01-01T00:00:00.000Z", lmsCreatedBy: { id: "x", name: "x" } });
  const r = await a.defaults.apply({ hospitalId: H, user: a.user });
  assert.deepEqual(r.skipped.otherHospital, [`lms:cat:${code}`]);
  const theirs = await a.config.db.get(`lms:cat:${code}`); assert.equal(theirs.name, "Theirs"); assert.equal(theirs.hospitalId, "other-hospital");
});

// ------------------------------------------------------------------------------------------------------------------------------
test("USERS AND DEVICES SHARE THE HOSPITAL'S CONFIGURATION: a second computer gets the same copy with no duplicates, and edits flow both ways", async () => {
  const central = hub(); const settingsHub = hub();
  const a = await computer("devA", "superadmin"); const b = await computer("devB", "superadmin", { settingsDoc: null });
  await a.defaults.ensure({ hospitalId: "superadmin" });
  await sync(a, central, b); await syncSettings(a, settingsHub, b);
  // computer B joined later: the same documents with the same revisions, and the marker
  assert.deepEqual((await configDocs(b)).map((d) => [d._id, d._rev].join("|")).sort(), (await configDocs(a)).map((d) => [d._id, d._rev].join("|")).sort());
  assert.equal((await b.defaults.ensure({ hospitalId: "superadmin" })).status, "already-initialized", "B sees the marker: it adds nothing");
  assert.equal((await counts(b)).test, 141); assert.equal((await b.tests.list("superadmin")).length, 141);
  assert.equal(withItemIds((await b.settings.read("superadmin")).labTests).find((i) => i.name === "CBC (Complete Blood Count)").price, 1000, "B also has Hospital Setup's catalogue");
  // a user on B customises; the user on A sees it; nothing is duplicated
  await b.tests.update({ hospitalId: "superadmin", user: b.user, code: "CBC", body: { name: "Renamed on B" } });
  await sync(a, central, b);                      // (a field price lives on the test document: edits to it are made one after the other, as one Administrator does)
  const firstField = Object.keys((await a.tests.get("superadmin", "CBC")).fieldConfig)[0];
  await a.tests.update({ hospitalId: "superadmin", user: a.user, code: "CBC", body: { fieldPrices: { [firstField]: 120 } } });
  await sync(a, central, b);
  for (const c of [a, b]) { assert.equal((await c.tests.get("superadmin", "CBC")).name, "Renamed on B"); assert.deepEqual((await c.tests.get("superadmin", "CBC")).fieldPrices, { [firstField]: 120 }); assert.equal((await counts(c)).test, 141); }
  const rep = await inspectSharedConfig(central); assert.deepEqual([rep.conflicts.length, rep.duplicates.length], [0, 0]);
  // B restarts: still nothing added
  assert.equal((await b.defaults.ensure({ hospitalId: "superadmin" })).status, "already-initialized");
  assert.equal((await b.patient.db.allDocs({ startkey: "lms:", endkey: "lms:￰" })).rows.every((r) => r.id.startsWith("lms:audit:")), true, "B's patient database holds no configuration, only the audit entry of its own edit");
  assert.equal((await a.patient.db.allDocs({ startkey: "lms:", endkey: "lms:￰" })).rows.every((r) => r.id.startsWith("lms:audit:")), true, "A's patient database holds only its own audit entry; the audit trail is not replicated");
});

test("TWO NEW COMPUTERS INSTALL AT THE SAME TIME (before they ever sync): identical revisions, so no conflict and no duplicate", async () => {
  const central = hub();
  const a = await computer("raceA", "superadmin"); const b = await computer("raceB", "superadmin");
  const [ra, rb] = await Promise.all([a.defaults.ensure({ hospitalId: "superadmin" }), b.defaults.ensure({ hospitalId: "superadmin" })]);
  assert.deepEqual([ra.status, rb.status], ["applied", "applied"]);
  await sync(a, central, b);
  const rep = await inspectSharedConfig(central);
  assert.equal(rep.conflicts.length, 0, "no document is in conflict");
  assert.equal(rep.duplicates.length, 0);
  assert.equal(rep.documents, PKG.docs.length + 1);
  assert.deepEqual((await counts(a)), (await counts(b)));
  assert.equal((await counts(a)).test, 141);
});

test("A COMPUTER JOINING AN EXISTING HOSPITAL that already customised its configuration never overwrites it", async () => {
  const central = hub();
  const a = await computer("joinA", "superadmin"); await a.defaults.ensure({ hospitalId: "superadmin" });
  await a.tests.update({ hospitalId: "superadmin", user: a.user, code: "CBC", body: { name: "Hospital's own CBC" } });
  await sync(a, central, a);                                                                                  // A -> central
  const b = await computer("joinB", "superadmin");
  await sync(b, central, b);                                                                                  // B catches up first (what the startup job waits for)
  assert.equal((await b.defaults.ensure({ hospitalId: "superadmin" })).status, "already-initialized");
  assert.equal((await b.tests.get("superadmin", "CBC")).name, "Hospital's own CBC");
  assert.equal((await inspectSharedConfig(b.config.db)).conflicts.length, 0);
});

// ------------------------------------------------------------------------------------------------------------------------------
test("ROUTES: only the Super Admin can read the defaults status or add the missing defaults (technician, receptionist, MS, accountant are refused)", async () => {
  const a = await computer("routes", "admin-1");
  await a.defaults.ensure({ hospitalId: "admin-1" });
  const USERS = {
    superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
    tech: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", permissions: { laborders: { view: true, create: true, edit: true } } },
    recep: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { labreports: { view: true, edit: true } } },
    ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", permissions: { laborders: { view: true, edit: true }, labreports: { view: true, edit: true }, staff: { view: true } } },
    accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  };
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: {}, audit: a.audit, backup: {}, fetchTransactions: async () => [], config: { defaults: a.defaults, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {}, reportSettings: {} } }));
  const server = http.createServer(app); await new Promise((r) => server.listen(0, "127.0.0.1", r)); cleanups.push(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, user, body) => { const res = await fetch(`${base}/lms${p}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body || {}) }); let json = null; try { json = await res.json(); } catch (e) { /* none */ } return { status: res.status, json }; };
  assert.equal((await call("GET", "/config/defaults", null)).status, 401);
  assert.equal((await call("POST", "/config/defaults/apply", null)).status, 401);
  for (const u of ["tech", "recep", "ms", "accountant"]) { assert.equal((await call("GET", "/config/defaults", u)).status, 403, `${u} GET`); assert.equal((await call("POST", "/config/defaults/apply", u, { dryRun: true })).status, 403, `${u} POST`); }
  const st = await call("GET", "/config/defaults", "superadmin");
  assert.equal(st.status, 200); assert.equal(st.json.marker.status, "applied"); assert.equal(st.json.package.tests, 141); assert.equal(st.json.hospital.packageDocumentsMissing, 0);
  const dry = await call("POST", "/config/defaults/apply", "superadmin", { dryRun: true });
  assert.equal(dry.status, 200); assert.equal(dry.json.dryRun, true); assert.equal(dry.json.wouldAdd.tests, 0);
  const real = await call("POST", "/config/defaults/apply", "superadmin", {});
  assert.equal(real.status, 200); assert.equal(real.json.applied, true);
  for (const m of ["PUT", "DELETE", "PATCH"]) assert.ok([404, 405].includes((await call(m, "/config/defaults", "superadmin")).status), `${m} is not offered`);
});
