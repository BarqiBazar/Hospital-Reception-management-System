/**
 * First-boot bootstrap. On a FRESH install (the accounts DB has no admin yet) this seeds the base
 * accounts + setup — Super Admin, MS, Accountant, the four reception desks (general / emergency /
 * specialist / laboratory), hospital settings, fee config and OPD desks — straight into the local
 * PouchDB. No demo patients / transactions.
 *
 * Idempotent by design:
 *   - it only runs when NO admin exists locally (an installed/synced machine is left untouched), and
 *   - buildBase() uses DETERMINISTIC document ids, so if two servers ever seed the same empty CouchDB
 *     they converge on the same docs (last-write-wins) instead of creating duplicate accounts.
 *
 * Runs in the SERVER app only (the reception-desk client has no local DB and never calls this).
 */
const bcrypt = require("bcryptjs");
const { v4: uuid } = require("uuid");
const { buildBase } = require("../scripts/build-base");
const { logInfo, logWarning, logError } = require("./logger");

// Base record `base` name -> local PouchDB instance. Only the DBs buildBase writes to are needed.
const dbMap = () => {
  const db = require("../db/config");
  return {
    admin: db.dbAdmin,
    staff: db.dbStaff,
    opds: db.dbOpds,
    settings: db.dbSettings,
    expensecategories: db.dbExpenseCategories,
  };
};

const upsert = async (pouch, doc) => {
  try {
    const existing = await pouch.get(doc._id);
    doc._rev = existing._rev;
  } catch (e) {
    if (e.status !== 404 && e.statusCode !== 404) throw e;
  }
  await pouch.put(doc);
};

/**
 * Write the base accounts + setup into the local PouchDB (unconditionally). Used by both the
 * first-boot seeder and the "reset local database" tool.
 * @returns {Promise<{counts: object}>}
 */
async function seedBase() {
  const MAP = dbMap();
  const nowIso = new Date().toISOString();
  const { records } = await buildBase((pw) => bcrypt.hash(pw, 10), uuid, nowIso);

  const counts = {};
  for (const { base, doc } of records) {
    const pouch = MAP[base];
    if (!pouch) continue;
    await upsert(pouch, doc);
    counts[base] = (counts[base] || 0) + 1;
  }
  return { counts };
}

/**
 * Seed base accounts + setup if (and only if) no admin exists yet.
 * @returns {Promise<{seeded: boolean, reason?: string, counts?: object}>}
 */
async function seedBaseAccountsIfEmpty() {
  const MAP = dbMap();

  // An admin already present = the system is installed (or has synced from CouchDB). Do nothing.
  const existing = await MAP.admin.allDocs({ limit: 25 });
  const hasAdmin = existing.rows.some((r) => !r.id.startsWith("_design/"));
  if (hasAdmin) return { seeded: false, reason: "accounts-exist" };

  const { counts } = await seedBase();

  logWarning("=".repeat(70));
  logWarning("[Bootstrap] Fresh install — seeded base accounts. DEFAULT PASSWORDS in use:");
  logWarning("[Bootstrap]   Super Admin  admin@hospital.test / Admin@123   (login by Email)");
  logWarning("[Bootstrap]   MS           ms / Ms@12345");
  logWarning("[Bootstrap]   Reception    reception_general | reception_emergency | reception_specialist | reception_laboratory  /  Reception@123");
  logWarning("[Bootstrap]   Accountant   accountant / Accounts@123");
  logWarning("[Bootstrap] Change these after first login (account menu -> Change password).");
  logWarning("=".repeat(70));

  return { seeded: true, counts };
}

/**
 * Ensure one OPD desk exists per desk type (general / emergency / specialist / laboratory). Older
 * installs were seeded without a Laboratory desk, which made lab collections fall back to the General
 * OPD record. Idempotent — only adds the desk types that are missing.
 * @returns {Promise<{added: number}>}
 */
async function ensureOpdDesks() {
  const db = require("../db/config");
  const rows = (await db.dbOpds.allDocs({ include_docs: true })).rows
    .map((r) => r.doc).filter((d) => d && !String(d._id).startsWith("_design/"));
  const kinds = new Set(rows.map((o) => o.kind));

  const adminRows = (await db.dbAdmin.allDocs({ include_docs: true, limit: 10 })).rows.map((r) => r.doc).filter(Boolean);
  const adminId = (adminRows.find((d) => d.isSuperAdmin) || adminRows.find((d) => d.role === "admin") || {})._id || "superadmin";
  const nowIso = new Date().toISOString();

  const DEFAULT = [
    { _id: "opd-general", name: "General OPD", kind: "general" },
    { _id: "opd-emergency", name: "Emergency OPD", kind: "emergency" },
    { _id: "opd-specialist", name: "Specialist OPD", kind: "other" },
    { _id: "opd-laboratory", name: "Laboratory", kind: "laboratory" },
  ];
  let added = 0;
  for (const o of DEFAULT) {
    if (kinds.has(o.kind)) continue; // that desk type already exists
    await upsert(db.dbOpds, { ...o, status: "active", createdBy: adminId, createdAt: nowIso });
    added += 1;
  }
  return { added };
}

