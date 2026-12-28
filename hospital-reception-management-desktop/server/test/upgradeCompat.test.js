/**
 * AN EXISTING HOSPITAL MUST SURVIVE AN UPDATE.
 *
 * Every hospital already running this system has data written by an older build, and nobody is going
 * to migrate it by hand. The failures that matter here are silent ones: a category that quietly stops
 * matching, a special price that detaches from its test, a private hospital whose consultation fee
 * disappears the first time somebody saves the fee table. None of them raise an error — the desk simply
 * starts charging the wrong amount.
 *
 * So the compatibility rules are asserted here rather than remembered, and they run before every
 * installer is built.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const {
  normalizePatientTypes, resolvePatientTypeName, withItemIds, itemKey, ruleForItem, ruleFor,
} = require("../utils/patientBilling");
const { accountantPermissionUpgrade, ACCOUNTANT_PERMS_MIGRATION, receptionistLabReportsUpgrade, RECEPTIONIST_LABREPORTS_MIGRATION } = require("../utils/bootstrap");

/* ─────────────────────────── categories written by older builds ─────────────────────────── */

test("a legacy \"Service Card\" category folds into Government Employee", () => {
  // The card moved onto the government-employee category; a holder IS a government employee.
  const types = normalizePatientTypes([
    { name: "Civil" },
    { name: "Service Card", requiresCard: true, cardLabel: "Service Card No." },
  ]);
  const names = types.map((t) => t.name);
  assert.ok(names.includes("Government Employee"), `expected Government Employee, got ${names.join(", ")}`);
  assert.ok(!names.includes("Service Card"));
});

test("the folded category keeps the card requirement and its label", () => {
  const gov = normalizePatientTypes([
    { name: "Service Card", requiresCard: true, cardLabel: "Service Card No." },
  ]).find((t) => /^gov/i.test(t.name));
  assert.equal(gov.requiresCard, true);
  assert.equal(gov.cardLabel, "Service Card No.");
});

test("a legacy Service Card's BILLING is inherited, not reset to defaults", () => {
  // Losing this silently re-charges a category the hospital had made free.
  const types = normalizePatientTypes([
    { name: "Government Employee" },
    { name: "Service Card", requiresCard: true, billing: { laboratory: { mode: "free", value: 0, method: "cash" } } },
  ]);
  const gov = types.find((t) => /^gov/i.test(t.name));
  assert.equal(ruleFor(gov, "laboratory").mode, "free");
});

test("the retired \"Free\" pseudo-category is dropped", () => {
  const names = normalizePatientTypes([{ name: "Civil" }, { name: "Free" }]).map((t) => t.name);
  assert.deepEqual(names, ["Civil"]);
});

test("a patient registered under a retired category still resolves", () => {
  const types = normalizePatientTypes([{ name: "Civil" }, { name: "Government Employee", requiresCard: true }]);
  // Their doc still says "Service Card" — it must map, not strand them.
  assert.equal(resolvePatientTypeName(types, "Service Card"), "Government Employee");
  // Case differences from older data must not matter.
  assert.equal(resolvePatientTypeName(types, "civil"), "Civil");
  // A category that no longer exists resolves to "" so the desk falls back to the default.
  assert.equal(resolvePatientTypeName(types, "Free"), "");
});

test("a category saved with NO billing matrix still prices", () => {
  // Categories predate the per-service matrix; reading one must not throw or return undefined.
  const [t] = normalizePatientTypes([{ name: "Civil" }]);
  for (const svc of ["general", "specialist", "laboratory"]) {
    const r = ruleFor(t, svc);
    assert.ok(r && typeof r.mode === "string", `${svc} produced no usable rule`);
  }
});

/* ─────────────────────────── catalogue items without stable ids ─────────────────────────── */

test("catalogue items saved before ids existed get one", () => {
  const items = withItemIds([{ name: "X-Ray Chest", price: 600 }]);
  assert.ok(items[0].id, "no id assigned — renaming would detach every category price");
});

test("an existing id is never rewritten", () => {
  // Rewriting one would detach every category price pointing at it.
  const items = withItemIds([{ id: "i-keep-me", name: "Renamed Test", price: 100 }]);
  assert.equal(items[0].id, "i-keep-me");
});

test("a special price stored under the item's NAME still applies after ids arrive", () => {
  // Older data keyed exceptions by name. The lookup must still find them.
  const [type] = normalizePatientTypes([{
    name: "Health Card",
    billing: { laboratory: { mode: "charge", method: "health_card", items: { "X-Ray Chest": { mode: "fixed", value: 300, method: "cash" } } } },
  }]);
  const item = withItemIds([{ name: "X-Ray Chest", price: 600 }])[0];
  const rule = ruleForItem(type, "laboratory", item);
  assert.equal(rule.mode, "fixed");
  assert.equal(rule.value, 300, "the legacy name-keyed special price stopped applying");
});

