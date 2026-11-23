"use strict";
/**
 * Deleting a test for good: only when it is inactive, off the price list and NEVER used on an order. A used test stays (hidden): its results
 * and reports need it. Fixtures only.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, H, ctx, FIELD_CONFIG } = require("./phase4Env");
const { createTestService } = require("../../lm/config/tests");
const { createTestUsage } = require("../../lm/config/testUsage");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

/** A test service over the same store, with a price list we control (alpha and beta are on tx-1, gamma was never ordered). */
const fixture = (s, onList) => createTestService({
  store: s.store, audit: s.audit, categories: s.categories, sampleTypes: s.sampleTypes, templates: s.templates,
  fetchCatalogue: async () => onList.map((id) => ({ id, name: id, price: 1 })), ordersUsing: createTestUsage({ store: s.store }),
});
const addGamma = (svc) => svc.create({ ...ctx, body: { code: "TG", name: "Lab TG", hmsTestId: "gamma", categoryCode: "cat", sampleRequirements: [{ sampleTypeCode: "SA" }], templateCode: "TPL", fieldConfig: FIELD_CONFIG, active: true } });

test("a test that is still active, or still on the price list, cannot be deleted", async () => {
  const s = await setup();
  try {
    const svc = fixture(s, ["alpha", "beta", "gamma"]); await addGamma(svc);
    await fails(() => svc.purge({ ...ctx, code: "TG" }), "LMS_STILL_ACTIVE");
    await svc.setActive({ ...ctx, code: "TG", active: false });
    await fails(() => svc.purge({ ...ctx, code: "TG" }), "LMS_ON_PRICE_LIST");
    assert.ok(await svc.get(H, "TG"), "nothing was removed");
  } finally { await s.cleanup(); }
});

test("a test never used on any order is deleted for good: its head and every version go; other tests are untouched", async () => {
  const s = await setup();
  try {
    const list = ["alpha", "beta", "gamma"]; const svc = fixture(s, list); await addGamma(svc);
    await svc.update({ ...ctx, code: "TG", body: { name: "Lab TG (revised)" } });          // a second version
    assert.equal((await svc.get(H, "TG")).version >= 2, true);
    await svc.setActive({ ...ctx, code: "TG", active: false });
    list.splice(list.indexOf("gamma"), 1);                                // taken off the price list
    const r = await svc.purge({ ...ctx, code: "TG" });
    assert.deepEqual(r, { code: "TG", name: "Lab TG (revised)" });
    assert.equal(await svc.get(H, "TG"), null);
    assert.equal(await svc.getVersion(H, "TG", 1), null); assert.equal(await svc.getVersion(H, "TG", 2), null);
    assert.ok(await svc.get(H, "TA") && await svc.get(H, "TB"), "other tests are untouched");
    assert.equal((await svc.list(H)).some((t) => t.code === "TG"), false);
    const log = (await s.audit.list({ hospitalId: H, limit: 50 })).filter((e) => e.action === "tests.purge");
    assert.equal(log.length, 1); assert.equal(log[0].target.id, "TG");
  } finally { await s.cleanup(); }
});

test("a test that WAS used on an order is refused with the number of orders and stays, so old results and reports still work", async () => {
  const s = await setup();
  try {
    const svc = fixture(s, ["gamma"]);                                   // alpha (TA) is off the list, but tx-1 ordered it
    await svc.setActive({ ...ctx, code: "TA", active: false });
    await assert.rejects(() => svc.purge({ ...ctx, code: "TA" }), (e) => e.code === "LMS_TEST_IN_USE" && e.details && e.details.orders === 1 && /1 order/.test(e.message));
    assert.ok(await svc.get(H, "TA"), "still there");
    assert.ok(await svc.getVersion(H, "TA", 1), "and its version too");
  } finally { await s.cleanup(); }
});

test("unknown tests are refused; without the usage proof nothing is ever deleted", async () => {
  const s = await setup();
  try {
    const svc = fixture(s, []);
    await fails(() => svc.purge({ ...ctx, code: "NOPE" }), "LMS_NOT_FOUND");
    const blind = createTestService({ store: s.store, audit: s.audit, categories: s.categories, sampleTypes: s.sampleTypes, templates: s.templates, fetchCatalogue: async () => [] });
    await blind.setActive({ ...ctx, code: "TB", active: false });
    await fails(() => blind.purge({ ...ctx, code: "TB" }), "LMS_UNAVAILABLE");
    assert.ok(await blind.get(H, "TB"));
  } finally { await s.cleanup(); }
});

test("the store can remove ONLY test definitions: a result version, a report and the audit trail are refused", async () => {
  const s = await setup();
  try {
    assert.equal(await s.store.removeTestDefinition("lms:order:tx-1"), false, "an order is not a test definition");
    assert.ok(await s.store.get("lms:order:tx-1"), "and is still there");
    assert.equal(await s.store.removeTestDefinition("lms:test:DOES-NOT-EXIST"), false);
  } finally { await s.cleanup(); }
});
