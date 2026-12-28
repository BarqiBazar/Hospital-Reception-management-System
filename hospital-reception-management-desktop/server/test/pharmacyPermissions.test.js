const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Route-guard coverage for the Pharmacy module: every mutating or listing endpoint checks its own
 * permission FIRST, before touching the database (see pharmacy/authorization/access.js) — this was
 * previously unverified by any test. Each check below exercises the real controller function, not a
 * re-implementation of `can()`, so a permission check accidentally deleted or reordered in the
 * controller itself would fail here. `pharmacy.purchase.*` gets its own test: it is the one permission
 * pair with no staff grant anywhere in the UI (access.js), so a staff account must be refused even if
 * its own token claims to carry it.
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
const noPerms = { role: "staff", adminId: "admin-1", permissions: {} };
const staffWith = (perm) => ({ role: "staff", adminId: "admin-1", permissions: perm });

// Several pharmacy controllers import helpers (scopeKey/listByType/findOwnedDoc/...) from one another
// (see each file's own top-of-file comment). `freshRequire` only clears ITS OWN target from the require
// cache, so a controller required earlier in this same process would otherwise keep pointing at a
// stale (previous test's) mocked db/config via that cross-import. Re-requiring every pharmacy controller
// fresh, in their dependency order, on every `load*` call avoids that leak between tests in this file.
const freshAll = () => {
  freshRequire("controllers/pharmacyCatalog.controller");
  freshRequire("controllers/pharmacyStock.controller");
  freshRequire("controllers/pharmacyDispense.controller");
  freshRequire("controllers/pharmacyExpenses.controller");
  freshRequire("controllers/pharmacyReports.controller");
};

const loadCatalog = (seed = []) => {
  mockDbConfig({ dbPharmacy: new FakeDb(pharmacyViews).seed(seed) });
  freshAll();
  return freshRequire("controllers/pharmacyCatalog.controller");
};
const loadStock = (seed = []) => {
  mockDbConfig({ dbPharmacy: new FakeDb(pharmacyViews).seed(seed), dbSettings: new FakeDb(settingsViews).seed([{ _id: "s1", createdBy: "admin-1", hospitalType: "government" }]) });
  freshAll();
  return freshRequire("controllers/pharmacyStock.controller");
};
const loadDispense = (seed = []) => {
  mockDbConfig({
    dbPharmacy: new FakeDb(pharmacyViews).seed(seed),
    dbPatients: new FakeDb(patientViews).seed([{ _id: "pt-1", adminId: "admin-1", patient_id: "P-1", name: "Ali" }]),
    dbSettings: new FakeDb(settingsViews).seed([{ _id: "s1", createdBy: "admin-1", hospitalType: "government" }]),
  });
  freshAll();
  return freshRequire("controllers/pharmacyDispense.controller");
};
const loadExpenses = (seed = []) => {
  mockDbConfig({ dbPharmacy: new FakeDb(pharmacyViews).seed(seed) });
  freshAll();
  return freshRequire("controllers/pharmacyExpenses.controller");
};

// ---------------- Catalogue ----------------

test("createCategory refuses a staff account without pharmacy.catalog.manage", async () => {
  const { createCategory } = loadCatalog();
  const res = mockRes();
  await createCategory({ user: noPerms, body: { name: "Tablets" } }, res);
  assert.strictEqual(res.statusCode, 403);
});

test("createCategory succeeds for a staff account holding pharmacy.catalog.manage", async () => {
  const { createCategory } = loadCatalog();
  const res = mockRes();
  await createCategory({ user: staffWith({ pharmacycatalog: { manage: true } }), body: { name: "Tablets" } }, res);
  assert.strictEqual(res.statusCode, 201);
});

test("createCategory succeeds for the Super Admin regardless of their own permissions object", async () => {
  const { createCategory } = loadCatalog();
  const res = mockRes();
  await createCategory({ user: superAdmin, body: { name: "Tablets" } }, res);
  assert.strictEqual(res.statusCode, 201);
});

test("getCategories refuses a staff account with no pharmacy view/manage permission at all", async () => {
  const { getCategories } = loadCatalog();
  const res = mockRes();
  await getCategories({ user: noPerms }, res);
  assert.strictEqual(res.statusCode, 403);
});

test("getCategories succeeds for a staff account holding only pharmacy.catalog.view (read, not manage)", async () => {
  const { getCategories } = loadCatalog();
  const res = mockRes();
  await getCategories({ user: staffWith({ pharmacycatalog: { view: true } }) }, res);
  assert.strictEqual(res.statusCode, 200);
});

