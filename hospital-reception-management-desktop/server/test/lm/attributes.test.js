"use strict";
/**
 * Field pricing: a template field of a test is an orderable "attribute" when the test carries a price for it (`fieldPrices` on the
 * test head document). There is no separate attribute record. Fixture template fields: N "Whole", D "Dec", P "Pct", T, DD "Drop", MS, PN.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, tx, H, ctx } = require("./phase4Env");
const { computeBill } = require("../../utils/feeEngine");
const { createRegistrationCatalogue } = require("../../lm/catalogue/registrationCatalogue");
const { assertLmDoc } = require("../../lm/database/lmStore");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);
/** Set the field prices of a test (the way the Tests screen does: one update of the test). */
const price = (s, code, fieldPrices, extra = {}) => s.tests.update({ ...ctx, code, body: { fieldPrices, ...extra } });

test("field prices: validated, rounded, blank clears, omitted leaves alone, and a price never starts a new test version", async () => {
  const s = await setup();
  try {
    const before = await s.tests.get(H, "TA");
    const t = await price(s, "TA", { N: 150.555, D: 20 });
    assert.deepEqual(t.fieldPrices, { N: 150.56, D: 20 });
    assert.equal(t.version, before.version, "pricing is not versioned content");
    assert.equal(await s.store.get(`lms:testver:TA:${before.version + 1}`).catch(() => null), null, "no new immutable version was written");
    assert.equal((await s.store.get(`lms:testver:TA:${before.version}`)).fieldPrices, undefined, "the version copy never carries a price");
    await fails(() => price(s, "TA", { NOPE: 5 }), "LMS_VALIDATION");                       // not a field of the template
    await fails(() => price(s, "TA", { N: -1 }), "LMS_VALIDATION");                           // negative
    await fails(() => price(s, "TA", { N: "12" }), "LMS_VALIDATION");                         // must be a number
    await fails(() => price(s, "TA", { N: 20000000 }), "LMS_VALIDATION");                     // above the maximum
    await fails(() => price(s, "TA", [5]), "LMS_VALIDATION");
    assert.deepEqual((await s.tests.get(H, "TA")).fieldPrices, { N: 150.56, D: 20 }, "a refused update changed nothing");
    // omitted = unchanged (a save from a screen that knows nothing of prices must not wipe them)
    const same = await s.tests.update({ ...ctx, code: "TA", body: { description: "edited" } });
    assert.deepEqual(same.fieldPrices, { N: 150.56, D: 20 });
    // a blank price clears just that field; an empty map / null clears all
    assert.deepEqual((await price(s, "TA", { N: 150.56, D: "" })).fieldPrices, { N: 150.56 });
    assert.equal((await price(s, "TA", {})).fieldPrices, undefined);
    assert.equal((await price(s, "TA", { N: 5 }).then(() => price(s, "TA", null))).fieldPrices, undefined);
    // 0 is a real price (free but orderable)
    assert.deepEqual((await price(s, "TA", { N: 0 })).fieldPrices, { N: 0 });
    // the minimum percentage travels with the same save, is validated, and is not versioned either
    const vNow = (await s.tests.get(H, "TA")).version;           // (the description edit above is real content, so it moved the version)
    const m = await s.tests.update({ ...ctx, code: "TA", body: { minPricePercent: 40 } });
    assert.equal(m.minPricePercent, 40); assert.equal(m.version, vNow);
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { minPricePercent: 101 } }), "LMS_VALIDATION");
    assert.equal((await s.tests.update({ ...ctx, code: "TA", body: { name: "Renamed" } })).minPricePercent, 40, "omitted = unchanged");
  } finally { await s.cleanup(); }
});

test("a price is refused if the template would no longer have the field; creating a test with prices works", async () => {
  const s = await setup();
  try {
    await price(s, "TA", { N: 10 });
    const other = { sections: [{ code: "S", title: "S", fields: [{ code: "ONLY", label: "Only", type: "text", required: false }] }] };
    await s.templates.create({ ...ctx, body: { code: "other", name: "Other", definition: other } });
    // switching to a template that has no field N while N is priced must not silently drop the price
    await fails(() => s.tests.update({ ...ctx, code: "TA", body: { templateCode: "OTHER", fieldConfig: {} } }), "LMS_VALIDATION");
    assert.deepEqual((await s.tests.get(H, "TA")).fieldPrices, { N: 10 });
    await s.tests.update({ ...ctx, code: "TA", body: { templateCode: "OTHER", fieldConfig: {}, fieldPrices: { ONLY: 7 } } });
    assert.deepEqual((await s.tests.get(H, "TA")).fieldPrices, { ONLY: 7 });
    // create with prices in one go
    const c = await s.tests.create({ ...ctx, body: { code: "TC", name: "Lab TC", hmsTestId: "gamma", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: {}, fieldPrices: { N: 12, D: 3 }, minPricePercent: 50 } });
    assert.deepEqual(c.fieldPrices, { N: 12, D: 3 }); assert.equal(c.minPricePercent, 50);
  } finally { await s.cleanup(); }
});

