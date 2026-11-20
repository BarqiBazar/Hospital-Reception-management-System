/**
 * @module LM/Defaults/DefaultsService
 *
 * Installs the DEFAULT LABORATORY PACKAGE (see packageBuilder.js and defaultPackage.json) into a hospital's own laboratory
 * configuration, so a new hospital starts with the master configuration already in place.
 *
 *  - AUTOMATIC (ensure): for a NEW hospital only. It runs once; a marker document `lms:cfg:defaults` records that the decision was
 *    taken, so a restart, a second computer, a restore or a deleted test can never bring the defaults back or duplicate them.
 *    It applies only when the hospital has no laboratory configuration of its own AND has not started operating (no HMS
 *    transactions). Otherwise it records "not applied" and touches nothing.
 *  - MANUAL (apply): the Super Admin can add what is MISSING from the package to a hospital that already has configuration. Anything
 *    that exists, however it was changed, is left exactly as it is.
 *
 * Guarantees:
 *  - INDEPENDENT COPY: documents are written with the hospital's own id into that hospital's own `labconfig` database. Nothing is
 *    shared between hospitals; a hospital edits its copy through the normal configuration screens.
 *  - SHARED BY EVERY COMPUTER OF THE HOSPITAL: the documents live in the replicated `labconfig` database, keyed by code
 *    (`lms:test:<CODE>`), so one copy exists per hospital however many users and devices it has.
 *  - NO CONFLICT FOR IDENTICAL DATA: each document gets a revision derived from its content (the same technique as the
 *    shared-configuration migration), so two computers that apply the same package produce the very same revision and replication
 *    has nothing to reconcile. A later edit on any computer simply becomes revision 2.
 *  - NEVER OVERWRITES: an id that already exists is skipped (and reported). A document of another hospital is never touched.
 *  - CONFIGURATION ONLY: nothing but the package is written; no patient, order, result, billing or account data is read or copied.
 *  - Hospital Setup lab catalogue: the tests link to Hospital Setup items by name. Missing items are ADDED with the package price. On a
 *    NEW hospital whose Hospital Setup has never been saved, the package prices also replace the factory prices; anywhere else an
 *    existing price is never changed.
 */
const { LmError } = require("../common/errors");
const { assertLmDoc } = require("../database/lmStore");
const { contentHash, readConfigDocs } = require("../migration/configMigration");
const { validatePackage, DEFAULT_ACTOR, SOURCE } = require("./packageBuilder");
const { withItemIds } = require("../../utils/patientBilling");

const MARKER_ID = "lms:cfg:defaults";
const norm = (s) => String(s || "").trim().toLowerCase();
const fieldCodesOf = (definition) => ((definition && definition.sections) || []).flatMap((s) => (s.fields || []).map((f) => f.code));
const DEMO_NOTE = "DEMO PRICES set by the default laboratory package. They are not official hospital prices; change them in Hospital Setup.";

const defaultLoad = () => require("./defaultPackage.json");

/**
 * @param {object} o
 * @param {object} o.configDb     the hospital's shared `labconfig` database (PouchDB-like)
 * @param {{read:(hospitalId:string)=>Promise<object|null>, update:(hospitalId:string, mutate:(list:object[], LmError:Function, doc:object)=>object)=>Promise<object>}} o.settings
 *        Hospital Setup access: `update` re-reads the document, calls `mutate` (which edits the catalogue list in place and may set doc.labTestsDemo;
 *        returning { noWrite: true } skips the save), stamps updatedAt and saves, retrying on a conflict. It throws LMS_NOT_FOUND when there is no document.
 * @param {()=>Promise<boolean>} o.isFresh   true while the hospital has no HMS transactions (has not started operating)
 * @param {object} [o.audit]
 * @param {()=>object} [o.loadPackage]
 */
