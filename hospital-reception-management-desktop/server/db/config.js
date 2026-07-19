/**
 * @module DB/Config
 * @version 1.0.1
 *
 * @description
 * This module configures the database paths and initializes PouchDB instances for various entities.
 * It also includes functionality to synchronize local databases with remote CouchDB instances every 5 minutes.
 */

const path = require("path");
const os = require("os");
const fs = require("fs");
const pouchDB = require("pouchdb");
const { logInfo, logError } = require("../utils/logger");

// CouchDB sync is OPTIONAL. When COUCH_DB_URI is empty/unset the app runs entirely on the local
// PouchDB (no Docker, no CouchDB required) — this is the default, standalone single-machine mode.
// Set COUCH_DB_URI (in server/.env or via the Super Admin → System Config cloud sync) to enable
// LAN/cloud replication; sync then starts automatically with no other code change.
const COUCH_DB_URI = (process.env.COUCH_DB_URI || "").trim();
const SYNC_ENABLED = /^https?:\/\//i.test(COUCH_DB_URI);

// Namespace for HRMS databases on a (possibly shared) CouchDB — keeps HRMS data
// isolated from the clinic app, which syncs to the un-prefixed database names.
const DB_PREFIX = "hrms_";

// Set platform-specific database path (isolated from the clinic app's local databases).
let appDataPath;
if (process.platform === "win32") {
  appDataPath = path.join(process.env.APPDATA, "hospital-reception-management-system", "server", "databases");
} else {
  const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  appDataPath = path.join(xdgDataHome, "hospital-reception-management-system", "server", "databases");
}

// Ensure the databases directory exists
if (!fs.existsSync(appDataPath)) {
  fs.mkdirSync(appDataPath, { recursive: true });
}

// Initialize PouchDB instances for each database
const dbStaff = new pouchDB(path.join(appDataPath, "staff"));
const dbAdmin = new pouchDB(path.join(appDataPath, "admin"));
const dbAppointments = new pouchDB(path.join(appDataPath, "appointments"));
const dbPatients = new pouchDB(path.join(appDataPath, "patients"));
const dbPatientsId = new pouchDB(path.join(appDataPath, "patients_id"));
const dbSettings = new pouchDB(path.join(appDataPath, "settings"));
const dbTransactions = new pouchDB(path.join(appDataPath, "transactions"));
const dbTransactionsRef = new pouchDB(path.join(appDataPath, "transactions_ref"));
const dbExpenses = new pouchDB(path.join(appDataPath, "expenses"));
const dbExpenseCategories = new pouchDB(path.join(appDataPath, "expensecategories"));
// Plumbing DBs kept for the not-yet-rewritten transaction/appointment/reports controllers (Phase 4/5).
const dbProducts = new pouchDB(path.join(appDataPath, "products"));
const dbStock = new pouchDB(path.join(appDataPath, "stock"));
const dbStockHistory = new pouchDB(path.join(appDataPath, "stockHistory"));
const dbRefund = new pouchDB(path.join(appDataPath, "refund"));
const dbRefundRef = new pouchDB(path.join(appDataPath, "refundRef"));
const dbDoctors = new pouchDB(path.join(appDataPath, "doctor"))
// Government-hospital configuration DBs (Phase 3): departments, billing categories, lab test catalog.
const dbOpds = new pouchDB(path.join(appDataPath, "opds"));
const dbVisitCategories = new pouchDB(path.join(appDataPath, "visitcategories"));
const dbLabTests = new pouchDB(path.join(appDataPath, "labtests"));
// Procedure / surgery catalog (name + fee) — reception picks one or types a custom on a procedure visit.
const dbProcedures = new pouchDB(path.join(appDataPath, "procedures"));
// Location hierarchy reference data (Phase 4): District -> Tehsil -> Union Council -> Village.
const dbLocations = new pouchDB(path.join(appDataPath, "locations"));
// Saved daily cash closings (accountant day-end reconciliation): one record per day per hospital.
const dbClosings = new pouchDB(path.join(appDataPath, "closings"));


/**
 * Function to synchronize a local database with a remote CouchDB database.
 *
 * @param {Object} localDB - The local PouchDB instance
 * @param {string} remoteDBName - The name of the remote CouchDB database
 */
function syncDatabase(localDB, remoteDBName) {
  // Local-only mode: nothing to sync to. The app is fully functional on the local PouchDB.
  if (!SYNC_ENABLED) return;

  try {
    const remoteDB = new pouchDB(`${COUCH_DB_URI}/${DB_PREFIX}${remoteDBName}`);

    localDB
      .sync(remoteDB, {
        live: true,
        retry: true,
      })
      .on("change", (info) => {
        console.log(`${remoteDBName} sync change`, info);
      })
      .on("paused", (err) => {
        if (err) {
          console.log("Sync paused due to an error:", err);
        } else {
          console.log("Sync paused: No more changes to sync");
        }
      })
      .on("active", () => {
        console.log(`${remoteDBName} sync active`);
      })
      .on("denied", (err) => {
        console.error(`${remoteDBName} sync denied`, err);
      })
      .on("complete", (info) => {
        console.log(`${remoteDBName} sync complete`, info);
      })
      .on("error", (err) => {
        // A missing/unreachable CouchDB must never break the local-first app; `retry:true`
        // keeps trying in the background, so we just log and carry on.
        console.error(`${remoteDBName} sync error`, err && err.message ? err.message : err);
      });
  } catch (err) {
    console.error(`${remoteDBName} sync could not start:`, err && err.message ? err.message : err);
  }
}

if (SYNC_ENABLED) {
  console.log(`[DB] Local PouchDB + CouchDB sync ENABLED → ${COUCH_DB_URI.replace(/\/\/[^@]*@/, "//***@")}`);
} else {
  console.log("[DB] Running in LOCAL-ONLY mode (local PouchDB, no CouchDB/Docker required). Set COUCH_DB_URI to enable sync.");
}

syncDatabase(dbStaff, "staff");
syncDatabase(dbAdmin, "admin");
syncDatabase(dbAppointments, "appointments");
syncDatabase(dbPatients, "patients");
syncDatabase(dbPatientsId, "patients_id");
syncDatabase(dbSettings, "settings");
syncDatabase(dbTransactions, "transactions");
syncDatabase(dbExpenses, "expenses");
syncDatabase(dbExpenseCategories, "expensecategories");
syncDatabase(dbProducts, "products");
syncDatabase(dbStock, "stock");
syncDatabase(dbStockHistory, "stockHistory");
syncDatabase(dbRefund, "refund");
syncDatabase(dbRefundRef, "refundRef");
syncDatabase(dbDoctors, "doctor")
syncDatabase(dbOpds, "opds");
syncDatabase(dbVisitCategories, "visitcategories");
syncDatabase(dbLabTests, "labtests");
syncDatabase(dbProcedures, "procedures");
syncDatabase(dbLocations, "locations");
syncDatabase(dbClosings, "closings");


module.exports = {
  dbAdmin,
  dbStaff,
  dbAppointments,
  dbProducts,
  dbPatients,
  dbPatientsId,
  dbSettings,
  dbTransactions,
  dbTransactionsRef,
  dbExpenses,
  dbExpenseCategories,
  dbStock,
  dbStockHistory,
  dbRefund,
  dbRefundRef,
  dbDoctors,
  dbOpds,
  dbVisitCategories,
  dbLabTests,
  dbProcedures,
  dbLocations,
  dbClosings,
}