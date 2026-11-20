/**
 * @module LM/Config/Attributes
 *
 * Test attributes `lms:attr:<TESTCODE>:<ATTRCODE>` (type `lms_attribute`), stored in the shared `labconfig` database.
 * A test can have several attributes; each has its OWN price. A test that has at least one ACTIVE attribute is
 * attribute-priced: the receptionist selects individual attributes and is billed their sum. A test without active
 * attributes is priced as a whole from Hospital Setup, exactly as before (no migration, nothing rewritten).
 *
 * Attributes are NOT result-template fields. `fieldCodes` maps an attribute to the template fields (of the test's
 * template) that the technician enters when this attribute was ordered. A field may be mapped by several attributes.
 *
 * Delete = tombstone (`deleted: true`): the document stays so history, backups and replication stay consistent; the
 * code stays reserved. Orders keep their own reference (code and name), the price paid lives in the HMS transaction.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, bool, int, isObj, head, touch, bad } = require("./common");
const { fieldsOf } = require("./templates");
const { parsePercent, percentOf, testPrices } = require("../../utils/labCharge");

const TYPE = "lms_attribute";
const MAX_PRICE = 10000000;
const MAX_PER_TEST = 200;

const money = (value, field) => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw bad(field, "Enter the price as a number (PKR).");
  if (value < 0 || value > MAX_PRICE) throw bad(field, `The price must be between 0 and ${MAX_PRICE.toLocaleString("en-US")}.`);
  return Math.round(value * 100) / 100;
};

/** The id clients use for an attribute: "<TESTCODE>:<ATTRCODE>". */
const attributeIdOf = (doc) => `${doc.testCode}:${doc.code}`;

/** What reception sees and billing uses. */
const publicView = (d) => ({ id: attributeIdOf(d), testCode: d.testCode, code: d.code, name: d.name, price: d.price, active: !!d.active, sortOrder: d.sortOrder || 0, fieldCodes: d.fieldCodes || [] });

