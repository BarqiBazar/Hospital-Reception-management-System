/**
 * Reset the LOCAL PouchDB back to the base demo — wipes ALL data (including the massive test dataset)
 * and re-seeds the standard demo (1 super admin + 3 staff + OPDs/categories/tests/locations + 2 patients +
 * 2 doctors + sample transactions).
 *
 * Run with the desktop app STOPPED:  node scripts/reset-to-base.js
 * Note: this recreates the accounts, so log in again afterwards (same credentials as seed-local).
 */
require("dotenv").config();
process.env.COUCH_DB_URI = ""; // local-only
const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const { buildSeed } = require("./build-seed");
const db = require("../db/config");

const nowIso = new Date().toISOString();

const DB_BY_BASE = {
  admin: db.dbAdmin, staff: db.dbStaff, opds: db.dbOpds, visitcategories: db.dbVisitCategories,
  labtests: db.dbLabTests, locations: db.dbLocations, doctor: db.dbDoctors, patients: db.dbPatients,
  patients_id: db.dbPatientsId, settings: db.dbSettings, transactions: db.dbTransactions, transactions_ref: db.dbTransactionsRef,
  procedures: db.dbProcedures, expenses: db.dbExpenses, expensecategories: db.dbExpenseCategories, appointments: db.dbAppointments,
};

// Every data DB gets wiped (design docs are preserved).
const WIPE = [
  db.dbAdmin, db.dbStaff, db.dbDoctors, db.dbPatients, db.dbPatientsId, db.dbSettings,
  db.dbTransactions, db.dbTransactionsRef, db.dbOpds, db.dbVisitCategories, db.dbLabTests,
  db.dbProcedures, db.dbLocations, db.dbClosings, db.dbAppointments, db.dbExpenses, db.dbExpenseCategories,
];

const wipe = async (pouch) => {
  const all = await pouch.allDocs();
  // Laboratory (LMS) documents (`lms:*` in the labtests database) are never wiped by this script.
  const dels = all.rows.filter((r) => !r.id.startsWith("_design") && !r.id.startsWith("lms:")).map((r) => ({ _id: r.id, _rev: r.value.rev, _deleted: true }));
  if (dels.length) await pouch.bulkDocs(dels);
  return dels.length;
};

const upsert = async (pouch, doc) => {
  try { const ex = await pouch.get(doc._id); doc._rev = ex._rev; }
  catch (e) { if (e.status !== 404 && e.statusCode !== 404) throw e; }
  await pouch.put(doc);
};

(async () => {
  try {
    let removed = 0;
    for (const p of WIPE) removed += await wipe(p);

    const { records, locCount } = await buildSeed((pw) => bcrypt.hash(pw, 10), uuid, nowIso);
    for (const { base, doc } of records) {
      const pouch = DB_BY_BASE[base];
      if (pouch) await upsert(pouch, doc);
    }

    console.log(`RESET OK — wiped ${removed} docs, restored base demo (${records.length} records, ${locCount} locations).`);
    console.log("Log in again: admin@hospital.test / Admin@123");
    process.exit(0);
  } catch (err) {
    console.error("RESET FAILED:", err.message);
    console.error(err);
    process.exit(1);
  }
})();
