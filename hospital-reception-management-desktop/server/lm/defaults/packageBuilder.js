/**
 * @module LM/Defaults/PackageBuilder
 *
 * The DEFAULT LABORATORY PACKAGE: the laboratory master configuration we ship with HMS so a new hospital starts with it.
 * This file is pure (no database, no clock, no files). It does two things:
 *
 *   buildPackage(...)    turns the laboratory configuration documents of ONE existing hospital (plus its Hospital Setup lab
 *                        catalogue) into a clean, hospital-neutral package;
 *   validatePackage(pkg) checks a package before anything is written from it (the installer refuses a bad package).
 *
 * WHAT A PACKAGE CONTAINS (configuration only): categories and subcategories, sample types, rejection reasons, result templates
 * (fields, input types) and their version 1, tests (units, reference ranges, field settings, minimum price percentage) and their
 * version 1, test attributes (each with its own price), and the Hospital Setup lab catalogue entries (name + whole-test price) the
 * tests link to.
 *
 * WHAT IT NEVER CONTAINS: patients, orders, samples, results, reports, billing, user accounts, audit entries, the hospital's own
 * identity (the report header / footer text) or anything that belongs to the hospital it was exported from. Every document is
 * rewritten with a neutral author and a fixed timestamp, and carries no hospital id: the installer stamps the NEW hospital's id.
 */
const { FORBIDDEN_FIELDS, assertLmDoc } = require("../database/lmStore");
const { slugId: hmsSlugId } = require("../../utils/patientBilling");

const PACKAGE_FORMAT = "hms-laboratory-default-package";
const FORMAT_VERSION = 1;
const DEFAULT_ACTOR = { id: "default-package", name: "Default laboratory package" };
const SOURCE = "default";

/** Document types a package may carry (no audit, order, sample, result, report, sequence or settings documents). */
const HEAD_TYPES = ["lms_category", "lms_sample_type", "lms_rejection_reason", "lms_template", "lms_test", "lms_attribute"];
const VERSION_TYPES = ["lms_template_version", "lms_test_version"];
const ALLOWED_TYPES = new Set([...HEAD_TYPES, ...VERSION_TYPES]);
const ID_PREFIX = { lms_category: "lms:cat:", lms_sample_type: "lms:stype:", lms_rejection_reason: "lms:reason:", lms_template: "lms:tpl:", lms_template_version: "lms:tplver:", lms_test: "lms:test:", lms_test_version: "lms:testver:", lms_attribute: "lms:attr:" };

const norm = (s) => String(s || "").trim().toLowerCase();
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const tplVerId = (code, n) => `lms:tplver:${code}:${n}`;
const testVerId = (code, n) => `lms:testver:${code}:${n}`;
const fieldCodesOf = (definition) => ((definition && definition.sections) || []).flatMap((s) => (s.fields || []).map((f) => f.code));

/** A document made hospital-neutral: no revision, no hospital id, neutral author, fixed timestamps, marked as a default. */
const neutral = (doc, packagedAt) => {
  const d = JSON.parse(JSON.stringify(doc));
  for (const k of ["_rev", "_revisions", "_attachments", "_conflicts", "hospitalId", "lmsUpdatedBy", "source"]) delete d[k];
  d.lmsCreatedAt = packagedAt; d.lmsUpdatedAt = packagedAt; d.lmsCreatedBy = { ...DEFAULT_ACTOR };
  d.source = SOURCE;
  return d;
};

/**
 * @param {object} p
 * @param {object[]} p.docs          every laboratory configuration document of the source hospital (labconfig)
 * @param {object} p.settings        the source hospital's Hospital Setup document (read only here: labTests, labTestsDemo)
 * @param {string} p.hospitalId      the source hospital (documents of any other id are ignored)
 * @param {string} p.packagedAt      ISO time stamped on every document (so the package is reproducible)
 * @param {string} p.packageVersion
 * @param {string[]} [p.skipAttributes]   attribute document ids left out on purpose (e.g. scratch entries)
 * @param {string[]} [p.skipMinPercent]   test codes whose minimum price percentage is left out on purpose
 * @param {object} [p.fallbackPrices]     { <test code>: price } for tests whose Hospital Setup item is missing in the source
 * @param {(name:string)=>string} [p.slugId]  catalogue id of an item name (Hospital Setup's own rule)
 * @returns {{ package: object, report: object }}
 */
