"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, H, ctx } = require("./phase4Env");
const { computeBill } = require("../../utils/feeEngine");
const { chargeFor, testPrices, parsePercent, percentOf } = require("../../utils/labCharge");
const { createRegistrationCatalogue } = require("../../lm/catalogue/registrationCatalogue");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);
/** Set the field prices of a test (one update of the test, as the Tests screen does it). */
const price = (s, code, fieldPrices) => s.tests.update({ ...ctx, code, body: { fieldPrices } });

/** A CBC-like test: ten priced fields whose prices add up to exactly 1,000. A field IS an attribute (code = field code). */
const TEN = [["A1", 150], ["A2", 150], ["A3", 100], ["A4", 100], ["A5", 100], ["A6", 100], ["A7", 100], ["A8", 100], ["A9", 50], ["A10", 50]];
const TEN_TEMPLATE = { sections: [{ code: "S", title: "Ten", fields: TEN.map(([code]) => ({ code, label: `Attr ${code}`, type: "text", required: false })) }] };
const ten = async (s, testCode = "TA", prices = TEN) => {
  if (!(await s.templates.get(H, "TEN"))) await s.templates.create({ ...ctx, body: { code: "TEN", name: "Ten fields", definition: TEN_TEMPLATE } });
  await s.tests.update({ ...ctx, code: testCode, body: { templateCode: "TEN", fieldConfig: {}, fieldPrices: Object.fromEntries(prices) } });
};
const attrs = (prices) => prices.map((p, i) => ({ id: `T:${i}`, price: p }));

test("the worked example: full price 1,000 at 40% gives minimum 400; selections of 250/400/600/1,000 charge 400/400/600/1,000", () => {
  const all = attrs([250, 150, 100, 100, 100, 100, 50, 50, 50, 50]);               // = 1,000
  const pick = (ids) => chargeFor({ attributes: all, selectedIds: ids, minPercent: 40 });
  const p = testPrices(all, 40);
  assert.deepEqual([p.fullPrice, p.minPercent, p.minPrice], [1000, 40, 400]);
  assert.deepEqual([pick(["T:2", "T:3"]).selectedTotal, pick(["T:2", "T:3"]).finalPrice], [200, 400]);
  const c250 = pick(["T:0"]); assert.deepEqual([c250.selectedTotal, c250.finalPrice, c250.minimumApplied], [250, 400, true]);
  const c400 = pick(["T:0", "T:1"]); assert.deepEqual([c400.selectedTotal, c400.finalPrice, c400.minimumApplied], [400, 400, false]);
  const c600 = pick(["T:0", "T:1", "T:2", "T:3"]); assert.deepEqual([c600.selectedTotal, c600.finalPrice, c600.minimumApplied], [600, 600, false]);
  const full = pick(all.map((a) => a.id)); assert.deepEqual([full.selectedTotal, full.finalPrice, full.minimumApplied], [1000, 1000, false]);
});

test("the percentage is whatever the Administrator set (not hard-coded 40): 0, 25, 50, 12.5, 100", () => {
  const all = attrs([200, 200, 200, 200, 200]);                                     // full = 1,000
  const one = ["T:0"];
  for (const [pct, min] of [[0, 0], [25, 250], [40, 400], [50, 500], [12.5, 125], [100, 1000]]) {
    const c = chargeFor({ attributes: all, selectedIds: one, minPercent: pct });
    assert.equal(c.minPrice, min, `minimum at ${pct}%`);
    assert.equal(c.finalPrice, Math.max(200, min), `final at ${pct}%`);
  }
  assert.equal(chargeFor({ attributes: all, selectedIds: one, minPercent: undefined }).finalPrice, 200);     // never set = no minimum
});

test("money is exact in paisa: 33.33% of 99.99, and a floating-point trap (1000 x 40%)", () => {
  const t = testPrices(attrs([33.33, 33.33, 33.33]), 33.33);
  assert.equal(t.fullPrice, 99.99); assert.equal(t.minPrice, 33.33);
  assert.equal(testPrices(attrs([1000]), 40).minPrice, 400);
  assert.equal(testPrices(attrs([0.1, 0.2]), 50).fullPrice, 0.3);
});

test("percentage validation: 0-100, numbers only, at most two decimals", () => {
  assert.equal(parsePercent("40"), 40); assert.equal(parsePercent(12.5), 12.5); assert.equal(parsePercent(""), 0); assert.equal(parsePercent(undefined), 0);
  for (const bad of [-1, 100.01, 101, "abc", NaN, Infinity, 12.345, {}, []]) assert.throws(() => parsePercent(bad), RangeError, `rejects ${JSON.stringify(bad)}`);
  assert.equal(percentOf("garbage"), 0);                                             // a damaged stored value reads as "not set", never as a surprise charge
});

