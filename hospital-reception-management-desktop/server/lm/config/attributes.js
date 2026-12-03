/**
 * @module LM/Config/Attributes
 *
 * A template FIELD of a test is an orderable "attribute" when it has a price. There is no separate attribute record any more:
 * the price lives on the test (`fieldPrices` = { <field code>: PKR }, see config/tests.js) and this service only DERIVES the list
 * billing, the registration picker and result entry work from:
 *
 *     [{ id: "<TESTCODE>:<FIELDCODE>", testCode, code: <FIELDCODE>, name, price, active: true, sortOrder, fieldCodes: [<FIELDCODE>] }]
 *
 * in template field order. A test with at least one priced field is billed by field: reception ticks the fields the doctor advised
 * (all of them by default) and is billed their sum, never less than the Administrator's minimum percentage of the full price. A test
 * without a priced field is priced as a whole from Hospital Setup, exactly as before. A field without a price is not offered and the
 * technician is not asked for it.
 *
 * LEGACY: before this change attributes were separate documents `lms:attr:<TESTCODE>:<ATTRCODE>` (type `lms_attribute`). They are no
 * longer created, edited or billed, and nothing deletes them (backup and replication still carry them). They are only READ by
 * `fieldCodesFor`, so an order line placed before the change still opens its result form.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, bad, isObj, touch, isCommentField, withoutCommentPrices } = require("./common");
const { fieldsOf } = require("./templates");
const { parsePercent, percentOf, testPrices } = require("../../utils/labCharge");

const TYPE = "lms_attribute";          // legacy documents only

/** The id clients use for an orderable field: "<TESTCODE>:<FIELDCODE>". */
const attributeIdOf = (testCode, fieldCode) => `${testCode}:${fieldCode}`;

const createAttributeService = ({ store, audit, tests, templates, now = () => new Date() }) => {
  /** Template fields of a test's PINNED template version: [{code,label,type}], or [] when no template is set. */
  const templateFieldsOf = async (hospitalId, test) => {
    if (!test || !test.templateCode || !test.templateVersion) return [];
    const tv = await templates.getVersion(hospitalId, test.templateCode, test.templateVersion);
    return tv ? fieldsOf(tv.definition) : [];
  };

  /** The orderable fields of ONE test (its priced fields, in template order). [] = the test is priced as a whole. */
  const deriveFor = async (hospitalId, test) => {
    const prices = test && isObj(test.fieldPrices) ? withoutCommentPrices(test.fieldPrices) : null;   // Comments is never orderable
    if (!prices || !Object.keys(prices).length) return [];
    const fields = await templateFieldsOf(hospitalId, test);
    const cfg = test.fieldConfig || {};
    const out = [];
    for (const f of fields) {
      if (isCommentField(f.code, f.label)) continue;
      if (!Object.prototype.hasOwnProperty.call(prices, f.code)) continue;
      out.push({
        id: attributeIdOf(test.code, f.code), testCode: test.code, code: f.code,
        name: (cfg[f.code] && cfg[f.code].label) || f.label || f.code,
        price: prices[f.code], active: true, sortOrder: (out.length + 1) * 10, fieldCodes: [f.code],
      });
    }
    return out;
  };

  const requireTest = async (hospitalId, testCode) => {
    const t = await tests.get(hospitalId, testCode);
    if (!t) throw new LmError("LMS_NOT_FOUND", "Test not found.", 404);
    return t;
  };

  /**
   * Billing view: Map<hmsTestId, { testCode, minPercent, attributes[] }> of every field-priced test (at least one priced field) whose
   * laboratory test is active. A test missing from the map is priced as a whole. `minPercent` is read fresh on every order.
   */
  const pricingByHmsTest = async (hospitalId) => {
    const defs = (await tests.list(hospitalId)).filter((d) => d.active && isObj(d.fieldPrices) && Object.keys(withoutCommentPrices(d.fieldPrices)).length);
    const out = new Map();
    for (const t of defs) {
      const attributes = await deriveFor(hospitalId, t);
      if (attributes.length) out.set(t.hmsTestId, { testCode: t.code, minPercent: percentOf(t.minPricePercent), attributes });
    }
    return out;
  };

  /** Administrator view of a test's pricing: its percentage, the full price (every priced field) and the minimum price it gives. */
  const pricingSummary = async (hospitalId, testCode) => {
    const test = await requireTest(hospitalId, normalizeCode(testCode, "testCode"));
    const attrs = await deriveFor(hospitalId, test);
    const p = testPrices(attrs, test.minPricePercent);
    return { testCode: test.code, minPricePercent: p.minPercent, fullPrice: p.fullPrice, minPrice: p.minPrice, activeAttributes: attrs.length, billedByAttribute: attrs.length > 0, rev: test._rev };
  };

  /**
   * Set the minimum-price percentage of ONE test on its own (the Tests screen normally sends it with the rest of the test, see
   * tests.update). It is NOT part of the versioned laboratory content, so changing it never starts a new test version. Existing
   * bills are untouched: each carries its own snapshot of the percentage it was billed with.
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

  /** A LEGACY attribute document (read only), or null. */
  const legacyGet = async (hospitalId, testCode, code) => {
    try {
      const d = await store.get(`lms:attr:${normalizeCode(testCode, "testCode")}:${normalizeCode(code)}`);
      return d && d.type === TYPE && d.hospitalId === hospitalId ? d : null;
    } catch (e) { return null; }
  };

  /**
   * The result fields to enter for the attributes ordered on one test line, in template order. `null` for a legacy line with no
   * attributes ordered = the whole template. An ordered code that is a template field IS that field; any other code is looked up
   * as a LEGACY attribute document (an order placed before attributes became fields).
   */
  const fieldCodesFor = async (hospitalId, testCode, attributeCodes, templateFieldCodes) => {
    if (!Array.isArray(attributeCodes) || !attributeCodes.length) return null;
    const union = new Set();
    for (const c of attributeCodes) {
      if (templateFieldCodes.includes(c)) { union.add(c); continue; }
      const old = await legacyGet(hospitalId, testCode, c);
      if (old) for (const f of old.fieldCodes || []) union.add(f);
    }
    // The Comments field is not an attribute but is always on the result form (optional for the technician).
    return templateFieldCodes.filter((c) => union.has(c) || isCommentField(c));
  };

  return { pricingByHmsTest, pricingSummary, setMinPercent, fieldCodesFor, deriveFor, templateFieldsOf };
};

module.exports = { createAttributeService, attributeIdOf, TYPE };
