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
const { createSyncScheduler, settingsFromEnv } = require("./syncScheduler");
const { createConnectivityWatcher } = require("./connectivityWatcher");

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

// Namespace for HRMS databases on a (possibly shared) CouchDB — keeps HRMS data
// isolated from the clinic app, which syncs to the un-prefixed database names.
const DB_PREFIX = "hrms_";

// Local database root (isolated from the clinic app); each environment gets a subfolder under it.
let dbRoot;
if (process.platform === "win32") {
  dbRoot = path.join(process.env.APPDATA, "hospital-reception-management-system", "server", "databases");
} else {
  const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  dbRoot = path.join(xdgDataHome, "hospital-reception-management-system", "server", "databases");
}

// ----- Environment resolution + AUTO-SELECT of the populated store ----------------------------
// RAW_ENV is what configuration asks for: the System-screen override, else HMS_ENV in .env, else
// production. A NEW build installed over an OLD one must open the OLD data, not an empty store —
// which is exactly what happened when the old data sat under a different environment folder than
// the one the new build defaults to. So we AUTO-SELECT: if the operator has not explicitly chosen
// an environment and no CouchDB sync is configured (the plain standalone upgrade), and the
// configured env's folder is empty while the OTHER standard env already holds data, we adopt the
// populated one. The existing data takes priority; a fresh sync-configured client (meant to start
// empty and fill from CouchDB) and any explicit choice are always respected.
const RAW_ENV = (envConfig.getOverride() || process.env.HMS_ENV || "production").trim().toLowerCase();
const HAS_OVERRIDE = !!(envConfig.getOverride() || "").trim();
const COUCH_CONFIGURED = /^https?:\/\//i.test((process.env.COUCH_DB_URI_PROD || process.env.COUCH_DB_URI || "").trim());

// A folder is a POPULATED HRMS store if it already holds one of the core databases. PouchDB's
// leveldb adapter stores each database as its own subdirectory, so a simple existence check works.
const CORE_DBS = ["patients", "transactions", "staff", "settings"];
const storeHasData = (dir) => {
  try { return CORE_DBS.some((n) => fs.existsSync(path.join(dir, n))); } catch (e) { return false; }
};

let resolvedEnv = RAW_ENV === "local" ? "local" : "production";
if (!HAS_OVERRIDE && !COUCH_CONFIGURED && !storeHasData(path.join(dbRoot, resolvedEnv))) {
  const other = resolvedEnv === "production" ? "local" : "production";
  if (storeHasData(path.join(dbRoot, other))) {
    console.log(`[DB] '${resolvedEnv}' store is empty but '${other}' already has data — using '${other}' so the existing data is kept.`);
    resolvedEnv = other;
  }
}
const HMS_ENV = resolvedEnv;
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

const appDataPath = path.join(dbRoot, HMS_ENV);

// Ensure the environment's databases directory exists.
if (!fs.existsSync(appDataPath)) {
  fs.mkdirSync(appDataPath, { recursive: true });
}

