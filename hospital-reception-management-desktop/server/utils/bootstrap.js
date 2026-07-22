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

module.exports = { seedBaseAccountsIfEmpty, seedBase, ensureOpdDesks };