const buildPackage = ({ docs, settings, hospitalId, packagedAt, packageVersion, skipAttributes = [], skipMinPercent = [], fallbackPrices = {}, slugId = hmsSlugId }) => {
  const report = { counts: {}, excluded: [], notes: [] };
  const mine = docs.filter((d) => d && d.hospitalId === hospitalId && typeof d.type === "string");
  const byType = (t) => mine.filter((d) => d.type === t).sort((a, b) => (a._id < b._id ? -1 : 1));
  const out = [];

  for (const t of ["lms_category", "lms_sample_type", "lms_rejection_reason"]) for (const d of byType(t)) out.push(neutral(d, packagedAt));

  // Templates: the CURRENT content becomes version 1 (a new hospital starts at the first version of everything).
  const templates = byType("lms_template");
  const tplByCode = new Map(templates.map((t) => [t.code, t]));
  for (const t of templates) {
    const head = neutral(t, packagedAt); head.version = 1;
    out.push(head);
    out.push(neutral({ ...mine.find((d) => d._id === tplVerId(t.code, t.version)) || {}, _id: tplVerId(t.code, 1), type: "lms_template_version", schemaVersion: t.schemaVersion || 1, code: t.code, version: 1, name: t.name, definition: t.definition }, packagedAt));
  }

  // Tests: current content becomes version 1; a test must use its template's CURRENT version (otherwise the flattening would change it).
  const tests = byType("lms_test");
  for (const t of tests) {
    const tpl = tplByCode.get(t.templateCode);
    if (!tpl) throw new Error(`Test ${t.code} uses template ${t.templateCode}, which is not in the source.`);
    if (t.templateVersion !== tpl.version) throw new Error(`Test ${t.code} is pinned to template ${t.templateCode} version ${t.templateVersion} but the template is at version ${tpl.version}. Update the test to the current template version, then export again.`);
    const head = neutral(t, packagedAt); head.version = 1; head.templateVersion = 1;
    if (skipMinPercent.includes(t.code) && head.minPricePercent !== undefined) { delete head.minPricePercent; report.excluded.push({ id: t._id, what: "minimum price percentage", value: t.minPricePercent }); }
    out.push(head);
    const src = mine.find((d) => d._id === testVerId(t.code, t.version));
    if (!src) throw new Error(`Test ${t.code} has no version document ${t.version} in the source.`);
    // The flattened document is version 1, so it must not carry the source's edit history (an edited test has previousVersion / reason).
    const flat = neutral({ ...src, _id: testVerId(t.code, 1), version: 1, templateVersion: 1 }, packagedAt);
    delete flat.previousVersion; delete flat.reason;
    out.push(flat);
  }

  // Attributes (each with its own price). Deleted ones are history and are not shipped; scratch entries can be skipped by id.
  for (const a of byType("lms_attribute")) {
    if (a.deleted) { report.excluded.push({ id: a._id, what: "deleted attribute" }); continue; }
    if (skipAttributes.includes(a._id)) { report.excluded.push({ id: a._id, what: "attribute skipped on purpose", name: a.name, price: a.price }); continue; }
    out.push(neutral(a, packagedAt));
  }

  // Hospital Setup lab catalogue: the whole-test items the tests link to (name + price; demo = a price nobody confirmed yet).
  const catalogueItems = ((settings && settings.labTests) || []).map((x) => ({ ...x, name: String(x.name || "").trim(), id: x.id ? String(x.id) : slugId(String(x.name || "").trim()) }));
  const demoPrices = (settings && settings.labTestsDemo && settings.labTestsDemo.prices) || {};
  const seen = new Map();
  for (const t of tests) {
    const item = catalogueItems.find((i) => i.id === t.hmsTestId) || catalogueItems.find((i) => norm(i.name) === norm(t.hmsTestName));
    const name = (item && item.name) || t.hmsTestName;
    if (seen.has(norm(name))) { report.notes.push(`${t.code}: shares catalogue item "${name}" with ${seen.get(norm(name)).code}.`); continue; }
    let price; let demo;
    if (item) { price = Number(item.price); demo = demoPrices[item.id] !== undefined && Number(demoPrices[item.id]) === price; }
    else if (fallbackPrices[t.code] !== undefined) { price = Number(fallbackPrices[t.code]); demo = true; report.notes.push(`${t.code}: "${name}" is missing from the source's Hospital Setup; the starter demo price ${price} is used.`); }
    else throw new Error(`Test ${t.code}: its Hospital Setup item "${name}" is missing in the source and no fallback price was given.`);
    seen.set(norm(name), { code: t.code, name, price, demo });
  }
  const catalogue = [...seen.values()].map(({ name, price, demo }) => ({ name, price, demo })).sort((a, b) => (norm(a.name) < norm(b.name) ? -1 : 1));

  out.sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
  const count = (type) => out.filter((d) => d.type === type).length;
  report.counts = { categories: count("lms_category"), sampleTypes: count("lms_sample_type"), rejectionReasons: count("lms_rejection_reason"), templates: count("lms_template"), tests: count("lms_test"), attributes: count("lms_attribute"), catalogueItems: catalogue.length, documents: out.length };
  const pkg = {
    format: PACKAGE_FORMAT, formatVersion: FORMAT_VERSION, packageVersion, packagedAt,
    about: "Default laboratory configuration shipped with HMS. Configuration only: no patient, order, result, billing or user data. Every hospital gets its own independent copy and may change everything.",
    counts: report.counts, docs: out, catalogue,
  };
  const errors = validatePackage(pkg);
  if (errors.length) throw new Error(`The exported package is not valid:\n - ${errors.join("\n - ")}`);
  return { package: pkg, report };
};

