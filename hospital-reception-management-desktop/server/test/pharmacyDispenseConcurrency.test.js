const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * A busy pharmacy counter: two dispense requests against the SAME stock batch, close enough together
 * that the second one's stock read happens before the first one's stock write has landed. Each request
 * independently validates its own line against the batch's snapshot at the time it read it (see
 * pharmacyDispense.controller.js's own comment on `qtyUnitsByStock`), so the real risk here is TWO
 * requests both seeing "10 left, I only need 6" and both succeeding — overselling stock that was never
 * really there. What actually happens: `dbPharmacy.put()` carries the stock doc's `_rev` from that same
 * stale read, so PouchDB's optimistic-concurrency check on the SECOND write collides with the first
 * one's already-landed update and the second request fails outright — loudly, as a whole, rather than
 * quietly overselling. This test locks that guarantee in: no result splits a batch into more stock than
 * it ever had.
 */

const owner = (d) => d.admin || d.createdBy;
const pharmacyViews = {
  "pharmacy/byAdminAndType": (docs, opts) => {
    const [key, type] = opts.key || [];
    return docs.filter((d) => !d._deleted && d.type === type && owner(d) === key).map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "pharmacy/byAdminTypeAndId": (docs, opts) => {
    const [key, type, id] = opts.key || [];
    return docs.filter((d) => !d._deleted && d.type === type && d._id === id && owner(d) === key).map((d) => ({ id: d._id, doc: { ...d } }));
  },
};
const settingsViews = {
  "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })),
};
const patientViews = {
  "patients/byUserIdAndId": (docs, opts) => {
    const [key, id] = opts.key || [];
    return docs.filter((d) => d.adminId === key && d._id === id).map((d) => ({ id: d._id, doc: { ...d } }));
  },
};

const superAdmin = { role: "admin", _id: "admin-1" };
const dispenser = { role: "staff", adminId: "admin-1", permissions: { pharmacydispense: { create: true } } };

test("two near-simultaneous dispenses against one batch never oversell it — one wins, the other fails, nothing goes negative", async () => {
  const BATCH_UNITS = 10; // one pack of 10 tablets, nothing else in stock
  const dbPharmacy = new FakeDb(pharmacyViews).seed([
    { _id: "p-1", type: "product", name: "Panadol", packing: 10, createdBy: "admin-1" },
    {
      _id: "s-1", type: "stock", product_id: "p-1", batchNumber: "B1",
      regularStock: 1, bonusStock: 0, subQuantity: 0, totalStock: 1, totalPacking: BATCH_UNITS,
      createdBy: "admin-1",
    },
  ]);
  mockDbConfig({
    dbPharmacy,
    dbPatients: new FakeDb(patientViews).seed([
      { _id: "pt-1", adminId: "admin-1", patient_id: "P-1", name: "Ali" },
      { _id: "pt-2", adminId: "admin-1", patient_id: "P-2", name: "Sara" },
    ]),
    dbSettings: new FakeDb(settingsViews).seed([{ _id: "set-1", createdBy: "admin-1", hospitalType: "government" }]),
  });
  freshRequire("controllers/pharmacyCatalog.controller");
  freshRequire("controllers/pharmacyStock.controller");
  const { createDispense } = freshRequire("controllers/pharmacyDispense.controller");

  // Two different patients, two different staff requests, same instant, each wanting 6 of the 10 units
  // in the one batch — together they ask for more than exists. Fired together (not awaited one at a
  // time) so their reads interleave the way two tills at a busy counter actually would.
  const reqA = { user: dispenser, body: { patient_id: "pt-1", items: [{ stock_id: "s-1", qty: 6, unit: "piece" }] } };
  const reqB = { user: dispenser, body: { patient_id: "pt-2", items: [{ stock_id: "s-1", qty: 6, unit: "piece" }] } };
  const resA = mockRes();
  const resB = mockRes();
  await Promise.all([createDispense(reqA, resA), createDispense(reqB, resB)]);

  const outcomes = [resA.statusCode, resB.statusCode].sort();
  // Exactly one request must succeed; the other must be refused outright (never silently short-filled).
  assert.strictEqual(outcomes.filter((c) => c === 201).length, 1, `expected exactly one 201, got ${JSON.stringify(outcomes)}`);
  assert.strictEqual(outcomes.filter((c) => c !== 201).length, 1);

  const finalStock = await dbPharmacy.get("s-1");
  assert.ok(finalStock.totalPacking >= 0, "stock must never go negative");
  // The one that succeeded took exactly 6 of the 10 units — not 12, not 0.
  assert.strictEqual(finalStock.totalPacking, BATCH_UNITS - 6);
});

test("sequential dispenses against the same batch (not concurrent) both succeed when there really is enough stock", async () => {
  const dbPharmacy = new FakeDb(pharmacyViews).seed([
    { _id: "p-1", type: "product", name: "Panadol", packing: 10, createdBy: "admin-1" },
    {
      _id: "s-1", type: "stock", product_id: "p-1", batchNumber: "B1",
      regularStock: 2, bonusStock: 0, subQuantity: 0, totalStock: 2, totalPacking: 20,
      createdBy: "admin-1",
    },
  ]);
  mockDbConfig({
    dbPharmacy,
    dbPatients: new FakeDb(patientViews).seed([{ _id: "pt-1", adminId: "admin-1", patient_id: "P-1", name: "Ali" }]),
    dbSettings: new FakeDb(settingsViews).seed([{ _id: "set-1", createdBy: "admin-1", hospitalType: "government" }]),
  });
  freshRequire("controllers/pharmacyCatalog.controller");
  freshRequire("controllers/pharmacyStock.controller");
  const { createDispense } = freshRequire("controllers/pharmacyDispense.controller");

  const makeReq = () => ({ user: dispenser, body: { patient_id: "pt-1", items: [{ stock_id: "s-1", qty: 6, unit: "piece" }] } });
  const res1 = mockRes();
  await createDispense(makeReq(), res1);
  const res2 = mockRes();
  await createDispense(makeReq(), res2);

  assert.strictEqual(res1.statusCode, 201);
  assert.strictEqual(res2.statusCode, 201);
  const finalStock = await dbPharmacy.get("s-1");
  assert.strictEqual(finalStock.totalPacking, 20 - 12); // 20 units, 6 then 6 more, run one after the other
});