test("the store allows a price only as `fieldPrices` (numbers) on a laboratory test document", () => {
  const base = { hospitalId: "h", code: "T" };
  assertLmDoc({ ...base, _id: "lms:test:T", type: "lms_test", fieldPrices: { N: 5, D: 0 } });
  const refused = (doc) => assert.throws(() => assertLmDoc(doc), (e) => e.code === "LMS_DOC_PRICE");
  refused({ ...base, _id: "lms:testver:T:1", type: "lms_test_version", fieldPrices: { N: 5 } });        // never on an immutable version
  refused({ ...base, _id: "lms:tpl:X", type: "lms_template", fieldPrices: { N: 5 } });                    // never on a template
  refused({ ...base, _id: "lms:test:T", type: "lms_test", fieldPrices: { N: -1 } });
  refused({ ...base, _id: "lms:test:T", type: "lms_test", fieldPrices: { N: "5" } });
  refused({ ...base, _id: "lms:test:T", type: "lms_test", fieldPrices: [5] });
  refused({ ...base, _id: "lms:test:T", type: "lms_test", price: 5 });                                    // the old money rule is intact
  refused({ ...base, _id: "lms:test:T", type: "lms_test", fieldConfig: { N: { price: 5 } } });           // ... also inside field settings
});

test("billing: a priced field is an attribute; a test with no priced field is unchanged; blank price = not offered; 0 = free but orderable", async () => {
  const s = await setup();
  try {
    await price(s, "TA", { N: 100, D: 250.5, P: 0 });
    const pricing = await s.attributes.pricingByHmsTest(H);
    assert.deepEqual([...pricing.keys()], ["alpha"]);                                         // only a test with a priced field is field-priced
    assert.deepEqual(pricing.get("alpha").attributes.map((a) => [a.id, a.code, a.name, a.price]), [["TA:N", "N", "Whole", 100], ["TA:D", "D", "Dec", 250.5], ["TA:P", "P", "Pct", 0]], "template order, label as name");
    const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }], patientTypes: [{ name: "Civil" }] };
    const bill = (testNames, sel) => computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames, attributePricing: pricing, attributeSelections: sel });
    const ok = bill(["Test Alpha", "Test Beta"], { "test alpha": ["TA:N", "TA:D"] });
    assert.equal(ok.errors.length, 0); assert.equal(ok.fee.total, 352.5);                     // 100 + 250.5 + whole-test price 2 of the unpriced test
    assert.equal(ok.fee.tests[0].price, 350.5); assert.deepEqual(ok.fee.tests[0].attributes.map((a) => a.code), ["N", "D"]);
    assert.equal(ok.fee.tests[1].attributes, undefined); assert.equal(ok.fee.tests[1].price, 2);
    assert.equal(bill(["Test Alpha"], { "test alpha": ["TA:P"] }).fee.total, 0);             // price 0: orderable, free
    assert.match(bill(["Test Alpha"], {}).errors[0], /at least one attribute/);               // never billed at the whole-test price
    assert.match(bill(["Test Alpha"], { "test alpha": ["TA:T"] }).errors[0], /not available/); // T has no price: not offered
    assert.match(bill(["Test Alpha"], { "test alpha": ["TA:NOPE"] }).errors[0], /not available/);
    assert.match(bill(["Test Beta"], { "test beta": ["TB:N"] }).errors[0], /not priced by attribute/);
    assert.equal(bill(["Test Alpha", "Test Alpha"], { "test alpha": ["TA:N", "TA:N"] }).fee.total, 100);   // duplicates billed once
    // clearing every field price puts the test back on its whole-test price
    await price(s, "TA", {});
    assert.equal((await s.attributes.pricingByHmsTest(H)).size, 0);
    // an inactive laboratory test is never field-priced
    await price(s, "TA", { N: 100 }); await s.tests.setActive({ ...ctx, code: "TA", active: false });
    assert.equal((await s.attributes.pricingByHmsTest(H)).size, 0);
  } finally { await s.cleanup(); }
});

test("a concession applies to the ticked-field sum like it does to a whole-test price", async () => {
  const s = await setup();
  try {
    await price(s, "TA", { N: 100, D: 100 });
    const pricing = await s.attributes.pricingByHmsTest(H);
    const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 1 }], patientTypes: [{ name: "Civil", billing: { laboratory: { mode: "percent", value: 50 } } }] };
    const out = computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: pricing, attributeSelections: { "test alpha": ["TA:N", "TA:D"] } });
    assert.equal(out.errors.length, 0); assert.ok(out.fee.total <= 200); assert.equal(out.fee.tests[0].price, 200);
  } finally { await s.cleanup(); }
});