test("itemKey prefers the stable id but falls back to the name", () => {
  assert.equal(itemKey({ id: "i-abc", name: "CBC" }), "i-abc");
  assert.ok(itemKey({ name: "CBC" }).length > 0);
});

/* ─────────────────────────── the accountant permission upgrade ─────────────────────────── */

test("an accountant from an older build is granted the two new screens", () => {
  const next = accountantPermissionUpgrade({ staffRole: "accountant", permissions: { dashboard: { view: true } } });
  assert.ok(next);
  assert.equal(next.permissions.healthcard.view, true);
  assert.equal(next.permissions.patientflow.view, true);
  assert.equal(next.permissions.dashboard.view, true, "existing permissions must be kept");
});

test("the upgrade does NOT hand over user management", () => {
  // The whole reason patient flow stopped borrowing "staff.view".
  const next = accountantPermissionUpgrade({ staffRole: "accountant", permissions: {} });
  assert.ok(!next.permissions.staff, "an accountant must not gain staff.view");
});

test("it runs ONCE — a revoked permission is not re-granted on the next boot", () => {
  // The failure this prevents: an admin revokes Health Card, and every restart puts it back.
  const first = accountantPermissionUpgrade({ staffRole: "accountant", permissions: {} });
  assert.ok(first.permissionMigrations.includes(ACCOUNTANT_PERMS_MIGRATION));

  const revoked = { ...first, permissions: { ...first.permissions, healthcard: { view: false, create: false } } };
  assert.equal(accountantPermissionUpgrade(revoked), null, "the admin's revocation was overturned");
});

test("non-accountants are never touched", () => {
  assert.equal(accountantPermissionUpgrade({ staffRole: "receptionist", permissions: {} }), null);
  assert.equal(accountantPermissionUpgrade({ staffRole: "admin", permissions: {} }), null);
  assert.equal(accountantPermissionUpgrade(null), null);
});

test("an account with no permissions object at all is handled", () => {
  const next = accountantPermissionUpgrade({ staffRole: "accountant" });
  assert.equal(next.permissions.healthcard.view, true);
});

/* ─────────────────── saving fees must not wipe the rest of the settings ─────────────────── */

const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * THE ONE THAT WOULD COST A HOSPITAL MONEY.
 *
 * Hospital Setup no longer writes the hospital type — that moved to System Config. So the fee save has
 * to MERGE into the settings document. If it ever replaced it, every private hospital would silently
 * lose its consultation and registration fees the first time anyone edited a price, and every desk
 * would start charging zero.
 */
const loadSettings = (doc) => {
  const dbSettings = new FakeDb({
    "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })),
  }).seed([doc]);
  mockDbConfig({ dbSettings, dbAppointments: new FakeDb(), dbStaff: new FakeDb() });
  return { dbSettings, controller: freshRequire("controllers/settings.controller") };
};

const LEGACY_SETTINGS = {
  _id: "settings-main", createdBy: "superadmin",
  clinicName: "District Headquarter Hospital",
  hospitalType: "private", consultationFee: 500, registrationFee: 100,
  receiptHeaderLine: "Government of AJK - Health Department",
  receiptFooter: "Get well soon", closingTime: "17:30", slipLogos: true,
  opdFee: 20,
  specialtyTypes: [{ name: "Legacy Specialist", fee: 250 }],
  labTests: [{ name: "Legacy Test", price: 150 }],
  patientTypes: [{ name: "Civil" }],
};