test("nothing chosen is never charged; unknown attributes are reported; duplicates count once", () => {
  const all = attrs([100, 100]);
  const none = chargeFor({ attributes: all, selectedIds: [], minPercent: 50 });
  assert.deepEqual([none.finalPrice, none.minimumApplied], [0, false]);
  const bad = chargeFor({ attributes: all, selectedIds: ["T:0", "NOPE"], minPercent: 0 });
  assert.deepEqual(bad.missing, ["NOPE"]);
  assert.equal(chargeFor({ attributes: all, selectedIds: ["T:0", "T:0"], minPercent: 0 }).finalPrice, 100);
});

test("admin can set and update the percentage; summary shows full price, percentage and minimum price", async () => {
  const s = await setup();
  try {
    await ten(s); const v0 = (await s.tests.get(H, "TA")).version;
    const before = await s.attributes.pricingSummary(H, "TA");
    assert.deepEqual([before.minPricePercent, before.fullPrice, before.minPrice, before.activeAttributes], [0, 1000, 0, 10]);
    const at40 = await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
    assert.deepEqual([at40.minPricePercent, at40.fullPrice, at40.minPrice], [40, 1000, 400]);
    const at50 = await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: "50" });
    assert.deepEqual([at50.minPricePercent, at50.minPrice], [50, 500]);
    // a field whose price is cleared leaves the full price (and so the minimum)
    await price(s, "TA", Object.fromEntries(TEN.filter(([c]) => c !== "A1")));
    const after = await s.attributes.pricingSummary(H, "TA");
    assert.deepEqual([after.fullPrice, after.minPrice, after.activeAttributes], [850, 425, 9]);
    // changing the percentage or a price is not a laboratory content change: no new test version
    assert.equal((await s.tests.get(H, "TA")).version, v0);
  } finally { await s.cleanup(); }
});

test("the percentage is validated on the backend and needs the revision you saw", async () => {
  const s = await setup();
  try {
    await ten(s);
    for (const bad of [-5, 101, "x", 40.555]) await fails(() => s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: bad }), "LMS_VALIDATION");
    await fails(() => s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: undefined }), "LMS_VALIDATION");
    await fails(() => s.attributes.setMinPercent({ ...ctx, testCode: "NOPE", percent: 40 }), "LMS_NOT_FOUND");
    const sum = await s.attributes.pricingSummary(H, "TA");
    await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40, expectedRev: sum.rev });
    await fails(() => s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 60, expectedRev: sum.rev }), "LMS_CONFLICT");   // stale revision
    assert.equal((await s.attributes.pricingSummary(H, "TA")).minPricePercent, 40);
    assert.equal((await s.tests.get(H, "TA")).minPricePercent, 40);
  } finally { await s.cleanup(); }
});

const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 5 }, { id: "beta", name: "Test Beta", price: 7 }, { id: "gamma", name: "Test Gamma", price: 9 }], patientTypes: [{ name: "Civil" }] };
const bill = (pricing, testNames, sel) => computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames, attributePricing: pricing, attributeSelections: sel });

test("billing applies the minimum automatically and stores the full snapshot on the billed test line", async () => {
  const s = await setup();
  try {
    await ten(s); await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
    const pricing = await s.attributes.pricingByHmsTest(H);
    const ids = (...n) => n.map((i) => `TA:A${i}`);
    // A1 + A9 = 150 + 50 = 200 -> below the 400 minimum
    const low = bill(pricing, ["Test Alpha"], { "test alpha": ids(1, 9) });
    assert.equal(low.errors.length, 0);
    const line = low.fee.tests[0];
    assert.equal(line.price, 400); assert.equal(low.fee.total, 400);
    assert.deepEqual(line.attributes.map((a) => [a.code, a.price]), [["A1", 150], ["A9", 50]]);
    assert.deepEqual(line.pricing, { model: "attributes", selectedTotal: 200, fullPrice: 1000, minPercent: 40, minPrice: 400, minimumApplied: true, finalPrice: 400 });
    // exactly the minimum, above it, and everything
    assert.equal(bill(pricing, ["Test Alpha"], { "test alpha": ids(1, 2, 3) }).fee.tests[0].price, 400);          // 150+150+100 = 400
    const high = bill(pricing, ["Test Alpha"], { "test alpha": ids(1, 2, 3, 4, 5) });                                // 150+150+100+100+100 = 600
    assert.equal(high.fee.tests[0].price, 600); assert.equal(high.fee.tests[0].pricing.minimumApplied, false);
    assert.equal(bill(pricing, ["Test Alpha"], { "test alpha": ids(1, 2, 3, 4, 5, 6, 7, 8, 9, 10) }).fee.tests[0].price, 1000);
    // four of ten attributes advised, total below the minimum -> the minimum is charged, never a separate whole-test price on top
    assert.equal(bill(pricing, ["Test Alpha"], { "test alpha": ids(3, 4, 9, 10) }).fee.total, 400);               // 100+100+50+50 = 300 -> 400
  } finally { await s.cleanup(); }
});