// ---------------- Stock ----------------

test("createStock refuses a staff account without pharmacy.catalog.manage", async () => {
  const { createStock } = loadStock();
  const res = mockRes();
  await createStock({ user: noPerms, body: {} }, res);
  assert.strictEqual(res.statusCode, 403);
});

test("pharmacy.purchase.manage can never be held by a staff account, even if its token's permissions object claims it", async () => {
  const { setStockPurchase } = loadStock();
  const res = mockRes();
  const tampered = staffWith({ pharmacypurchase: { view: true, manage: true } });
  await setStockPurchase({ user: tampered, params: { id: "s-1" }, body: { purchasePrice: 100 } }, res);
  assert.strictEqual(res.statusCode, 403, "pharmacy.purchase.* has no staff-grantable module row — access.js must refuse this unconditionally");
});

test("setStockPurchase succeeds for the Super Admin", async () => {
  const seed = [{ _id: "s-1", type: "stock", product_id: "p-1", createdBy: "admin-1", purchasePrice: 0 }];
  const { setStockPurchase } = loadStock(seed);
  const res = mockRes();
  await setStockPurchase({ user: superAdmin, params: { id: "s-1" }, body: { purchasePrice: 100 } }, res);
  assert.strictEqual(res.statusCode, 200);
  assert.strictEqual(res.body.stock.purchasePrice, 100);
});

// ---------------- Dispense ----------------

test("createDispense refuses a staff account without pharmacy.dispense.create", async () => {
  const { createDispense } = loadDispense();
  const res = mockRes();
  await createDispense({ user: noPerms, body: { patient_id: "pt-1", items: [] } }, res);
  assert.strictEqual(res.statusCode, 403);
});

test("createDispense succeeds for a staff account holding pharmacy.dispense.create, against a real registered patient", async () => {
  const seed = [
    { _id: "p-1", type: "product", name: "Panadol", packing: 10, createdBy: "admin-1" },
    { _id: "s-1", type: "stock", product_id: "p-1", batchNumber: "B1", regularStock: 5, bonusStock: 0, subQuantity: 0, totalStock: 5, totalPacking: 50, createdBy: "admin-1" },
  ];
  const { createDispense } = loadDispense(seed);
  const res = mockRes();
  const dispenser = staffWith({ pharmacydispense: { create: true } });
  await createDispense({ user: dispenser, body: { patient_id: "pt-1", items: [{ stock_id: "s-1", qty: 1, unit: "pack" }] } }, res);
  assert.strictEqual(res.statusCode, 201, JSON.stringify(res.body));
});

test("createDispense refuses a walk-in — no `patient_id` is ever accepted, registered or otherwise", async () => {
  const { createDispense } = loadDispense();
  const res = mockRes();
  const dispenser = staffWith({ pharmacydispense: { create: true } });
  await createDispense({ user: dispenser, body: { items: [{ stock_id: "s-1", qty: 1, unit: "pack" }] } }, res);
  assert.strictEqual(res.statusCode, 400);
  assert.strictEqual(res.body.field, "patient_id");
});

test("getDispenses refuses a staff account with none of view/create/reports permissions", async () => {
  const { getDispenses } = loadDispense();
  const res = mockRes();
  await getDispenses({ user: noPerms, query: {} }, res);
  assert.strictEqual(res.statusCode, 403);
});

// ---------------- Expenses (pharmacy's own running costs) ----------------

test("pharmacy expenses view/create/edit/delete are each gated independently", async () => {
  const { getExpenses, createExpense, deleteExpense } = loadExpenses();

  // getExpenses's own view check is deliberately broad (view OR create OR edit OR delete — anyone who
  // can touch expenses at all can at least see the list) — only an account with NONE of them is refused.
  const resView = mockRes();
  await getExpenses({ user: noPerms, query: {} }, resView);
  assert.strictEqual(resView.statusCode, 403);

  // create.view alone is not create.create — add still requires its own specific flag.
  const resCreate = mockRes();
  await createExpense({ user: staffWith({ pharmacyexpenses: { view: true } }), body: { amount: 500 } }, resCreate);
  assert.strictEqual(resCreate.statusCode, 403);

  // view + create does not imply delete.
  const resDelete = mockRes();
  await deleteExpense({ user: staffWith({ pharmacyexpenses: { create: true, view: true } }), params: { id: "e-1" } }, resDelete);
  assert.strictEqual(resDelete.statusCode, 403);
});
