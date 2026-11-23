"use strict";
/**
 * Deleting a billable test from the laboratory screens: it leaves the price list, its laboratory setup is DEACTIVATED (never erased),
 * and nothing else is touched. The Hospital Setup write itself is injected here, so this checks the service rules. Fixtures only.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const { setup, H, ctx } = require("./phase4Env");
const { createCatalogueService } = require("../../lm/config/catalogue");
const { LmError } = require("../../lm/common/errors");

const fails = (fn, code) => assert.rejects(fn, (e) => e.code === code, `expected ${code}`);

const fixture = (s) => {
  let list = [{ id: "alpha", name: "Test Alpha", price: 1 }, { id: "beta", name: "Test Beta", price: 2 }, { id: "gamma", name: "Not configured", price: 3 }];
  const removed = [];
  const svc = createCatalogueService({
    fetchCatalogue: async () => list.map((t) => ({ ...t })),
    tests: s.tests,
    removeItem: async (hospitalId, id) => {
      const i = list.findIndex((t) => t.id === id);
      if (i < 0) throw new LmError("LMS_NOT_FOUND", "That test is not in the price list.", 404);
      const [gone] = list.splice(i, 1); removed.push(gone.id); return { id: gone.id, name: gone.name, price: gone.price };
    },
    audit: s.audit,
  });
  return { svc, list: () => list, removed };
};

test("deleting a configured test removes it from the price list and DEACTIVATES its laboratory setup; the other test is untouched", async () => {
  const s = await setup();
  try {
    const f = fixture(s);
    const r = await f.svc.removeTest({ ...ctx, id: "alpha" });
    assert.deepEqual(r, { id: "alpha", name: "Test Alpha", deactivated: ["TA"] });
    assert.deepEqual(f.list().map((t) => t.id), ["beta", "gamma"]);
    const ta = await s.tests.get(H, "TA"); const tb = await s.tests.get(H, "TB");
    assert.equal(ta.active, false, "its laboratory setup is switched off, not erased");
    assert.ok(ta.fieldConfig, "and kept");
    assert.equal(tb.active, true, "another test is not touched");
    const log = (await s.audit.list({ hospitalId: H, limit: 50 })).filter((e) => e.action === "catalogue.remove");
    assert.equal(log.length, 1); assert.equal(log[0].target.id, "alpha");
  } finally { await s.cleanup(); }
});

test("a billable test that was never configured for the laboratory can be deleted too (nothing to deactivate)", async () => {
  const s = await setup();
  try {
    const f = fixture(s);
    const r = await f.svc.removeTest({ ...ctx, id: "gamma" });
    assert.deepEqual(r.deactivated, []);
    assert.deepEqual(f.list().map((t) => t.id), ["alpha", "beta"]);
  } finally { await s.cleanup(); }
});

test("an unknown or missing id is refused and changes nothing; a second delete of the same test is refused", async () => {
  const s = await setup();
  try {
    const f = fixture(s);
    await fails(() => f.svc.removeTest({ ...ctx, id: "" }), "LMS_VALIDATION");
    await fails(() => f.svc.removeTest({ ...ctx, id: "nope" }), "LMS_NOT_FOUND");
    assert.equal(f.list().length, 3);
    await f.svc.removeTest({ ...ctx, id: "beta" });
    await fails(() => f.svc.removeTest({ ...ctx, id: "beta" }), "LMS_NOT_FOUND");
    assert.equal((await s.tests.get(H, "TB")).active, false);
  } finally { await s.cleanup(); }
});

test("without the Hospital Setup writer the service refuses instead of pretending", async () => {
  const s = await setup();
  try {
    const svc = createCatalogueService({ fetchCatalogue: async () => [], tests: s.tests, audit: s.audit });
    await fails(() => svc.removeTest({ ...ctx, id: "alpha" }), "LMS_UNAVAILABLE");
  } finally { await s.cleanup(); }
});