// Every local database opens with auto_compaction: PouchDB keeps every revision of every doc by
// default, so a hospital's long-running ledger (queue-status updates, handovers, claim stamps all
// rewrite the same docs) grows without bound and reads slow down. Auto-compaction keeps only the
// latest revision on disk. Sync is unaffected — replication checkpoints don't need old revisions.
const opened = [];
const syncHandles = [];
const openLocal = (name) => {
  const db = new pouchDB(path.join(appDataPath, name), { auto_compaction: true });
  opened.push(db);
  return db;
};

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
const dbStaff = openLocal("staff");
const dbAdmin = openLocal("admin");
const dbAppointments = openLocal("appointments");
const dbPatients = openLocal("patients");
const dbPatientsId = openLocal("patients_id");
const dbSettings = openLocal("settings");
const dbTransactions = openLocal("transactions");
const dbTransactionsRef = openLocal("transactions_ref");
const dbExpenses = openLocal("expenses");
const dbExpenseCategories = openLocal("expensecategories");
// Plumbing DBs kept for the not-yet-rewritten transaction/appointment/reports controllers (Phase 4/5).
const dbProducts = openLocal("products");
const dbStock = openLocal("stock");
const dbStockHistory = openLocal("stockHistory");
const dbRefund = openLocal("refund");
const dbRefundRef = openLocal("refundRef");
const dbDoctors = openLocal("doctor")
// Government-hospital configuration DBs (Phase 3): departments, billing categories, lab test catalog.
const dbOpds = openLocal("opds");
const dbVisitCategories = openLocal("visitcategories");
const dbLabTests = openLocal("labtests");
// Laboratory (LM) SHARED CONFIGURATION: categories, tests, result templates (+ their versions), sample types, rejection
// reasons, report/label settings. Contains NO patient data, so unlike `labtests` it IS replicated with the central HMS
// CouchDB (`hrms_labconfig`): every installation of the hospital loads the same catalogue instead of re-entering it.
const dbLabConfig = openLocal("labconfig");
// Laboratory report PDFs, mirrored from the private lms-files folder: one doc per file (lmsfile:<id>) with the PDF as an
// attachment. Replicated to CouchDB (hrms_labfiles) so reports can later be served online (patient email / link access).
const dbLabFiles = openLocal("labfiles");
// OUTBOX of laboratory reports waiting to be delivered to patients through the hospital's report service. LOCAL ONLY: never replicated.
const dbReportOutbox = openLocal("report_outbox");
// Procedure / surgery catalog (name + fee) — reception picks one or types a custom on a procedure visit.
const dbProcedures = openLocal("procedures");
// Location hierarchy reference data (Phase 4): District -> Tehsil -> Union Council -> Village.
const dbLocations = openLocal("locations");
// Saved daily cash closings (accountant day-end reconciliation): one record per day per hospital.
const dbClosings = openLocal("closings");
// Append-only audit trail of sensitive actions (refunds, voids, deletions, corrections).
const dbAudit = openLocal("audit");
// Per-employee cash ledger: an append-only stream of entries (shortfall / excess / settlement /
// adjustment) that produces each receptionist's running outstanding balance across days.
const dbLedger = openLocal("ledger");
// Health Card / card-scheme CLAIMS: one per scheme-funded (or recoverable) visit line, carrying the
// money from "the scheme owes us" through submission, receipt, and — where the patient fronted it
// because their card was inactive — the refund back to that patient.
const dbClaims = openLocal("claims");
// Precomputed DAILY ROLLUP summaries (one doc per day per hospital) — the materialized aggregates that
// let reports/dashboards read O(days) instead of scanning O(transactions). Invalidated on each write.
const dbRollups = openLocal("rollups");
// Ambulance module: vehicles, drivers and trips (the dispatch token), one db for all three — see
// designDocs/ambulance.design.js for how they share it.
const dbAmbulance = openLocal("ambulance");
// Pharmacy module: categories, medicines, suppliers, stock batches (more types added in later
// phases) — one db for all of them, same shape as dbAmbulance. See designDocs/pharmacy.design.js.
const dbPharmacy = openLocal("pharmacy");


/**
 * Register a local database for synchronisation with its remote CouchDB database.
 *
 * Replication runs in scheduled ROUNDS (see ./syncScheduler): at start, then at a random moment 45-60 minutes after the previous
 * round (SYNC_INTERVAL_MINUTES / SYNC_JITTER_PERCENT), and again at once on "Sync now". SYNC_MODE=live keeps the old behaviour (one
 * continuous replication per database) for a LAN server that must mirror changes immediately.
 *
 * @param {Object} localDB - The local PouchDB instance
 * @param {string} remoteDBName - The name of the remote CouchDB database
 */
const syncSettings = settingsFromEnv();
const syncTargets = [];
const syncScheduler = createSyncScheduler({
  targets: () => syncTargets,
  syncOnce: (t, ctx) => new Promise((resolve, reject) => {
    const handle = t.local.sync(t.remote, { retry: false });
    syncHandles.push(handle);
    const done = () => { const i = syncHandles.indexOf(handle); if (i >= 0) syncHandles.splice(i, 1); };
    if (ctx) ctx.cancel = () => { done(); handle.cancel(); };      // used by the scheduler's no-progress watchdog
    handle
      .on("change", (info) => { if (ctx) ctx.progress(); const c = info && info.change ? info.change : {}; syncTracker.onChange(t.name, c.docs_written || 0, c.pending); })
      .on("complete", (r) => { done(); resolve(r); })
      .on("error", (e) => { done(); reject(e); });
  }),
  tracker: syncTracker,
  settings: syncSettings,
  logError,
});

