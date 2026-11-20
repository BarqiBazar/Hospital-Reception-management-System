"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, tx, H, tech, ctx, GOOD } = require("./phase4Env");
const { computeBill } = require("../../utils/feeEngine");
const { createRegistrationCatalogue } = require("../../lm/catalogue/registrationCatalogue");
const { assertLmDoc } = require("../../lm/database/lmStore");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);
const mkAttr = (s, test, code, price, fieldCodes, extra = {}) => s.attributes.create({ ...ctx, testCode: test, body: { code, name: `Attr ${code}`, price, fieldCodes, ...extra } });

test("attribute CRUD: create, price, mapping validation, duplicate name/code, soft delete", async () => {
  const s = await setup();
  try {
    const a = await mkAttr(s, "TA", "HB", 150.555, ["N", "D"]);
    assert.equal(a.price, 150.56); assert.deepEqual(a.fieldCodes, ["N", "D"]); assert.equal(a._id, "lms:attr:TA:HB");
    await fails(() => mkAttr(s, "TA", "HB", 1, ["N"]), "LMS_CODE_EXISTS");
    await fails(() => s.attributes.create({ ...ctx, testCode: "TA", body: { code: "X2", name: "attr hb", price: 1, fieldCodes: ["N"] } }), "LMS_NAME_EXISTS");
    await fails(() => mkAttr(s, "TA", "BAD", 1, ["NOPE"]), "LMS_VALIDATION");               // field not in the template
    await fails(() => mkAttr(s, "TA", "NEG", -1, ["N"]), "LMS_VALIDATION");                 // negative price
    await fails(() => mkAttr(s, "TA", "NOF", 5, []), "LMS_VALIDATION");                     // active without a field
    await fails(() => mkAttr(s, "NOPE", "A", 5, ["N"]), "LMS_NOT_FOUND");
    const draftOnly = await mkAttr(s, "TA", "DR", 10, [], { active: false });               // an inactive draft may be unmapped
    assert.equal(draftOnly.active, false);
    const u = await s.attributes.update({ ...ctx, testCode: "TA", code: "HB", body: { price: 200, expectedRev: a._rev } });
    assert.equal(u.price, 200);
    await fails(() => s.attributes.update({ ...ctx, testCode: "TA", code: "HB", body: { price: 1, expectedRev: a._rev } }), "LMS_CONFLICT");
    await s.attributes.remove({ ...ctx, testCode: "TA", code: "HB" });
    assert.equal((await s.attributes.list(H, "TA")).some((x) => x.code === "HB"), false);
    assert.equal((await s.attributes.get(H, "TA", "HB")).deleted, true);                    // the tombstone stays (code reserved)
    await fails(() => mkAttr(s, "TA", "HB", 1, ["N"]), "LMS_CODE_EXISTS");
  } finally { await s.cleanup(); }
});

test("the store allows a price on an attribute document only", () => {
  const base = { _id: "lms:attr:T:A", hospitalId: "h", testCode: "T", code: "A", name: "n" };
  assertLmDoc({ ...base, type: "lms_attribute", price: 5 });
  assert.throws(() => assertLmDoc({ ...base, _id: "lms:test:T", type: "lms_test", price: 5 }), (e) => e.code === "LMS_DOC_PRICE");
});

test("billing: attribute-priced test = sum of selected attributes; legacy test unchanged; bad selections refused", async () => {
  const s = await setup();
  try {
    await mkAttr(s, "TA", "HB", 100, ["N"]); await mkAttr(s, "TA", "WBC", 250.5, ["D"]); await mkAttr(s, "TA", "OFF", 99, ["N"], { active: false });
    const pricing = await s.attributes.pricingByHmsTest(H);
    assert.deepEqual([...pricing.keys()], ["alpha"]);                                         // only active attributes make a test attribute-priced
    const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }], patientTypes: [{ name: "Civil" }] };
    const bill = (testNames, sel) => computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames, attributePricing: pricing, attributeSelections: sel });
    const ok = bill(["Test Alpha", "Test Beta"], { "test alpha": ["TA:HB", "TA:WBC"] });
    assert.equal(ok.errors.length, 0); assert.equal(ok.fee.total, 352.5);                     // 100 + 250.5 + legacy whole price 2
    assert.equal(ok.fee.tests[0].price, 350.5); assert.deepEqual(ok.fee.tests[0].attributes.map((a) => a.code), ["HB", "WBC"]);
    assert.equal(ok.fee.tests[1].attributes, undefined); assert.equal(ok.fee.tests[1].price, 2);
    assert.match(bill(["Test Alpha"], {}).errors[0], /at least one attribute/);               // never billed at the whole-test price
    assert.match(bill(["Test Alpha"], { "test alpha": ["TA:OFF"] }).errors[0], /not available/);
    assert.match(bill(["Test Alpha"], { "test alpha": ["TA:NOPE"] }).errors[0], /not available/);
    assert.match(bill(["Test Beta"], { "test beta": ["TB:X"] }).errors[0], /not priced by attribute/);
    assert.match(computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: null, attributeSelections: { "test alpha": ["TA:HB"] } }).errors[0], /unavailable/);
    assert.equal(bill(["Test Alpha", "Test Alpha"], { "test alpha": ["TA:HB", "TA:HB"] }).fee.total, 100);   // duplicates billed once
  } finally { await s.cleanup(); }
});

