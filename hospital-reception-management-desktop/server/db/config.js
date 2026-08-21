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
const syncTracker = require("../utils/syncTracker");

// ----------------------------------------------------------------------------------------------
// Environment: "local" | "production". Chosen in the System screen (persisted via utils/envConfig)
// which takes precedence over HMS_ENV in server/.env; any other/legacy value falls back to "production".
//   local      -> no CouchDB sync (standalone PouchDB only)
//   production -> syncs to COUCH_DB_URI_PROD
// The environment drives BOTH which CouchDB we sync to AND a separate local data folder, so local and
// production data can never mix on the same machine. A machine never touches production unless it
// explicitly opts in.
// ----------------------------------------------------------------------------------------------
const envConfig = require("../utils/envConfig");
const RAW_ENV = (envConfig.getOverride() || process.env.HMS_ENV || "production").trim().toLowerCase();
const HMS_ENV = RAW_ENV === "local" ? "local" : "production";
const IS_LOCAL = HMS_ENV === "local";

// CouchDB sync is OPTIONAL. In "local" mode (or when no URI resolves) the app runs entirely on the
// local PouchDB — no Docker, no CouchDB required. Resolution precedence for production:
//   1) COUCH_DB_URI_PROD (preferred),
//   2) a legacy single COUCH_DB_URI (back-compat with older .env files).
const COUCH_DB_URI = IS_LOCAL ? "" : (
  process.env.COUCH_DB_URI_PROD ||
  process.env.COUCH_DB_URI ||
  ""
).trim();
const SYNC_ENABLED = /^https?:\/\//i.test(COUCH_DB_URI);

// Namespace for HRMS databases on a (possibly shared) CouchDB — keeps HRMS data
// isolated from the clinic app, which syncs to the un-prefixed database names.
const DB_PREFIX = "hrms_";

// Local database root (isolated from the clinic app), then a per-environment subfolder.
let dbRoot;
if (process.platform === "win32") {
  dbRoot = path.join(process.env.APPDATA, "hospital-reception-management-system", "server", "databases");
} else {
  const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  dbRoot = path.join(xdgDataHome, "hospital-reception-management-system", "server", "databases");
}
const appDataPath = path.join(dbRoot, HMS_ENV);

// Ensure the environment's databases directory exists.
if (!fs.existsSync(appDataPath)) {
  fs.mkdirSync(appDataPath, { recursive: true });
}

// One-time migration, on first boot as PRODUCTION with an empty production folder: this app used to
// default to a separate "test" environment (`databases/test/`), and even earlier builds stored the DBs
// flat in `databases/` with no env subfolder at all. Promote whichever of those already has local data
// so nothing is lost now that Local/Production is the only choice. Runs before any PouchDB is opened,
// so the folders aren't locked.
if (HMS_ENV === "production") {
  try {
    const isEmpty = fs.readdirSync(appDataPath).length === 0;
    if (isEmpty) {
      const legacyTestDir = path.join(dbRoot, "test");
      if (fs.existsSync(legacyTestDir) && fs.statSync(legacyTestDir).isDirectory() && fs.readdirSync(legacyTestDir).length > 0) {
        fs.rmdirSync(appDataPath);
        fs.renameSync(legacyTestDir, appDataPath);
        console.log('[DB] Migrated local data from the legacy "test" environment -> production/');
      } else {
        const LEGACY_DBS = [
          "staff", "admin", "appointments", "patients", "patients_id", "settings", "transactions",
          "transactions_ref", "expenses", "expensecategories", "products", "stock", "stockHistory",
          "refund", "refundRef", "doctor", "opds", "visitcategories", "labtests", "procedures",
          "locations", "closings",
        ];
        for (const name of LEGACY_DBS) {
          const from = path.join(dbRoot, name);
          const to = path.join(appDataPath, name);
          if (fs.existsSync(from) && fs.statSync(from).isDirectory() && !fs.existsSync(to)) {
            fs.renameSync(from, to);
            console.log(`[DB] Migrated legacy database "${name}" -> production/`);
          }
        }
      }
    }
  } catch (e) {
    console.error("[DB] Legacy database migration skipped:", e && e.message ? e.message : e);
  }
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
// Append-only audit trail of sensitive actions (refunds, voids, deletions, corrections).
const dbAudit = new pouchDB(path.join(appDataPath, "audit"));
// Per-employee cash ledger: an append-only stream of entries (shortfall / excess / settlement /
// adjustment) that produces each receptionist's running outstanding balance across days.
const dbLedger = new pouchDB(path.join(appDataPath, "ledger"));
// Health Card / card-scheme CLAIMS: one per scheme-funded (or recoverable) visit line, carrying the
// money from "the scheme owes us" through submission, receipt, and — where the patient fronted it
// because their card was inactive — the refund back to that patient.
const dbClaims = new pouchDB(path.join(appDataPath, "claims"));
// Precomputed DAILY ROLLUP summaries (one doc per day per hospital) — the materialized aggregates that
// let reports/dashboards read O(days) instead of scanning O(transactions). Invalidated on each write.
const dbRollups = new pouchDB(path.join(appDataPath, "rollups"));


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
    syncTracker.setStatus(remoteDBName, "active");

    localDB
      .sync(remoteDB, {
        live: true,
        retry: true,
      })
      .on("change", (info) => {
        // Feed the live tracker: docs written this batch + docs still pending (when reported).
        const c = info && info.change ? info.change : {};
        syncTracker.onChange(remoteDBName, c.docs_written || 0, c.pending);
      })
      .on("paused", (err) => {
        // paused with no error = caught up (nothing left to sync); with error = stalled/retrying.
        syncTracker.setStatus(remoteDBName, err ? "error" : "paused", err && (err.message || `${err}`));
      })
      .on("active", () => {
        syncTracker.setStatus(remoteDBName, "active");
      })
      .on("denied", (err) => {
        syncTracker.setStatus(remoteDBName, "error", err && (err.message || `${err}`));
      })
      .on("error", (err) => {
        // A missing/unreachable CouchDB must never break the local-first app; `retry:true`
        // keeps trying in the background, so we just record it and carry on.
        syncTracker.setStatus(remoteDBName, "error", err && (err.message || `${err}`));
      });
  } catch (err) {
    syncTracker.setStatus(remoteDBName, "error", err && (err.message || `${err}`));
    console.error(`${remoteDBName} sync could not start:`, err && err.message ? err.message : err);
  }
}

// Register the sync target (or "off") with the live tracker so the System → Sync screen can report it.
syncTracker.setTarget(SYNC_ENABLED ? COUCH_DB_URI : "", HMS_ENV);

console.log(`[DB] Environment: ${HMS_ENV.toUpperCase()} (data dir: ${appDataPath})`);
if (SYNC_ENABLED) {
  console.log(`[DB] Local PouchDB + CouchDB sync ENABLED → ${COUCH_DB_URI.replace(/\/\/[^@]*@/, "//***@")}`);
} else {
  console.log("[DB] Running in LOCAL-ONLY mode (local PouchDB, no CouchDB/Docker required). Set COUCH_DB_URI_PROD to enable sync.");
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
syncDatabase(dbLedger, "ledger");
syncDatabase(dbClaims, "claims");
syncDatabase(dbRollups, "rollups");
syncDatabase(dbAudit, "audit");


module.exports = {
  // Environment + resolved sync target (read-only reporting for the System screens).
  HMS_ENV,
  COUCH_DB_URI,
  SYNC_ENABLED,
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
  dbLedger,
  dbClaims,
  dbRollups,
  dbAudit,
}