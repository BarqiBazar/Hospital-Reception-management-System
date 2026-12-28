"use strict";
/**
 * "Price all tests by field": equal field prices that add up exactly to each test's current Hospital Setup price, only for tests that have
 * none yet; and a field-priced test's total (the sum of its field prices) can no longer be edited as a whole price. Fixtures only.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, H, ctx } = require("./phase4Env");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { sumPrices } = require("../../lm/config/fieldPriceSplit");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

test("dry run reports and writes nothing; the real run splits each price over ALL template fields, exactly, with no new version", async () => {
  const s = await setup();
  try {
    const before = await s.tests.get(H, "TA");
    const dry = await s.tests.priceAllByField({ ...ctx, dryRun: true });
    assert.equal(dry.dryRun, true); assert.deepEqual(dry.priced.map((p) => [p.code, p.fields, p.total]).sort(), [["TA", 7, 1], ["TB", 7, 2]]);
    assert.equal((await s.tests.get(H, "TA")).fieldPrices, undefined, "a dry run changes nothing");
    const r = await s.tests.priceAllByField(ctx);
    assert.equal(r.priced.length, 2); assert.deepEqual(r.skipped, []);
    const ta = await s.tests.get(H, "TA"); const tb = await s.tests.get(H, "TB");
    assert.deepEqual(Object.keys(ta.fieldPrices), ["N", "D", "P", "T", "DD", "MS", "PN"], "every field of the template, in template order");
    assert.equal(sumPrices(ta.fieldPrices), 1); assert.equal(sumPrices(tb.fieldPrices), 2);
    assert.equal(ta.version, before.version, "pricing is not clinical content: no new test version");
    // the billing list now comes from the fields; with every field ticked the bill equals the old whole price
    const pricing = await s.attributes.pricingByHmsTest(H);
    assert.equal(pricing.get("alpha").attributes.length, 7);
    assert.equal(pricing.get("alpha").attributes.reduce((x, a) => x + Math.round(a.price * 100), 0), 100);
  } finally { await s.cleanup(); }
});

test("a test that already has field prices is never touched; a second run changes nothing", async () => {
  const s = await setup();
  try {
    await s.tests.update({ ...ctx, code: "TA", body: { fieldPrices: { N: 77 }, minPricePercent: 40 } });
    const r = await s.tests.priceAllByField(ctx);
    assert.deepEqual(r.priced.map((p) => p.code), ["TB"]);
    assert.deepEqual(r.skipped, [{ code: "TA", reason: "already priced by field" }]);
    const ta = await s.tests.get(H, "TA");
    assert.deepEqual(ta.fieldPrices, { N: 77 }); assert.equal(ta.minPricePercent, 40, "the minimum percentage is untouched");
    const again = await s.tests.priceAllByField(ctx);
    assert.deepEqual(again.priced, []); assert.equal(again.skipped.length, 2);
  } finally { await s.cleanup(); }
});

test("a test without a result template is skipped with its reason", async () => {
  const s = await setup();
  try {
    await s.tests.create({ ...ctx, body: { code: "TC", name: "Lab TC", hmsTestId: "gamma", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], active: false } });
    const r = await s.tests.priceAllByField(ctx);
    assert.deepEqual(r.skipped, [{ code: "TC", reason: "no result template" }]);
    assert.deepEqual(r.priced.map((p) => p.code).sort(), ["TA", "TB"]);
  } finally { await s.cleanup(); }
});

test("the total of a field-priced test is the sum of its fields and cannot be edited as a whole price; an unpriced test still can", async () => {
  const s = await setup();
  try {
    const written = [];
    const svc = createCatalogueService({
      fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }], tests: s.tests, audit: s.audit,
      updatePrice: async (h, id, p) => { written.push([id, p]); return { name: id, before: 1, after: p }; },
    });
    await s.tests.update({ ...ctx, code: "TA", body: { fieldPrices: { N: 100.25, D: 50 } } });
    await fails(() => svc.setPrice({ ...ctx, id: "alpha", price: 999 }), "LMS_FIELD_PRICED");
    assert.deepEqual(written, [], "nothing was written to Hospital Setup");
    assert.equal((await svc.setPrice({ ...ctx, id: "beta", price: 5 })).price, 5, "an unpriced test keeps its editable price");
    const ov = await svc.overview(H);
    const a = ov.catalogue.find((c) => c.id === "alpha"); const b = ov.catalogue.find((c) => c.id === "beta");
    assert.deepEqual([a.fieldPriced, a.fieldSum], [true, 150.25]);
    assert.equal(b.fieldPriced, undefined); assert.equal(JSON.stringify(ov).includes("fieldPrices"), false, "the map itself is not exposed");
    // clearing every field price makes the whole price editable again
    await s.tests.update({ ...ctx, code: "TA", body: { fieldPrices: {} } });
    assert.equal((await svc.setPrice({ ...ctx, id: "alpha", price: 9 })).price, 9);
  } finally { await s.cleanup(); }
});
