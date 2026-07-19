/**
 * HRMS demo seed → LOCAL PouchDB (this machine only). No Docker / no CouchDB required.
 * Writes the same demo dataset as seed-demo.js straight into the app's local PouchDB, so a
 * standalone single-machine install has a working super admin + demo data out of the box.
 *
 * Run:  node scripts/seed-local.js
 * (Stop the desktop app first — PouchDB/LevelDB is single-writer.)
 */
require("dotenv").config();
const bcrypt = require("bcryptjs");
const { v4: uuid } = require("uuid");
const { buildSeed } = require("./build-seed");
const db = require("../db/config");

const nowIso = new Date().toISOString();

// base (un-prefixed) DB name -> local PouchDB instance from db/config
const DB_BY_BASE = {
  admin: db.dbAdmin,
  staff: db.dbStaff,
  opds: db.dbOpds,
  visitcategories: db.dbVisitCategories,
  labtests: db.dbLabTests,
  locations: db.dbLocations,
  doctor: db.dbDoctors,
  patients: db.dbPatients,
  patients_id: db.dbPatientsId,
  settings: db.dbSettings,
  transactions: db.dbTransactions,
  transactions_ref: db.dbTransactionsRef,
};

const upsertLocal = async (pouch, doc) => {
  try {
    const existing = await pouch.get(doc._id);
    doc._rev = existing._rev;
  } catch (e) {
    if (e.status !== 404 && e.statusCode !== 404) throw e;
  }
  await pouch.put(doc);
};

(async () => {
  try {
    const { records, locCount } = await buildSeed((pw) => bcrypt.hash(pw, 10), uuid, nowIso);

    for (const { base, doc } of records) {
      const pouch = DB_BY_BASE[base];
      if (!pouch) throw new Error(`No local PouchDB mapped for base "${base}"`);
      await upsertLocal(pouch, doc);
    }

    console.log(`SEED OK (local PouchDB) — 1 super admin, 3 staff (MS/reception/accountant), 4 OPDs, 4 categories, 5 tests, ${locCount} locations, 2 doctors, 2 patients, 4 transactions.`);
    console.log("Login: admin@hospital.test / Admin@123 (Super Admin, Email). No Docker needed.");
    process.exit(0);
  } catch (err) {
    console.error("LOCAL SEED FAILED:", err.message);
    process.exit(1);
  }
})();