function syncDatabase(localDB, remoteDBName) {
  // Local-only mode: nothing to sync to. The app is fully functional on the local PouchDB.
  if (!SYNC_ENABLED) return;

  try {
    const remoteDB = new pouchDB(`${COUCH_DB_URI}/${DB_PREFIX}${remoteDBName}`, { ajax: { timeout: 60000 } });
    if (syncSettings.mode === "live") {
      syncTracker.setStatus(remoteDBName, "active");
      const handle = localDB.sync(remoteDB, { live: true, retry: true });
      syncHandles.push(handle);
      handle
        .on("change", (info) => {
          const c = info && info.change ? info.change : {};
          syncTracker.onChange(remoteDBName, c.docs_written || 0, c.pending);
        })
        .on("paused", (err) => { syncTracker.setStatus(remoteDBName, err ? "error" : "paused", err && (err.message || `${err}`)); })
        .on("active", () => { syncTracker.setStatus(remoteDBName, "active"); })
        .on("denied", (err) => { syncTracker.setStatus(remoteDBName, "error", err && (err.message || `${err}`)); })
        .on("error", (err) => { syncTracker.setStatus(remoteDBName, "error", err && (err.message || `${err}`)); });
      return;
    }
    syncTracker.setStatus(remoteDBName, "idle");
    syncTargets.push({ name: remoteDBName, local: localDB, remote: remoteDB });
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
// Remote name is snake_case, unlike the local one: CouchDB rejects a database name with capital letters.
syncDatabase(dbStockHistory, "stock_history");
syncDatabase(dbRefund, "refund");
syncDatabase(dbRefundRef, "refund_ref");
syncDatabase(dbDoctors, "doctor")
syncDatabase(dbOpds, "opds");
syncDatabase(dbVisitCategories, "visitcategories");
// `labtests` holds the Laboratory module's patient data (documents `lms:*`). It is now replicated to the
// central CouchDB (`hrms_labtests`) as an off-site copy. Make sure the CouchDB URL uses a trusted, preferably
// HTTPS, endpoint. The LM keeps its own file backup (server/lm/backup), and report PDFs are NOT part of this sync.
syncDatabase(dbLabTests, "labtests");
syncDatabase(dbLabFiles, "labfiles");
// The laboratory CONFIGURATION (no patient data) is the opposite: it is shared. See dbLabConfig above.
syncDatabase(dbLabConfig, "labconfig");
syncDatabase(dbProcedures, "procedures");
syncDatabase(dbLocations, "locations");
syncDatabase(dbClosings, "closings");
syncDatabase(dbLedger, "ledger");
syncDatabase(dbClaims, "claims");
syncDatabase(dbRollups, "rollups");
syncDatabase(dbAudit, "audit");
syncDatabase(dbAmbulance, "ambulance");
syncDatabase(dbPharmacy, "pharmacy");
if (SYNC_ENABLED && syncSettings.mode !== "live") syncScheduler.start();

// The moment the internet/LAN to CouchDB comes back after being down, sync right away instead of
// waiting for the next scheduled round (up to an hour away). The scheduled round stays on as a
// backstop for failures that aren't a connectivity drop.
const connectivityWatcher = createConnectivityWatcher({
  url: COUCH_DB_URI,
  onOnline: () => { console.log("[Sync] connection to CouchDB restored — syncing now"); syncScheduler.syncNow(); },
  logError,
});
if (SYNC_ENABLED && syncSettings.mode !== "live") connectivityWatcher.start();


/** Stop the sync and close every database (shutdown). Gives up after `timeoutMs`: quitting must never hang. */
async function closeDatabases({ timeoutMs = 8000 } = {}) {
  try { syncScheduler.stop(); } catch (e) { /* nothing to stop */ }
  try { connectivityWatcher.stop(); } catch (e) { /* nothing to stop */ }
  for (const handle of syncHandles.splice(0)) {
    try { handle.cancel(); } catch (e) { /* already stopped */ }
  }
  let timer;
  const gaveUp = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  await Promise.race([Promise.allSettled(opened.splice(0).map((db) => db.close())), gaveUp]);
  clearTimeout(timer);
}

module.exports = {
  closeDatabases,
  syncNow: () => syncScheduler.syncNow(),
  syncSchedule: () => (SYNC_ENABLED ? (syncSettings.mode === "live" ? { mode: "live" } : syncScheduler.status()) : { mode: "off" }),
  // Environment + resolved sync target (read-only reporting for the System screens).
  HMS_ENV,
  DB_DIR: appDataPath,          // folder holding the local databases (the patient search snapshot is kept beside them)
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
  dbLabConfig,
  dbLabFiles,
  dbReportOutbox,
  dbProcedures,
  dbLocations,
  dbClosings,
  dbLedger,
  dbClaims,
  dbRollups,
  dbAudit,
  dbAmbulance,
  dbPharmacy,
}