test("the minimum is worked out PER TEST, never against the combined price of the order", async () => {
  const s = await setup();
  try {
    await ten(s, "TA"); await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });         // Alpha: full 1,000, minimum 400
    await ten(s, "TB", [["A1", 100], ["A2", 100], ["A3", 100], ["A4", 100]]);                                 // Beta: full 400
    await s.attributes.setMinPercent({ ...ctx, testCode: "TB", percent: 50 });                               // Beta minimum 200
    const pricing = await s.attributes.pricingByHmsTest(H);
    const out = bill(pricing, ["Test Alpha", "Test Beta", "Test Gamma"], { "test alpha": ["TA:A1"], "test beta": ["TB:A1", "TB:A2", "TB:A3"] });
    assert.equal(out.errors.length, 0);
    const [a, b, g] = out.fee.tests;
    assert.deepEqual([a.price, a.pricing.minimumApplied], [400, true]);       // 150 -> Alpha's own 400
    assert.deepEqual([b.price, b.pricing.minimumApplied], [300, false]);      // 300 >= Beta's own 200
    assert.equal(g.price, 9); assert.equal(g.pricing, undefined);             // Gamma: whole-test price from Hospital Setup, untouched
    assert.equal(out.fee.total, 400 + 300 + 9);
    // had the order been judged as one (a 40% minimum of 1,400 = 560), Alpha+Beta would have been billed 560: it is not.
    assert.notEqual(out.fee.total, 560 + 9);
  } finally { await s.cleanup(); }
});

test("changing prices or the percentage later never touches a bill already made; the next bill uses the new values", async () => {
  const s = await setup();
  try {
    await ten(s); await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
    const first = bill(await s.attributes.pricingByHmsTest(H), ["Test Alpha"], { "test alpha": ["TA:A1"] });
    const stored = JSON.parse(JSON.stringify(first.fee));                         // what the transaction keeps
    await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 60 });
    await price(s, "TA", Object.fromEntries(TEN.map(([c, p]) => [c, c === "A1" ? 999 : p])));
    assert.deepEqual(stored, first.fee);                                          // a stored snapshot is plain data: nothing recomputes it
    assert.equal(stored.tests[0].price, 400); assert.equal(stored.tests[0].pricing.minPercent, 40); assert.equal(stored.tests[0].attributes[0].price, 150);
    const second = bill(await s.attributes.pricingByHmsTest(H), ["Test Alpha"], { "test alpha": ["TA:A1"] });
    assert.equal(second.fee.tests[0].pricing.minPercent, 60);
    assert.equal(second.fee.tests[0].pricing.fullPrice, 1849);                    // 1000 - 150 + 999
    assert.equal(second.fee.tests[0].pricing.minPrice, 1109.4);                   // 60% of 1,849
    assert.equal(second.fee.tests[0].price, 1109.4);                              // A1 alone is now 999, below the new minimum: the minimum is charged
    assert.equal(second.fee.tests[0].pricing.minimumApplied, true);
  } finally { await s.cleanup(); }
});

test("a test without a percentage keeps the plain sum of its attributes (nothing changes for existing tests)", async () => {
  const s = await setup();
  try {
    await ten(s);
    const out = bill(await s.attributes.pricingByHmsTest(H), ["Test Alpha"], { "test alpha": ["TA:A9"] });
    assert.equal(out.fee.tests[0].price, 50); assert.equal(out.fee.tests[0].pricing.minPercent, 0); assert.equal(out.fee.tests[0].pricing.minimumApplied, false);
  } finally { await s.cleanup(); }
});

test("a concession applies to the final (minimum-adjusted) price", async () => {
  const s = await setup();
  try {
    await ten(s); await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
    const half = { ...settings, patientTypes: [{ name: "Civil", billing: { laboratory: { mode: "percent", value: 50 } } }] };
    const out = computeBill(half, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: await s.attributes.pricingByHmsTest(H), attributeSelections: { "test alpha": ["TA:A9"] } });
    assert.equal(out.fee.tests[0].price, 400);                                     // list price = the minimum, not 50
    assert.ok(out.fee.total <= 400);
  } finally { await s.cleanup(); }
});

test("registration catalogue exposes full price, percentage and minimum price for the desk", async () => {
  const s = await setup();
  try {
    await ten(s); await s.attributes.setMinPercent({ ...ctx, testCode: "TA", percent: 40 });
    const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 5 }, { id: "beta", name: "Test Beta", price: 7 }], tests: s.tests, categories: s.categories, attributes: s.attributes });
    const { tests } = await registrationCatalogue(H);
    const a = tests.find((t) => t.name === "Test Alpha"); const b = tests.find((t) => t.name === "Test Beta");
    assert.deepEqual([a.pricing, a.fullPrice, a.minPercent, a.minPrice, a.price], ["attributes", 1000, 40, 400, 1000]);
    assert.equal(a.attributes.length, 10);
    assert.equal(b.pricing, "test"); assert.equal(b.minPrice, undefined);
  } finally { await s.cleanup(); }
});