/**
 * Give existing ACCOUNTANT accounts the two permissions their role gained: Health Card claims and
 * Patient Flow.
 *
 * Changing the seed only helps a hospital installing for the first time — every site already running
 * keeps the account it was created with, so without this the accountant at an existing hospital opens
 * the app after an update and still cannot reach either screen.
 *
 * RUNS ONCE PER ACCOUNT, and that is the important part. An "always add what the role should have"
 * migration re-grants on every boot, so an administrator who deliberately revokes Health Card from one
 * accountant finds it back the next morning, for ever, with no way to make it stick. The account is
 * stamped with `permissionMigrations`, and a stamped account is never touched again — so the upgrade
 * grants the access once and the administrator stays in charge of it afterwards.
 *
 * @returns {Promise<{updated: number}>}
 */
const ACCOUNTANT_PERMS_MIGRATION = "accountant-healthcard-patientflow-v1";

/** Pure decision, so the rule can be tested without a database. Returns null when nothing to do. */
function accountantPermissionUpgrade(staff) {
  if (!staff || staff.staffRole !== "accountant") return null;
  const applied = Array.isArray(staff.permissionMigrations) ? staff.permissionMigrations : [];
  if (applied.includes(ACCOUNTANT_PERMS_MIGRATION)) return null;   // already offered — admin's call now
  const perms = staff.permissions || {};
  return {
    ...staff,
    permissions: {
      ...perms,
      healthcard: { ...(perms.healthcard || {}), create: perms.healthcard?.create ?? true, view: true },
      patientflow: { ...(perms.patientflow || {}), view: true },
    },
    permissionMigrations: [...applied, ACCOUNTANT_PERMS_MIGRATION],
  };
}

async function ensureAccountantPermissions() {
  const db = require("../db/config");
  const rows = (await db.dbStaff.allDocs({ include_docs: true })).rows
    .map((r) => r.doc).filter((d) => d && !String(d._id).startsWith("_design/"));

  let updated = 0;
  for (const staff of rows) {
    const next = accountantPermissionUpgrade(staff);
    if (!next) continue;
    next.updatedAt = new Date().toISOString();
    await db.dbStaff.put(next);
    updated += 1;
  }
  if (updated) {
    logInfo(`[Bootstrap] Granted Health Card + Patient Flow to ${updated} accountant account(s).`);
    // Permissions are baked into the JWT and compared on every request, so these accounts are asked to
    // sign in again — which is exactly how they receive the new access.
    logInfo("[Bootstrap] Those accountants must sign in again to pick up the new permissions.");
  }
  return { updated };
}

// Receptionists must see the laboratory reports of the patients they register without the Super Admin ticking a box
// for every account: a one-time grant of labreports.view (view/download/print only, never "edit"). Like the accountant
// upgrade it is offered ONCE; if the Super Admin later removes it, it is not put back.
const RECEPTIONIST_LABREPORTS_MIGRATION = "receptionist-labreports-view-v1";

/** Pure decision (testable without a database). Returns null when nothing is to be done. */
function receptionistLabReportsUpgrade(staff) {
  if (!staff || staff.staffRole !== "receptionist") return null;
  const applied = Array.isArray(staff.permissionMigrations) ? staff.permissionMigrations : [];
  if (applied.includes(RECEPTIONIST_LABREPORTS_MIGRATION)) return null;
  const perms = staff.permissions || {};
  return {
    ...staff,
    permissions: { ...perms, labreports: { ...(perms.labreports || {}), view: true } },
    permissionMigrations: [...applied, RECEPTIONIST_LABREPORTS_MIGRATION],
  };
}

async function ensureReceptionistLabReports() {
  const db = require("../db/config");
  const rows = (await db.dbStaff.allDocs({ include_docs: true })).rows
    .map((r) => r.doc).filter((d) => d && !String(d._id).startsWith("_design/"));
  let updated = 0;
  for (const staff of rows) {
    const next = receptionistLabReportsUpgrade(staff);
    if (!next) continue;
    next.updatedAt = new Date().toISOString();
    await db.dbStaff.put(next);
    updated += 1;
  }
  if (updated) logInfo(`[Bootstrap] Granted laboratory report viewing to ${updated} receptionist account(s); they sign in again to pick it up.`);
  return { updated };
}

module.exports = {
  seedBaseAccountsIfEmpty, seedBase, ensureOpdDesks, ensureAccountantPermissions,
  accountantPermissionUpgrade, ACCOUNTANT_PERMS_MIGRATION,
  receptionistLabReportsUpgrade, ensureReceptionistLabReports, RECEPTIONIST_LABREPORTS_MIGRATION,
};
