const { test } = require("node:test");
const assert = require("node:assert");
const backup = require("../utils/backup");

test("selectExpired returns the oldest files beyond the keep count", () => {
  // newest-first list
  const names = ["h-5.json", "h-4.json", "h-3.json", "h-2.json", "h-1.json"];
  assert.deepEqual(backup.selectExpired(names, 3), ["h-2.json", "h-1.json"]);
  assert.deepEqual(backup.selectExpired(names, 5), []);       // keep all
  assert.deepEqual(backup.selectExpired(names, 10), []);      // keep more than exist
  assert.deepEqual(backup.selectExpired([], 3), []);          // nothing to prune
});

test("selectExpired never deletes everything (keep floored to 1)", () => {
  const names = ["a", "b", "c"];
  assert.deepEqual(backup.selectExpired(names, 0), ["b", "c"]); // keep>=1, so 'a' survives
});

test("getConfig returns sane defaults with clamped numbers", () => {
  const c = backup.getConfig();
  assert.equal(typeof c.dir, "string");
  assert.ok(c.intervalHours >= 1);
  assert.ok(c.keep >= 1);
  assert.equal(typeof c.enabled, "boolean");
});