/** All problems of a package ([] = fine). Checks structure, neutrality and every link between its documents. */
const validatePackage = (pkg) => {
  const errors = [];
  const err = (m) => { if (errors.length < 60) errors.push(m); };
  if (!isObj(pkg)) return ["The package is not an object."];
  if (pkg.format !== PACKAGE_FORMAT) err(`Unknown package format "${pkg.format}".`);
  if (pkg.formatVersion !== FORMAT_VERSION) err(`Unsupported package format version ${pkg.formatVersion} (this program reads ${FORMAT_VERSION}).`);
  if (typeof pkg.packageVersion !== "string" || !pkg.packageVersion) err("The package has no version.");
  if (!pkg.packagedAt || Number.isNaN(Date.parse(pkg.packagedAt))) err("The package has no valid packagedAt time.");
  if (!Array.isArray(pkg.docs) || !pkg.docs.length) { err("The package has no documents."); return errors; }
  if (!Array.isArray(pkg.catalogue)) err("The package has no catalogue list.");

  const byId = new Map();
  for (const d of pkg.docs) {
    if (!isObj(d) || typeof d._id !== "string") { err("A document has no _id."); continue; }
    if (byId.has(d._id)) { err(`Duplicate document ${d._id}.`); continue; }
    byId.set(d._id, d);
    if (!ALLOWED_TYPES.has(d.type)) { err(`${d._id}: type "${d.type}" is not allowed in a package.`); continue; }
    if (!d._id.startsWith(ID_PREFIX[d.type])) err(`${d._id}: the id does not match its type ${d.type}.`);
    for (const k of ["_rev", "hospitalId", "lmsUpdatedBy"]) if (k in d) err(`${d._id}: must not carry ${k}.`);
    for (const k of FORBIDDEN_FIELDS) if (k in d) err(`${d._id}: must not carry the HMS field ${k}.`);
    if (d.source !== SOURCE) err(`${d._id}: source must be "${SOURCE}".`);
    if (!d.lmsCreatedBy || d.lmsCreatedBy.id !== DEFAULT_ACTOR.id) err(`${d._id}: must be authored by the default package.`);
    if (d.lmsCreatedAt !== pkg.packagedAt || d.lmsUpdatedAt !== pkg.packagedAt) err(`${d._id}: timestamps must equal packagedAt.`);
    try { assertLmDoc({ ...d, hospitalId: "package-check" }); } catch (e) { err(`${d._id}: ${e.message}`); }
    if (HEAD_TYPES.includes(d.type) && d.type !== "lms_attribute" && d._id !== `${ID_PREFIX[d.type]}${d.code}`) err(`${d._id}: the id does not match its code ${d.code}.`);
  }
  const of = (type) => pkg.docs.filter((d) => d && d.type === type);
  const cats = new Set(of("lms_category").map((c) => c.code)); const stypes = new Set(of("lms_sample_type").map((c) => c.code));
  const tpls = new Map(of("lms_template").map((t) => [t.code, t])); const tests = new Map(of("lms_test").map((t) => [t.code, t]));
  for (const c of of("lms_category")) { if (c.parentCode && !cats.has(c.parentCode)) err(`Category ${c.code}: parent ${c.parentCode} is not in the package.`); if (c.parentCode === c.code) err(`Category ${c.code} is its own parent.`); }
  for (const t of tpls.values()) {
    if (t.version !== 1) err(`Template ${t.code}: must be version 1.`);
    const v = byId.get(tplVerId(t.code, 1));
    if (!v) err(`Template ${t.code}: version document 1 is missing.`); else if (JSON.stringify(v.definition) !== JSON.stringify(t.definition)) err(`Template ${t.code}: version 1 differs from the template.`);
    const codes = fieldCodesOf(t.definition); if (new Set(codes).size !== codes.length) err(`Template ${t.code}: field codes repeat.`);
  }
  const names = new Set();
  for (const t of tests.values()) {
    if (t.version !== 1 || t.templateVersion !== 1) err(`Test ${t.code}: must be version 1 on template version 1.`);
    if (!cats.has(t.categoryCode)) err(`Test ${t.code}: category ${t.categoryCode} is not in the package.`);
    for (const r of t.sampleRequirements || []) if (!stypes.has(r.sampleTypeCode)) err(`Test ${t.code}: sample type ${r.sampleTypeCode} is not in the package.`);
    const tpl = tpls.get(t.templateCode); if (!tpl) { err(`Test ${t.code}: template ${t.templateCode} is not in the package.`); continue; }
    const fields = new Set(fieldCodesOf(tpl.definition));
    for (const k of Object.keys(t.fieldConfig || {})) if (!fields.has(k)) err(`Test ${t.code}: field settings for ${k}, which template ${t.templateCode} does not have.`);
    const v = byId.get(testVerId(t.code, 1));
    if (!v) err(`Test ${t.code}: version document 1 is missing.`); else if (v.templateCode !== t.templateCode || JSON.stringify(v.fieldConfig) !== JSON.stringify(t.fieldConfig) || v.name !== t.name || v.categoryCode !== t.categoryCode) err(`Test ${t.code}: version 1 differs from the test.`);
    if (t.minPricePercent !== undefined && !(typeof t.minPricePercent === "number" && t.minPricePercent >= 0 && t.minPricePercent <= 100)) err(`Test ${t.code}: minimum price percentage ${t.minPricePercent} is not between 0 and 100.`);
    // Field prices (what makes a template field orderable): numbers >= 0 on fields the template really has. Never on the version document.
    if (t.fieldPrices !== undefined) {
      if (!isObj(t.fieldPrices)) err(`Test ${t.code}: field prices must be a map of field code to price.`);
      else for (const [k, p] of Object.entries(t.fieldPrices)) {
        if (!fields.has(k)) err(`Test ${t.code}: a field price for ${k}, which template ${t.templateCode} does not have.`);
        if (!(typeof p === "number" && Number.isFinite(p) && p >= 0)) err(`Test ${t.code}: invalid field price for ${k}.`);
      }
    }
    if (!t.hmsTestName) err(`Test ${t.code}: has no Hospital Setup test name.`);
    const n = norm(t.hmsTestName); if (names.has(n)) err(`Test ${t.code}: another test uses the same Hospital Setup item "${t.hmsTestName}".`); names.add(n);
    if (!(pkg.catalogue || []).some((i) => norm(i.name) === n)) err(`Test ${t.code}: the catalogue has no item "${t.hmsTestName}".`);
  }
  for (const a of of("lms_attribute")) {
    const t = tests.get(a.testCode); if (!t) { err(`Attribute ${a._id}: test ${a.testCode} is not in the package.`); continue; }
    if (a._id !== `lms:attr:${a.testCode}:${a.code}`) err(`Attribute ${a._id}: the id does not match its test and code.`);
    if (!(typeof a.price === "number" && Number.isFinite(a.price) && a.price >= 0)) err(`Attribute ${a._id}: invalid price.`);
    const fields = new Set(fieldCodesOf((tpls.get(t.templateCode) || {}).definition));
    for (const f of a.fieldCodes || []) if (!fields.has(f)) err(`Attribute ${a._id}: field ${f} is not in template ${t.templateCode}.`);
    if (a.active && !(a.fieldCodes || []).length) err(`Attribute ${a._id}: an active attribute needs at least one result field.`);
  }
  const seenItem = new Set();
  for (const i of pkg.catalogue || []) {
    if (!i || typeof i.name !== "string" || !i.name.trim()) { err("A catalogue item has no name."); continue; }
    if (!(typeof i.price === "number" && Number.isFinite(i.price) && i.price >= 0)) err(`Catalogue item "${i.name}": invalid price.`);
    if (typeof i.demo !== "boolean") err(`Catalogue item "${i.name}": demo must be true or false.`);
    if (seenItem.has(norm(i.name))) err(`Catalogue item "${i.name}" is listed twice.`); seenItem.add(norm(i.name));
  }
  const counts = pkg.counts || {};
  if (counts.documents !== pkg.docs.length) err(`counts.documents (${counts.documents}) does not match the ${pkg.docs.length} documents.`);
  if (counts.tests !== tests.size) err("counts.tests does not match.");
  return errors;
};

module.exports = { buildPackage, validatePackage, neutral, PACKAGE_FORMAT, FORMAT_VERSION, DEFAULT_ACTOR, SOURCE, HEAD_TYPES, ALLOWED_TYPES, ID_PREFIX };
