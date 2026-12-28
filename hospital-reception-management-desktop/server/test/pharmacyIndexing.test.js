const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PouchDB = require("pouchdb");
const { mockDbConfig, freshRequire } = require("./helpers/fakeDb");
const { pharmacyDesignDoc } = require("../designDocs/pharmacy.design");

/**
 * countByTypeInRange answers from the view's own _count reduce (one B-tree lookup), not by fetching
 * every matching row and counting them in memory — the fix for Medicines/Stock/Dispense list totals
 * being slow at real catalogue size (see pharmacyCatalog.controller.js). A real PouchDB instance is
 * used here, not the hand-rolled FakeDb mock, because only the real engine actually evaluates the
 * `_count` reduce function — a mock would just validate my own assumption about it.
 */

const OWNER = "admin-1"; const OTHER = "admin-2";
let dir; let db;

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "pharmacy-idx-"));
  db = new PouchDB(path.join(dir, "pharmacy"));
  await db.put(pharmacyDesignDoc);
  const docs = [];
  for (let i = 0; i < 25; i++) {
    docs.push({ _id: `product-${i}`, type: "product", admin: OWNER, createdAt: `2026-0${(i % 9) + 1}-01T00:00:00.000Z` });
  }
  docs.push({ _id: "stock-1", type: "stock", admin: OWNER, createdAt: "2026-01-01T00:00:00.000Z" });
  docs.push({ _id: "stock-2", type: "stock", admin: OWNER, createdAt: "2026-02-01T00:00:00.000Z" });
  docs.push({ _id: "other-product-1", type: "product", admin: OTHER, createdAt: "2026-01-01T00:00:00.000Z" });
  await db.bulkDocs(docs);
  mockDbConfig({ dbPharmacy: db });
});
after(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("countByTypeInRange returns the right total via the view's reduce, scoped by owner and type", async () => {
  const { countByTypeInRange } = freshRequire("controllers/pharmacyCatalog.controller.js");
  assert.strictEqual(await countByTypeInRange(OWNER, "product"), 25);
  assert.strictEqual(await countByTypeInRange(OWNER, "stock"), 2);
  assert.strictEqual(await countByTypeInRange(OTHER, "product"), 1);
  assert.strictEqual(await countByTypeInRange(OWNER, "distributor"), 0);
});

test("listByTypeInRange still returns full docs (reduce:false) and respects skip/limit, unaffected by the view's reduce", async () => {
  const { listByTypeInRange } = freshRequire("controllers/pharmacyCatalog.controller.js");
  const page1 = await listByTypeInRange(OWNER, "product", { skip: 0, limit: 10 });
  const page2 = await listByTypeInRange(OWNER, "product", { skip: 10, limit: 10 });
  assert.strictEqual(page1.length, 10);
  assert.strictEqual(page2.length, 10);
  assert.ok(page1.every((d) => d.type === "product" && d.admin === OWNER));
  const ids1 = new Set(page1.map((d) => d._id));
  const ids2 = new Set(page2.map((d) => d._id));
  assert.strictEqual([...ids1].filter((id) => ids2.has(id)).length, 0); // no overlap between pages
});

/**
 * Even the view's own _count reduce still costs one scan over the matched key range at real catalogue
 * size (PouchDB's local adapter folds reduce at query time, it doesn't keep a running B-tree total the
 * way CouchDB does) — so the unbounded "how many of this type in total" case, used by every plain
 * paginated list, is served from an in-memory cache instead, kept in sync by bumpTotalCount on every
 * create/delete. A date-bounded count (reports, a filtered log) always goes straight to the view.
 */
test("countByTypeInRange caches the unbounded total; bumpTotalCount keeps it in sync without re-querying", async () => {
  const { countByTypeInRange, bumpTotalCount } = freshRequire("controllers/pharmacyCatalog.controller.js");
  assert.strictEqual(await countByTypeInRange(OWNER, "stock"), 2); // seeds the cache at 2

  // A doc appears in the DB without going through the controller's own create path (so nothing calls
  // bumpTotalCount for it) — the cached total must NOT pick it up on its own.
  await db.put({ _id: "stock-3", type: "stock", admin: OWNER, createdAt: "2026-03-01T00:00:00.000Z" });
  assert.strictEqual(await countByTypeInRange(OWNER, "stock"), 2);

  bumpTotalCount(OWNER, "stock", 1);
  assert.strictEqual(await countByTypeInRange(OWNER, "stock"), 3);

  // A date-bounded window is never cached — it always goes straight to the view's reduce.
  const bounded = await countByTypeInRange(OWNER, "stock", { startDate: "2026-01-01", endDate: "2026-01-31" });
  assert.strictEqual(bounded, 1);
});

/**
 * The filtered-search path (Products/Stock have no text index) reads from this same-process catalogue
 * cache instead of re-querying the view on every keystroke. invalidateCatalog must drop the stale
 * snapshot on every write, or a search would keep returning data from before the edit/delete.
 */
test("getCachedList caches the full per-type list; invalidateCatalog drops the stale snapshot", async () => {
  const { getCachedList, invalidateCatalog } = freshRequire("controllers/pharmacyCatalog.controller.js");
  // The previous test left a "stock-3" doc behind (same shared `db` for the whole file), so the
  // owner's real stock count going in is 3, not the original seed's 2.
  const first = await getCachedList(OWNER, "stock");
  const baseline = first.length;

  // A write lands directly in the DB (bypassing the controller, so nothing invalidates on its own) —
  // the cache must still serve the stale snapshot until told otherwise.
  await db.put({ _id: "stock-4", type: "stock", admin: OWNER, createdAt: "2026-04-01T00:00:00.000Z" });
  assert.strictEqual((await getCachedList(OWNER, "stock")).length, baseline);

  invalidateCatalog(OWNER, "stock");
  assert.strictEqual((await getCachedList(OWNER, "stock")).length, baseline + 1);
});