const createDefaultsService = ({ configDb, settings, isFresh, audit = null, loadPackage = defaultLoad, now = () => new Date(), logInfo = () => {} }) => {
  let cached = null;
  const pkgOf = () => {
    if (cached) return cached;
    const pkg = loadPackage();
    const errors = validatePackage(pkg);
    if (errors.length) throw new LmError("LMS_DEFAULTS_INVALID", `The default laboratory package is not valid: ${errors.slice(0, 3).join("; ")}`, 500);
    cached = pkg;
    return pkg;
  };

  const getDoc = async (id) => { try { return await configDb.get(id); } catch (e) { if (e && (e.status === 404 || e.name === "not_found")) return null; throw e; } };
  const getMarker = async (hospitalId) => { const m = await getDoc(MARKER_ID); return m && m.hospitalId === hospitalId ? m : null; };

  /** The hospital's own configuration documents, excluding the marker and anything an earlier (interrupted) default install wrote. */
  const ownConfigCount = async (hospitalId) => (await readConfigDocs(configDb)).filter((d) => d.hospitalId === hospitalId && d._id !== MARKER_ID && d.source !== SOURCE).length;

  /** Package documents for this hospital: its id stamped, tests linked to ITS catalogue item ids (by name). */
  const documentsFor = (pkg, hospitalId, idByName) => pkg.docs.map((d) => {
    const doc = { ...JSON.parse(JSON.stringify(d)), hospitalId };
    if (doc.type === "lms_test" || doc.type === "lms_test_version") { const id = idByName.get(norm(doc.hmsTestName)); if (id) doc.hmsTestId = id; }
    return doc;
  });

  /**
   * Merge the package catalogue into the Hospital Setup document (in memory). Returns the ids by name and what changed.
   * `adoptPrices`: replace the price of an item that already exists (only for a new hospital whose Hospital Setup was never saved).
   */
  const mergeCatalogue = (doc, pkg, { adoptPrices }) => {
    const items = withItemIds(doc.labTests);
    const demo = { ...((doc.labTestsDemo && doc.labTestsDemo.prices) || {}) };
    const byName = new Map(items.map((i) => [norm(i.name), i]));
    const idByName = new Map(items.map((i) => [norm(i.name), i.id]));
    const result = { added: 0, repriced: 0, flagged: 0, kept: 0 };
    for (const c of pkg.catalogue) {
      const key = norm(c.name); const have = byName.get(key);
      if (!have) {
        const [fresh] = withItemIds([{ name: c.name, price: c.price }]);
        items.push({ id: fresh.id, name: fresh.name, price: c.price }); idByName.set(key, fresh.id);
        if (c.demo) demo[fresh.id] = c.price; else delete demo[fresh.id];
        result.added += 1;
      } else if (adoptPrices) {
        // a new hospital whose Hospital Setup was never saved takes the package price AND its demo flag for an item the factory list already had
        const priceChanged = have.price !== c.price; const wasDemo = demo[have.id] !== undefined;
        if (priceChanged) have.price = c.price;
        if (c.demo) demo[have.id] = c.price; else delete demo[have.id];
        if (priceChanged) result.repriced += 1; else if (wasDemo !== c.demo) result.flagged += 1; else result.kept += 1;
      } else result.kept += 1;
    }
    const changed = result.added > 0 || result.repriced > 0 || result.flagged > 0;
    return { items, demo, idByName, changed, ...result };
  };

  const hmsIdsOfExisting = (existing) => { const m = new Map(); for (const d of existing) if (d.type === "lms_test") m.set(d.hmsTestId, d.code); return m; };

  /** Decide, for every package document, whether it is written or skipped (and why). Pure given its inputs. */
  const plan = (docs, existing, hospitalId) => {
    const have = new Map(existing.map((d) => [d._id, d]));
    const foreignIds = new Set(); // ids that exist but belong to another hospital's configuration in the same database
    const skipped = { existing: [], otherHospital: [], incompatible: [] };
    const hmsUsed = hmsIdsOfExisting(existing.filter((d) => d.hospitalId === hospitalId));
    const write = [];
    const skipCodes = new Set();      // test codes skipped: their version documents follow
    for (const d of docs) {
      const cur = have.get(d._id);
      if (cur) { (cur.hospitalId === hospitalId ? skipped.existing : skipped.otherHospital).push(d._id); if (cur.hospitalId !== hospitalId) foreignIds.add(d._id); continue; }
      if (d.type === "lms_test") {
        const other = hmsUsed.get(d.hmsTestId);
        if (other && other !== d.code) { skipped.incompatible.push(`${d._id} (its Hospital Setup test is already configured as ${other})`); skipCodes.add(d.code); continue; }
        const tplv = have.get(`lms:tplver:${d.templateCode}:1`) || docs.find((x) => x._id === `lms:tplver:${d.templateCode}:1`);
        const fields = new Set(fieldCodesOf(tplv && tplv.definition));
        const bad = Object.keys(d.fieldConfig || {}).filter((k) => !fields.has(k));
        if (bad.length) { skipped.incompatible.push(`${d._id} (the hospital's template ${d.templateCode} lacks field ${bad[0]})`); skipCodes.add(d.code); continue; }
        hmsUsed.set(d.hmsTestId, d.code);
      }
      if (d.type === "lms_test_version" && skipCodes.has(d.code)) continue;
      if (d.type === "lms_attribute" && (skipCodes.has(d.testCode) || !(have.get(`lms:test:${d.testCode}`) || docs.find((x) => x._id === `lms:test:${d.testCode}`)))) { skipped.incompatible.push(`${d._id} (its test is not available)`); continue; }
      write.push(d);
    }
    return { write, skipped };
  };

  const countsOf = (docs) => {
    const c = { categories: 0, sampleTypes: 0, rejectionReasons: 0, templates: 0, tests: 0, attributes: 0 };
    for (const d of docs) { if (d.type === "lms_category") c.categories += 1; else if (d.type === "lms_sample_type") c.sampleTypes += 1; else if (d.type === "lms_rejection_reason") c.rejectionReasons += 1; else if (d.type === "lms_template") c.templates += 1; else if (d.type === "lms_test") c.tests += 1; else if (d.type === "lms_attribute") c.attributes += 1; }
    return c;
  };

  const writeDocs = async (docs) => {
    if (!docs.length) return;
    // new_edits:false writes each document with exactly the given revision (derived from its content): identical on every computer.
    const batch = docs.map((d) => { const { _rev, ...body } = d; assertLmDoc(body); return { ...body, _rev: `1-${contentHash(body)}` }; });
    const res = await configDb.bulkDocs(batch, { new_edits: false });
    const failed = res.filter((r) => r && r.error);
    if (failed.length) throw new Error(`Writing the default laboratory configuration failed for ${failed.length} document(s): ${failed.slice(0, 3).map((f) => `${f.id}: ${f.error}`).join("; ")}`);
  };

  /** Merge the package catalogue into Hospital Setup through its single write path. `{ missing: true }` when Hospital Setup does not exist (yet). */
  const saveSettings = async (hospitalId, merge) => {
    try {
      return await settings.update(hospitalId, (list, LmError, doc) => {
        const out = merge(doc);
        if (!out.changed) return { ...out, saved: false, noWrite: true };
        list.splice(0, list.length, ...out.items);                                   // the catalogue list is edited in place
        doc.labTestsDemo = { note: (doc.labTestsDemo && doc.labTestsDemo.note) || DEMO_NOTE, prices: out.demo };
        return { ...out, saved: true };
      });
    } catch (e) { if (e && e.code === "LMS_NOT_FOUND") return { missing: true }; throw e; }
  };

  const markerDoc = (hospitalId, pkg, status, extra = {}) => ({
    _id: MARKER_ID, type: "lms_config", schemaVersion: 1, hospitalId,
    lmsCreatedAt: pkg.packagedAt, lmsUpdatedAt: pkg.packagedAt, lmsCreatedBy: { ...DEFAULT_ACTOR },
    kind: "default-package", status, packageVersion: pkg.packageVersion, packagedAt: pkg.packagedAt, ...extra,
  });
  const writeMarker = async (hospitalId, pkg, status, extra) => { await writeDocs([markerDoc(hospitalId, pkg, status, extra)]); };

  const record = async (hospitalId, action, detail) => {
    if (!audit) return;
    try { await audit.record({ hospitalId, user: { _id: DEFAULT_ACTOR.id, name: DEFAULT_ACTOR.name }, action, target: { type: "lms_config", id: MARKER_ID, ref: "default laboratory package" }, detail }); } catch (e) { /* the audit trail must never block the install */ }
  };

  /** What the Super Admin sees: the package, what the hospital has of it, and the marker. */
  const status = async ({ hospitalId }) => {
    const pkg = pkgOf();
    const existing = (await readConfigDocs(configDb)).filter((d) => d.hospitalId === hospitalId);
    const have = new Set(existing.map((d) => d._id));
    const marker = await getMarker(hospitalId);
    return {
      package: { version: pkg.packageVersion, packagedAt: pkg.packagedAt, ...countsOf(pkg.docs), catalogueItems: pkg.catalogue.length },
      marker: marker ? { status: marker.status, reason: marker.reason || null, packageVersion: marker.packageVersion, counts: marker.counts || null, lastManualApply: marker.lastManualApply || null } : null,
      hospital: { documents: existing.length, packageDocumentsMissing: pkg.docs.filter((d) => !have.has(d._id)).length },
    };
  };

  /**
   * AUTOMATIC, once per hospital. Returns { status: "applied" | "already-initialized" | "not-applied" | "waiting", reason?, counts? }.
   * "waiting" means it could not decide yet (for example Hospital Setup has not arrived); the caller retries later.
   */
  const ensure = async ({ hospitalId }) => {
    if (await getMarker(hospitalId)) return { status: "already-initialized" };
    const pkg = pkgOf();
    if (await ownConfigCount(hospitalId) > 0) {
      await writeMarker(hospitalId, pkg, "not-applied", { reason: "existing-configuration" });
      logInfo("[LM] default laboratory package: this hospital already has laboratory configuration; nothing added.");
      return { status: "not-applied", reason: "existing-configuration" };
    }
    if (!(await isFresh())) {
      await writeMarker(hospitalId, pkg, "not-applied", { reason: "hospital-already-operating" });
      logInfo("[LM] default laboratory package: this hospital is already operating; nothing added (use Apply to add the defaults deliberately).");
      return { status: "not-applied", reason: "hospital-already-operating" };
    }
    const existing = (await readConfigDocs(configDb));
    // 1. Hospital Setup catalogue (the tests link to its items). A new hospital whose Hospital Setup was never saved also takes the package prices.
    const s = await saveSettings(hospitalId, (doc) => mergeCatalogue(doc, pkg, { adoptPrices: !doc.updatedAt }));
    if (s.missing) return { status: "waiting", reason: "hospital-setup-missing" };
    // 2. laboratory configuration documents (only ids that do not exist yet)
    const { write, skipped } = plan(documentsFor(pkg, hospitalId, s.idByName), existing, hospitalId);
    await writeDocs(write);
    const counts = { ...countsOf(write), catalogueAdded: s.added, catalogueRepriced: s.repriced };
    // 3. the marker LAST: if anything above was interrupted, the next start simply finishes the job (existing ids are skipped).
    await writeMarker(hospitalId, pkg, "applied", { counts });
    await record(hospitalId, "config.defaults.apply", { mode: "automatic", packageVersion: pkg.packageVersion, counts, skipped: { existing: skipped.existing.length, otherHospital: skipped.otherHospital.length, incompatible: skipped.incompatible.length } });
    logInfo(`[LM] default laboratory package v${pkg.packageVersion} installed: ${counts.tests} tests, ${counts.categories} categories, ${counts.templates} templates, ${counts.sampleTypes} sample types, ${counts.rejectionReasons} rejection reasons; ${counts.catalogueAdded} catalogue items added, ${counts.catalogueRepriced} priced.`);
    return { status: "applied", counts, skipped };
  };

  /** MANUAL (Super Admin): add whatever the package has that this hospital does not. Never changes or removes anything that exists. */
  const apply = async ({ hospitalId, user, dryRun = false }) => {
    const pkg = pkgOf();
    const doc = await settings.read(hospitalId);
    if (!doc) throw new LmError("LMS_NOT_FOUND", "Hospital Setup was not found for this hospital.", 404);
    const preview = mergeCatalogue(JSON.parse(JSON.stringify(doc)), pkg, { adoptPrices: false });
    const existing = await readConfigDocs(configDb);
    const { write, skipped } = plan(documentsFor(pkg, hospitalId, preview.idByName), existing, hospitalId);
    const report = { dryRun: !!dryRun, wouldAdd: { ...countsOf(write), catalogueItems: preview.added }, skipped: { existing: skipped.existing.length, otherHospital: skipped.otherHospital, incompatible: skipped.incompatible }, packageVersion: pkg.packageVersion };
    if (dryRun) return report;
    const s = await saveSettings(hospitalId, (d) => mergeCatalogue(d, pkg, { adoptPrices: false }));
    if (s.missing) throw new LmError("LMS_NOT_FOUND", "Hospital Setup was not found for this hospital.", 404);
    await writeDocs(write);
    const marker = await getMarker(hospitalId);
    const lastManualApply = { at: now().toISOString(), by: user && (user.name || user.username) ? String(user.name || user.username) : "", added: countsOf(write) };
    if (marker) {
      const next = { ...marker, lastManualApply };
      await configDb.put(next);                                    // an ordinary edit of the marker (revision 2)
    } else await writeMarker(hospitalId, pkg, "applied", { counts: countsOf(write), mode: "manual" });
    await record(hospitalId, "config.defaults.apply", { mode: "manual", packageVersion: pkg.packageVersion, added: countsOf(write), catalogueAdded: s.added || 0 });
    return { ...report, dryRun: false, applied: true, catalogueAdded: s.added || 0 };
  };

  return { ensure, apply, status, MARKER_ID, _plan: plan, _pkg: pkgOf };
};

module.exports = { createDefaultsService, MARKER_ID };