const createAttributeService = ({ store, audit, tests, templates, now = () => new Date() }) => {
  const idFor = (testCode, code) => `lms:attr:${testCode}:${code}`;

  /** All attribute documents of a hospital (deleted ones excluded unless asked). Sorted by test, sortOrder, name. */
  const listAll = async (hospitalId, { includeInactive = true, includeDeleted = false } = {}) => {
    const rows = await store.query("configByType", { startkey: [hospitalId, TYPE], endkey: [hospitalId, TYPE, {}], include_docs: true });
    let docs = rows.map((r) => r.doc).filter(Boolean);
    if (!includeDeleted) docs = docs.filter((d) => !d.deleted);
    if (!includeInactive) docs = docs.filter((d) => d.active);
    return docs.sort((a, b) => a.testCode.localeCompare(b.testCode) || (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name));
  };

  const list = async (hospitalId, testCode, opts = {}) => {
    const t = normalizeCode(testCode, "testCode");
    return (await listAll(hospitalId, opts)).filter((d) => d.testCode === t);
  };

  const get = async (hospitalId, testCode, code) => {
    const d = await store.get(idFor(normalizeCode(testCode, "testCode"), normalizeCode(code)));
    return d && d.type === TYPE && d.hospitalId === hospitalId ? d : null;
  };

  /** Template fields of a test's CURRENT template version: [{code,label,type}], or [] when no template is set. */
  const templateFieldsOf = async (hospitalId, test) => {
    if (!test || !test.templateCode || !test.templateVersion) return [];
    const tv = await templates.getVersion(hospitalId, test.templateCode, test.templateVersion);
    return tv ? fieldsOf(tv.definition) : [];
  };

  const cleanFieldCodes = async (hospitalId, test, raw, { wantActive }) => {
    if (raw === undefined || raw === null) raw = [];
    if (!Array.isArray(raw)) throw bad("fieldCodes", "Result fields must be a list.");
    const codes = [...new Set(raw.map((c) => String(c)))];
    const fields = await templateFieldsOf(hospitalId, test);
    const known = new Set(fields.map((f) => f.code));
    for (const c of codes) if (!known.has(c)) throw bad("fieldCodes", fields.length ? `The test's result template has no field ${c}.` : "Choose a result template for the test before mapping result fields.");
    if (wantActive && codes.length < 1) throw bad("fieldCodes", "Map at least one result field before activating this attribute, so the technician has something to enter.");
    return fields.map((f) => f.code).filter((c) => codes.includes(c));          // template order
  };

  const requireTest = async (hospitalId, testCode) => {
    const t = await tests.get(hospitalId, testCode);
    if (!t) throw new LmError("LMS_NOT_FOUND", "Test not found.", 404);
    return t;
  };

  const create = async ({ hospitalId, user, testCode: rawTest, body }) => {
    const testCode = normalizeCode(rawTest, "testCode");
    const test = await requireTest(hospitalId, testCode);
    const code = normalizeCode(body.code);
    const name = str(body.name, "name", { max: 120 });
    const price = money(body.price, "price");
    const active = bool(body.active, "active", true);
    const existing = await listAll(hospitalId, { includeDeleted: true });
    const mine = existing.filter((d) => d.testCode === testCode);
    if (mine.length >= MAX_PER_TEST) throw bad("code", `A test can have at most ${MAX_PER_TEST} attributes.`);
    if (mine.some((d) => d.code === code)) throw new LmError("LMS_CODE_EXISTS", `Attribute code ${code} already exists for test ${testCode}.`, 409, { field: "code" });
    if (mine.some((d) => !d.deleted && d.name.trim().toLowerCase() === name.toLowerCase())) throw new LmError("LMS_NAME_EXISTS", `This test already has an attribute named "${name}".`, 409, { field: "name" });
    const fieldCodes = await cleanFieldCodes(hospitalId, test, body.fieldCodes, { wantActive: active });
    const nowIso = now().toISOString();
    const doc = {
      ...head({ id: idFor(testCode, code), type: TYPE, hospitalId, nowIso, user }),
      testCode, code, name, price, active, deleted: false, fieldCodes,
      sortOrder: body.sortOrder !== undefined ? int(body.sortOrder, "sortOrder", { min: 0, max: 100000 }) : (mine.reduce((m, d) => Math.max(m, d.sortOrder || 0), 0) + 10),
    };
    let saved;
    try { saved = await store.create(doc); } catch (e) {
      if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_CODE_EXISTS", `Attribute code ${code} already exists for test ${testCode}.`, 409, { field: "code" });
      throw e;
    }
    await audit.record({ hospitalId, user, action: "attribute.create", target: { type: TYPE, id: `${testCode}:${code}`, ref: name }, detail: { to: price, active } });
    return saved;
  };

  const update = async ({ hospitalId, user, testCode: rawTest, code: rawCode, body }) => {
    const testCode = normalizeCode(rawTest, "testCode");
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, testCode, code);
    if (!current || current.deleted) throw new LmError("LMS_NOT_FOUND", "Attribute not found.", 404);
    if (body.expectedRev !== undefined && body.expectedRev !== current._rev) throw new LmError("LMS_CONFLICT", "This attribute was changed by someone else. Reload it and try again.", 409);
    const test = await requireTest(hospitalId, testCode);
    const name = body.name !== undefined ? str(body.name, "name", { max: 120 }) : current.name;
    const price = body.price !== undefined ? money(body.price, "price") : current.price;
    const active = body.active !== undefined ? bool(body.active, "active", current.active) : current.active;
    if (name.toLowerCase() !== current.name.toLowerCase()) {
      const others = await list(hospitalId, testCode);
      if (others.some((d) => d.code !== code && d.name.trim().toLowerCase() === name.toLowerCase())) throw new LmError("LMS_NAME_EXISTS", `This test already has an attribute named "${name}".`, 409, { field: "name" });
    }
    const fieldCodes = await cleanFieldCodes(hospitalId, test, body.fieldCodes !== undefined ? body.fieldCodes : current.fieldCodes, { wantActive: active });
    const sortOrder = body.sortOrder !== undefined ? int(body.sortOrder, "sortOrder", { min: 0, max: 100000 }) : current.sortOrder;
    const { doc } = await store.update(idFor(testCode, code), (d) => {
      if (body.expectedRev !== undefined && d._rev !== body.expectedRev) throw new LmError("LMS_CONFLICT", "This attribute was changed by someone else. Reload it and try again.", 409);
      Object.assign(d, { name, price, active, fieldCodes, sortOrder });
      return touch(d, { nowIso: now().toISOString(), user });
    });
    await audit.record({ hospitalId, user, action: "attribute.update", target: { type: TYPE, id: `${testCode}:${code}`, ref: name }, detail: { from: current.price, to: price, active } });
    return doc;
  };

  /** "Delete": the attribute disappears from every list and cannot be ordered again; history keeps working. */
  const remove = async ({ hospitalId, user, testCode: rawTest, code: rawCode }) => {
    const testCode = normalizeCode(rawTest, "testCode");
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, testCode, code);
    if (!current || current.deleted) throw new LmError("LMS_NOT_FOUND", "Attribute not found.", 404);
    const { doc } = await store.update(idFor(testCode, code), (d) => { d.deleted = true; d.active = false; return touch(d, { nowIso: now().toISOString(), user }); });
    await audit.record({ hospitalId, user, action: "attribute.delete", target: { type: TYPE, id: `${testCode}:${code}`, ref: current.name }, detail: {} });
    return doc;
  };

  /** Set the display order of a test's attributes: `codes` lists attribute codes in the wanted order. */
  const reorder = async ({ hospitalId, user, testCode: rawTest, codes }) => {
    const testCode = normalizeCode(rawTest, "testCode");
    if (!Array.isArray(codes)) throw bad("codes", "Send the attribute codes in the wanted order.");
    const mine = await list(hospitalId, testCode);
    const want = codes.map((c) => normalizeCode(c, "codes"));
    if (want.length !== mine.length || !mine.every((d) => want.includes(d.code)) || new Set(want).size !== want.length) throw bad("codes", "The list must contain every attribute of the test exactly once.");
    for (let i = 0; i < want.length; i += 1) {
      const target = mine.find((d) => d.code === want[i]);
      if ((target.sortOrder || 0) !== (i + 1) * 10) await store.update(idFor(testCode, want[i]), (d) => { d.sortOrder = (i + 1) * 10; return touch(d, { nowIso: now().toISOString(), user }); });
    }
    await audit.record({ hospitalId, user, action: "attribute.reorder", target: { type: "lms_test", id: testCode, ref: testCode }, detail: { count: want.length } });
    return list(hospitalId, testCode);
  };

  /**
   * Billing view: Map<hmsTestId, [attribute]> of every attribute-priced test (a test with at least one active, non-deleted
   * attribute) whose laboratory test is active. A test missing from the map is priced as a whole.
   */
  const pricingByHmsTest = async (hospitalId) => {
    const [attrs, defs] = await Promise.all([listAll(hospitalId, { includeInactive: false }), tests.list(hospitalId)]);
    const byCode = new Map(defs.filter((d) => d.active).map((d) => [d.code, d]));
    const out = new Map();
    for (const a of attrs) {
      const t = byCode.get(a.testCode);
      if (!t) continue;
      // `minPercent` is the Administrator's minimum-price percentage of THIS test (0 = none); billing reads it fresh on every order.
      if (!out.has(t.hmsTestId)) out.set(t.hmsTestId, { testCode: t.code, minPercent: percentOf(t.minPricePercent), attributes: [] });
      out.get(t.hmsTestId).attributes.push(publicView(a));
    }
    return out;
  };

  /** Administrator view of a test's pricing: its percentage, the full price (all active attributes) and the minimum price it gives. */
  const pricingSummary = async (hospitalId, testCode) => {
    const test = await requireTest(hospitalId, normalizeCode(testCode, "testCode"));
    const active = await list(hospitalId, test.code, { includeInactive: false });
    const p = testPrices(active.map(publicView), test.minPricePercent);
    return { testCode: test.code, minPricePercent: p.minPercent, fullPrice: p.fullPrice, minPrice: p.minPrice, activeAttributes: active.length, billedByAttribute: active.length > 0, rev: test._rev };
  };

  /**
   * Set the minimum-price percentage of ONE test (any valid value 0-100, validated here; nothing is hard-coded). It lives on the
   * test's own document but is NOT part of the versioned laboratory content, so changing it never starts a new test version.
   * Existing bills are untouched: each carries its own snapshot of the percentage it was billed with.
   */
  const setMinPercent = async ({ hospitalId, user, testCode: rawTest, percent, expectedRev }) => {
    const code = normalizeCode(rawTest, "testCode");
    const current = await requireTest(hospitalId, code);
    let value;
    try { value = parsePercent(percent); } catch (e) { throw bad("minPricePercent", e.message); }
    if (percent === undefined || percent === null || percent === "") throw bad("minPricePercent", "Enter the minimum price percentage (0 to 100).");
    if (expectedRev !== undefined && expectedRev !== current._rev) throw new LmError("LMS_CONFLICT", "This test was changed by someone else. Reload it and try again.", 409);
    const { doc } = await store.update(`lms:test:${code}`, (d) => {
      if (expectedRev !== undefined && d._rev !== expectedRev) throw new LmError("LMS_CONFLICT", "This test was changed by someone else. Reload it and try again.", 409);
      d.minPricePercent = value;
      return touch(d, { nowIso: now().toISOString(), user });
    });
    await audit.record({ hospitalId, user, action: "test.minprice", target: { type: "lms_test", id: code, ref: current.name }, detail: { from: percentOf(current.minPricePercent), to: value } });
    return pricingSummary(hospitalId, doc.code);
  };

  /**
   * The result fields to enter for the attributes ordered on one test line: the union of their `fieldCodes`, in template
   * order. `null` for a legacy line (no attributes ordered) = the whole template.
   */
  const fieldCodesFor = async (hospitalId, testCode, attributeCodes, templateFieldCodes) => {
    if (!Array.isArray(attributeCodes) || !attributeCodes.length) return null;
    const union = new Set();
    for (const c of attributeCodes) {
      const a = await get(hospitalId, testCode, c);
      if (a) for (const f of a.fieldCodes || []) union.add(f);
    }
    return templateFieldCodes.filter((c) => union.has(c));
  };

  return { list, listAll, get, create, update, remove, reorder, pricingByHmsTest, pricingSummary, setMinPercent, fieldCodesFor, publicView, templateFieldsOf };
};

module.exports = { createAttributeService, attributeIdOf, publicView, TYPE };