test("registration catalogue lists the priced fields with prices; an unpriced test keeps its Hospital Setup price", async () => {
  const s = await setup();
  try {
    await price(s, "TA", { N: 100, D: 50 });
    const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }], tests: s.tests, categories: s.categories, attributes: s.attributes });
    const { tests } = await registrationCatalogue(H);
    const a = tests.find((t) => t.name === "Test Alpha"); const b = tests.find((t) => t.name === "Test Beta");
    assert.equal(a.pricing, "attributes"); assert.equal(a.attributes.length, 2); assert.equal(a.price, 150);
    assert.equal(b.pricing, "test"); assert.equal(b.price, 2); assert.deepEqual(b.attributes, []);
  } finally { await s.cleanup(); }
});

test("order keeps the ordered fields (no price); the technician gets ONLY those fields; a later price edit does not change an open result", async () => {
  const s = await setup();
  try {
    await price(s, "TA", { N: 100, D: 50 });
    const t = tx({ _id: "tx-9", orderNumber: "R-9", fee: { tests: [
      { id: "alpha", name: "Test Alpha", price: 100, attributes: [{ id: "TA:N", code: "N", name: "Whole", price: 100 }] },
      { id: "beta", name: "Test Beta", price: 2 }] } });
    await s.orders.syncFromTransaction(t);
    const order = await s.store.get("lms:order:tx-9");
    assert.deepEqual(order.tests[0].attributes, [{ attributeId: "TA:N", code: "N", name: "Whole" }]);
    assert.equal(order.tests[1].attributes, undefined); assert.equal(JSON.stringify(order).includes("price"), false);
    await s.sample("tx-9", [1, 2]);
    const view = await s.results.getResult(s.ref("tx-9", 1));
    assert.deepEqual(view.definition.sections.flatMap((x) => x.fields.map((f) => f.code)), ["N"]);   // only the ticked field
    assert.equal(JSON.stringify(view).includes("fieldPrices"), false, "the technician's payload carries no price");
    const legacy = await s.results.getResult(s.ref("tx-9", 2));
    assert.equal(legacy.definition.sections[0].fields.length, 7);                                   // the whole template, as before
    await fails(() => s.results.saveDraft({ ...s.ref("tx-9", 1), values: { D: "3.5" } }), "LMS_VALIDATION");   // D was not ordered
    const d = (await s.results.saveDraft({ ...s.ref("tx-9", 1), values: { N: "5" } })).result;
    await s.results.submit({ ...s.ref("tx-9", 1), expectedRev: d.rev });                          // D and DD are required in the template but not ordered
    const head = await s.store.get("lms:result:tx-9:1");
    assert.deepEqual(head.fieldCodes, ["N"]); assert.deepEqual(head.attributeCodes, ["N"]);
    assert.deepEqual((await s.store.get("lms:resultver:tx-9:1:1")).fieldCodes, ["N"]);
    // later price edits (even clearing the field's price) do not change the pinned fields of the result
    await price(s, "TA", { D: 5 });
    assert.deepEqual((await s.results.getResult(s.ref("tx-9", 1))).definition.sections.flatMap((x) => x.fields.map((f) => f.code)), ["N"]);
  } finally { await s.cleanup(); }
});

test("LEGACY: an order line placed before attributes became fields (old attribute code) still gets its result fields", async () => {
  const s = await setup();
  try {
    // the old separate document is only READ now (never created by the app): write it the way the old app did
    await s.store.create({ _id: "lms:attr:TA:HB", type: "lms_attribute", schemaVersion: 1, hospitalId: H, testCode: "TA", code: "HB", name: "Hemoglobin", price: 90, active: true, deleted: false, fieldCodes: ["N", "D"], sortOrder: 10 });
    await s.orders.syncFromTransaction(tx({ _id: "tx-8", orderNumber: "R-8", fee: { tests: [{ id: "alpha", name: "Test Alpha", price: 90, attributes: [{ id: "TA:HB", code: "HB", name: "Hemoglobin", price: 90 }] }] } }));
    await s.sample("tx-8", [1]);
    const view = await s.results.getResult(s.ref("tx-8", 1));
    assert.deepEqual(view.definition.sections.flatMap((x) => x.fields.map((f) => f.code)), ["N", "D"]);
    // and the old document plays no part in billing
    assert.equal((await s.attributes.pricingByHmsTest(H)).size, 0);
  } finally { await s.cleanup(); }
});