test("a concession applies to the attribute sum like it does to a whole-test price", async () => {
  const s = await setup();
  try {
    await mkAttr(s, "TA", "HB", 100, ["N"]); await mkAttr(s, "TA", "WBC", 100, ["D"]);
    const pricing = await s.attributes.pricingByHmsTest(H);
    const settings = { labTests: [{ id: "alpha", name: "Test Alpha", price: 1 }], patientTypes: [{ name: "Civil", billing: { laboratory: { mode: "percent", value: 50 } } }] };
    const out = computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["Test Alpha"], attributePricing: pricing, attributeSelections: { "test alpha": ["TA:HB", "TA:WBC"] } });
    assert.equal(out.errors.length, 0); assert.ok(out.fee.total <= 200); assert.equal(out.fee.tests[0].price, 200);
  } finally { await s.cleanup(); }
});

test("registration catalogue lists attributes with prices; a legacy test keeps its Hospital Setup price", async () => {
  const s = await setup();
  try {
    await mkAttr(s, "TA", "HB", 100, ["N"]); await mkAttr(s, "TA", "WBC", 50, ["D"]);
    const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue: async () => [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }], tests: s.tests, categories: s.categories, attributes: s.attributes });
    const { tests } = await registrationCatalogue(H);
    const a = tests.find((t) => t.name === "Test Alpha"); const b = tests.find((t) => t.name === "Test Beta");
    assert.equal(a.pricing, "attributes"); assert.equal(a.attributes.length, 2); assert.equal(a.price, 150);
    assert.equal(b.pricing, "test"); assert.equal(b.price, 2); assert.deepEqual(b.attributes, []);
  } finally { await s.cleanup(); }
});

test("order keeps the ordered attributes (no price); the technician gets ONLY their fields; submit validates only those", async () => {
  const s = await setup();
  try {
    await mkAttr(s, "TA", "HB", 100, ["N"]); await mkAttr(s, "TA", "WBC", 50, ["D", "DD"]);
    const t = tx({ _id: "tx-9", orderNumber: "R-9", fee: { tests: [
      { id: "alpha", name: "Test Alpha", price: 100, attributes: [{ id: "TA:HB", code: "HB", name: "Attr HB", price: 100 }] },
      { id: "beta", name: "Test Beta", price: 2 }] } });
    await s.orders.syncFromTransaction(t);
    const order = await s.store.get("lms:order:tx-9");
    assert.deepEqual(order.tests[0].attributes, [{ attributeId: "TA:HB", code: "HB", name: "Attr HB" }]);
    assert.equal(order.tests[1].attributes, undefined); assert.equal(JSON.stringify(order).includes("price"), false);
    await s.sample("tx-9", [1, 2]);
    const view = await s.results.getResult(s.ref("tx-9", 1));
    assert.deepEqual(view.definition.sections.flatMap((x) => x.fields.map((f) => f.code)), ["N"]);   // only the HB attribute's field
    const legacy = await s.results.getResult(s.ref("tx-9", 2));
    assert.equal(legacy.definition.sections[0].fields.length, 7);                                   // the whole template, as before
    await fails(() => s.results.saveDraft({ ...s.ref("tx-9", 1), values: { D: "3.5" } }), "LMS_VALIDATION");   // D belongs to an attribute that was not ordered
    const d = (await s.results.saveDraft({ ...s.ref("tx-9", 1), values: { N: "5" } })).result;
    await s.results.submit({ ...s.ref("tx-9", 1), expectedRev: d.rev });                          // D and DD are required in the template but not ordered
    const head = await s.store.get("lms:result:tx-9:1");
    assert.deepEqual(head.fieldCodes, ["N"]); assert.deepEqual(head.attributeCodes, ["HB"]);
    const ver = await s.store.get("lms:resultver:tx-9:1:1");
    assert.deepEqual(ver.fieldCodes, ["N"]);
    // later edits of the attribute do not change the open/submitted result's pinned fields
    await s.attributes.update({ ...ctx, testCode: "TA", code: "HB", body: { fieldCodes: ["D"] } });
    assert.deepEqual((await s.results.getResult(s.ref("tx-9", 1))).definition.sections.flatMap((x) => x.fields.map((f) => f.code)), ["N"]);
  } finally { await s.cleanup(); }
});
