/**
 * @module LM/Seed/SeedService
 *
 * Idempotent loader for the STARTER / DEMO laboratory catalogue. It goes through the SAME configuration services the
 * Super Admin screens use (validation, template/test versions, audit), so seeded records are ordinary records.
 *
 * Rules:
 *  - never overwrites: a category / sample type / reason / template / test whose code already exists is left exactly
 *    as it is (so manual edits, new template versions and deactivations survive a re-run);
 *  - a test whose Hospital Setup item is already configured under another code is skipped;
 *  - every record it creates carries `source: "starter"`;
 *  - prices are DEMO prices written to Hospital Setup (settings.labTests) ONLY for items that do not exist yet; the
 *    price it set is remembered in `settings.labTestsDemo.prices` so the screens can label it "DEMO PRICE" until the
 *    Super Admin changes it. Existing Hospital Setup prices are never touched. The laboratory database stores no price.
 */
const { withItemIds } = require("../../utils/patientBilling");
const starter = require("./starter");

const norm = (s) => String(s || "").trim().toLowerCase();
const SEED_USER = { _id: "starter-seed", name: "Starter catalogue seed" };
const newCounts = () => ({ created: 0, existing: 0, skipped: 0 });

/**
 * @param {object} p
 * @param {string} p.hospitalId
 * @param {object} p.config      { categories, sampleTypes, reasons, templates, tests }  (LM configuration services)
 * @param {{read:(hospitalId:string)=>Promise<object|null>, save:(doc:object)=>Promise<void>}} p.settings  Hospital Setup access
 * @param {object} [p.user]
 * @param {boolean} [p.dryRun]
 * @param {object} [p.data]      override (tests)
 */
const seedStarterCatalogue = async ({ hospitalId, config, settings, user = SEED_USER, dryRun = false, data = starter }) => {
  const report = { categories: newCounts(), sampleTypes: newCounts(), rejectionReasons: newCounts(), templates: newCounts(), tests: newCounts(), catalogueItemsAdded: 0, notes: [] };
  const ctx = { hospitalId, user };
  const mark = { source: "starter" };

  // ---- categories (parents before children)
  const cats = [...data.CATEGORIES].sort((a, b) => (a.parentCode ? 1 : 0) - (b.parentCode ? 1 : 0));
  for (const c of cats) {
    if (await config.categories.get(hospitalId, c.code)) { report.categories.existing += 1; continue; }
    if (!dryRun) await config.categories.create({ ...ctx, body: { ...c, ...mark } });
    report.categories.created += 1;
  }
  // ---- sample types and rejection reasons
  for (const s of data.SAMPLE_TYPES) {
    if (await config.sampleTypes.get(hospitalId, s.code)) { report.sampleTypes.existing += 1; continue; }
    if (!dryRun) await config.sampleTypes.create({ ...ctx, body: { ...s, ...mark } });
    report.sampleTypes.created += 1;
  }
  for (const r of data.REJECTION_REASONS) {
    if (await config.reasons.get(hospitalId, r.code)) { report.rejectionReasons.existing += 1; continue; }
    if (!dryRun) await config.reasons.create({ ...ctx, body: { ...r, ...mark } });
    report.rejectionReasons.created += 1;
  }
  // ---- templates
  for (const [code, t] of Object.entries(data.TEMPLATES)) {
    if (await config.templates.get(hospitalId, code)) { report.templates.existing += 1; continue; }
    if (!dryRun) await config.templates.create({ ...ctx, body: { code, name: t.name, description: t.description, definition: { sections: t.sections }, ...mark } });
    report.templates.created += 1;
  }

  // ---- Hospital Setup catalogue items (name match; DEMO price only for NEW items)
  const sampleDefaults = new Map(data.SAMPLE_TYPES.map((s) => [s.code, s]));
  const existingTests = await config.tests.list(hospitalId);
  const byCode = new Map(existingTests.map((t) => [t.code, t]));
  const mappedHms = new Set(existingTests.map((t) => t.hmsTestId));
  const todo = data.TESTS.filter((t) => !byCode.has(t.code));
  report.tests.existing = data.TESTS.length - todo.length;

  const doc = await settings.read(hospitalId);
  if (!doc) throw new Error("Hospital Setup (settings) was not found for this hospital: open Hospital Setup once, or run scripts/seed-local.js first.");
  const catalogue = withItemIds(doc.labTests);
  const demo = { ...((doc.labTestsDemo && doc.labTestsDemo.prices) || {}) };
  const idByName = new Map(catalogue.map((i) => [norm(i.name), i.id]));
  let changed = false;
  for (const t of todo) {
    if (idByName.has(norm(t.name))) continue;
    const [item] = withItemIds([{ name: t.name, price: t.demoPrice }]);
    catalogue.push({ id: item.id, name: item.name, price: t.demoPrice });
    demo[item.id] = t.demoPrice;
    idByName.set(norm(t.name), item.id);
    report.catalogueItemsAdded += 1;
    changed = true;
  }
  if (changed && !dryRun) {
    doc.labTests = catalogue;
    doc.labTestsDemo = { note: "DEMO PRICES set by the starter catalogue seed. They are not official hospital prices; change them in Hospital Setup.", prices: demo };
    doc.updatedAt = new Date().toISOString();
    await settings.save(doc);
  }

  // ---- tests
  for (const t of todo) {
    const hmsTestId = idByName.get(norm(t.name));
    if (mappedHms.has(hmsTestId)) { report.tests.skipped += 1; report.notes.push(`${t.code}: Hospital Setup test "${t.name}" is already configured under another code; skipped.`); continue; }
    const st = sampleDefaults.get(t.sample);
    const instr = [t.collectionInstructions || (st && st.collectionInstructions) || "", t.fasting ? data.FASTING.trim() : ""].filter(Boolean).join(" ");
    if (!dryRun) {
      await config.tests.create({ ...ctx, body: {
        code: t.code, hmsTestId, name: t.name, description: t.description, categoryCode: t.category,
        sampleRequirements: [{ sampleTypeCode: t.sample }], templateCode: t.template,
        container: t.container, collectionInstructions: instr, processingMethod: t.processingMethod, turnaroundHours: t.turnaroundHours,
        fieldConfig: t.fieldConfig, active: true, ...mark,
      } });
      mappedHms.add(hmsTestId);
    }
    report.tests.created += 1;
  }
  return report;
};

module.exports = { seedStarterCatalogue, SEED_USER };