test("saving the fee table preserves a private hospital's consultation & registration fees", async () => {
  const { dbSettings, controller } = loadSettings(LEGACY_SETTINGS);
  const res = mockRes();
  await controller.updateFeeConfig({
    user: { role: "admin", _id: "superadmin" },
    body: { opdFee: 25, specialtyTypes: [{ name: "Legacy Specialist", fee: 300 }], labTests: [], patientTypes: [{ name: "Civil" }] },
  }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  const after = dbSettings.docs.get("settings-main");
  assert.equal(after.hospitalType, "private", "hospital type was lost");
  assert.equal(after.consultationFee, 500, "consultation fee was lost — every visit would bill zero");
  assert.equal(after.registrationFee, 100, "registration fee was lost");
  assert.equal(after.opdFee, 25, "the edit itself must still apply");
});

test("saving the fee table preserves print settings and the closing time", async () => {
  const { dbSettings, controller } = loadSettings(LEGACY_SETTINGS);
  await controller.updateFeeConfig({
    user: { role: "admin", _id: "superadmin" },
    body: { opdFee: 30, specialtyTypes: [], labTests: [], patientTypes: [{ name: "Civil" }] },
  }, mockRes());

  const after = dbSettings.docs.get("settings-main");
  assert.equal(after.receiptHeaderLine, "Government of AJK - Health Department");
  assert.equal(after.receiptFooter, "Get well soon");
  assert.equal(after.closingTime, "17:30");
  assert.equal(after.clinicName, "District Headquarter Hospital");
});

test("a fee save back-fills item ids on a legacy catalogue", async () => {
  const { dbSettings, controller } = loadSettings(LEGACY_SETTINGS);
  await controller.updateFeeConfig({
    user: { role: "admin", _id: "superadmin" },
    body: {
      opdFee: 20,
      specialtyTypes: [{ name: "Legacy Specialist", fee: 250 }],
      labTests: [{ name: "Legacy Test", price: 150 }],
      patientTypes: [{ name: "Civil" }],
    },
  }, mockRes());

  const after = dbSettings.docs.get("settings-main");
  assert.ok(after.specialtyTypes[0].id, "specialty got no id");
  assert.ok(after.labTests[0].id, "lab test got no id");
});

test("print policy: per-desk slip formats save, clamp to the whitelist, and survive a fee-config save", async () => {
  const { dbSettings, controller } = loadSettings({ ...LEGACY_SETTINGS });
  const admin = { role: "admin", _id: "superadmin" };

  // Save a policy with one bad value — it must clamp to thermal, never an unprintable format.
  let res = mockRes();
  await controller.updatePrintSettings({
    user: admin,
    body: { printPolicy: { desks: { general: "a5", emergency: "thermal", specialist: "A4", laboratory: "banana" }, allowDeskOverride: true } },
  }, res);
  assert.equal(res.statusCode, 200);
  let saved = dbSettings.all().find((d) => d._id === "settings-main");
  assert.deepEqual(saved.printPolicy.desks, { general: "a5", emergency: "thermal", specialist: "a4", laboratory: "thermal" });
  assert.equal(saved.printPolicy.allowDeskOverride, true);

  // A receptionist may NOT set the policy.
  res = mockRes();
  await controller.updatePrintSettings({ user: { role: "staff", staffRole: "receptionist", _id: "r", adminId: "superadmin" }, body: { printPolicy: {} } }, res);
  assert.equal(res.statusCode, 403);

  // An unrelated fee-config save must PRESERVE the policy (doc mutated in place, not rebuilt).
  res = mockRes();
  await controller.updateFeeConfig({ user: admin, body: { opdFee: 30 } }, res);
  saved = dbSettings.all().find((d) => d._id === "settings-main");
  assert.equal(saved.opdFee, 30);
  assert.deepEqual(saved.printPolicy.desks.general, "a5", "policy must survive other settings saves");
});

/* ─────────────── receptionists see laboratory reports by default (view only) ─────────────── */

test("an existing receptionist is granted labreports.view ONCE, keeping every other permission, and never labreports.edit", () => {
  const before = { staffRole: "receptionist", permissions: { feecollection: { create: true, view: true }, patients: { view: true } } };
  const next = receptionistLabReportsUpgrade(before);
  assert.deepEqual(next.permissions.labreports, { view: true });
  assert.equal(next.permissions.labreports.edit, undefined, "confirming receipt is never granted by the upgrade");
  assert.deepEqual(next.permissions.feecollection, before.permissions.feecollection);
  assert.ok(next.permissionMigrations.includes(RECEPTIONIST_LABREPORTS_MIGRATION));
  assert.equal(before.permissions.labreports, undefined, "the stored account is not mutated");
});

test("the receptionist upgrade does not overturn the Super Admin's decision, and touches nobody else", () => {
  const first = receptionistLabReportsUpgrade({ staffRole: "receptionist", permissions: {} });
  const revoked = { ...first, permissions: { ...first.permissions, labreports: { view: false } } };
  assert.equal(receptionistLabReportsUpgrade(revoked), null, "removing the permission later is respected");
  for (const staffRole of ["lab_technician", "accountant", "admin", undefined]) assert.equal(receptionistLabReportsUpgrade({ staffRole, permissions: {} }), null, String(staffRole));
  assert.equal(receptionistLabReportsUpgrade(null), null);
  const keepsEdit = receptionistLabReportsUpgrade({ staffRole: "receptionist", permissions: { labreports: { edit: true } } });
  assert.deepEqual(keepsEdit.permissions.labreports, { edit: true, view: true }, "an existing edit flag is kept as it was");
});

test("new installs seed the reception desks with labreports.view and not labreports.edit", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../scripts/build-base.js"), "utf8");
  assert.match(src, /labreports: { view: true }/);
  assert.doesNotMatch(src, /labreports: {[^}]*edit/);
});
