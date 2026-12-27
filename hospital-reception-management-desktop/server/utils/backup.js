/**
 * Automated backups for the HRMS core databases.
 *
 * - buildBackup()          : snapshot every core DB into one JSON object (same shape as manual backup).
 * - writeFileBackup(dir?)  : write a timestamped snapshot to the backup folder, prune to `keep` newest.
 * - startBackupScheduler() : run one shortly after start, then every `intervalHours`.
 * - config lives in a WRITABLE app-data file so the folder can point at a network share / USB
 *   (off-machine) and survives packaged/read-only app installs.
 *
 * selectExpired() is a pure helper (exported for tests).
 */
const fs = require("fs");
const path = require("path");
const { logError, logInfo } = require("./logger");
const { appDataBase, ensureDir } = require("./paths");
const { withoutLmDocs } = require("../lm/database/exclusions");

// Lazy so that merely requiring this module (e.g. in unit tests) does NOT open the PouchDB
// databases — opening them would clash with the running server's single-writer lock.
let _coreDbs = null;
const getCoreDbs = () => {
  if (_coreDbs) return _coreDbs;
  const db = require("../db/config");
  _coreDbs = {
    staff: db.dbStaff, admin: db.dbAdmin, appointments: db.dbAppointments,
    patients: db.dbPatients, patients_id: db.dbPatientsId, settings: db.dbSettings,
    transactions: db.dbTransactions, transactions_ref: db.dbTransactionsRef,
    expenses: db.dbExpenses, expensecategories: db.dbExpenseCategories, doctor: db.dbDoctors,
    opds: db.dbOpds, visitcategories: db.dbVisitCategories, labtests: db.dbLabTests,
    locations: db.dbLocations, closings: db.dbClosings,
    // The Pharmacy module's own db (categories/medicines/suppliers/stock/dispense/refund/stockhistory,
    // all type-tagged in one db) — added here because, unlike Laboratory, it has no separate backup
    // cycle of its own and was otherwise never captured by any backup at all.
    pharmacy: db.dbPharmacy,
  };
  return _coreDbs;
};

let appVersion = "1.0.0";
try { appVersion = require("../package.json").version || appVersion; } catch (e) { /* ignore */ }

const CONFIG_FILE = path.join(appDataBase, "backup-config.json");
const STATUS_FILE = path.join(appDataBase, "backup-status.json");
const DEFAULT_DIR = path.join(appDataBase, "backups");

const DEFAULTS = { enabled: true, dir: DEFAULT_DIR, intervalHours: 24, keep: 14 };

const readJson = (file, fallback) => {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, "utf8")) }; }
  catch (e) { return { ...fallback }; }
};
const writeJson = (file, obj) => { try { fs.writeFileSync(file, JSON.stringify(obj, null, 2)); return true; } catch (e) { return false; } };

const getConfig = () => {
  const c = readJson(CONFIG_FILE, DEFAULTS);
  c.intervalHours = Math.max(1, Number(c.intervalHours) || DEFAULTS.intervalHours);
  c.keep = Math.max(1, Number(c.keep) || DEFAULTS.keep);
  c.dir = (c.dir || DEFAULTS.dir).toString();
  c.enabled = !!c.enabled;
  return c;
};
const setConfig = (patch) => {
  const next = { ...getConfig(), ...(patch || {}) };
  next.intervalHours = Math.max(1, Number(next.intervalHours) || DEFAULTS.intervalHours);
  next.keep = Math.max(1, Number(next.keep) || DEFAULTS.keep);
  writeJson(CONFIG_FILE, next);
  return next;
};
const getStatus = () => readJson(STATUS_FILE, { lastBackupAt: null, lastBackupFile: null, lastBackupBytes: 0, lastError: null });
const setStatus = (patch) => { const s = { ...getStatus(), ...patch }; writeJson(STATUS_FILE, s); return s; };

/** Pure: given filenames newest-first and a keep count, return the ones to delete (oldest beyond keep). */
const selectExpired = (namesNewestFirst, keep) => (namesNewestFirst || []).slice(Math.max(1, keep));

async function buildBackup() {
  const data = {};
  for (const [name, d] of Object.entries(getCoreDbs())) {
    const result = await d.allDocs({ include_docs: true });
    // Laboratory (LM) documents are NOT part of the HMS backup: they have their own backup with an integrity
    // check and restore test (server/lm/backup), and an HMS restore must never be able to overwrite them.
    data[name] = withoutLmDocs(result.rows.map((r) => r.doc).filter((doc) => doc && !String(doc._id).startsWith("_design/")));
  }
  return { type: "hrms-backup", appVersion, createdAt: new Date().toISOString(), data };
}

const BACKUP_RE = /^hrms-backup-.*\.json$/;

async function writeFileBackup(dirOverride) {
  const cfg = getConfig();
  const dir = (dirOverride || cfg.dir).toString();
  if (!ensureDir(dir)) throw new Error(`Backup folder is not writable: ${dir}`);

  const snapshot = await buildBackup();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `hrms-backup-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(snapshot));

  // Retention: keep the newest N, delete the rest.
  try {
    const names = fs.readdirSync(dir).filter((f) => BACKUP_RE.test(f)).sort().reverse();
    for (const name of selectExpired(names, cfg.keep)) {
      try { fs.unlinkSync(path.join(dir, name)); } catch (e) { /* ignore */ }
    }
  } catch (e) { /* ignore prune errors */ }

  const bytes = fs.statSync(file).size;
  logInfo(`[Backup] Wrote ${file} (${bytes} bytes).`);
  return setStatus({ lastBackupAt: new Date().toISOString(), lastBackupFile: file, lastBackupBytes: bytes, lastError: null });
}

function listBackups() {
  const cfg = getConfig();
  try {
    return fs.readdirSync(cfg.dir)
      .filter((f) => BACKUP_RE.test(f))
      .map((f) => { const st = fs.statSync(path.join(cfg.dir, f)); return { file: f, bytes: st.size, at: st.mtime.toISOString() }; })
      .sort((a, b) => (a.at < b.at ? 1 : -1));
  } catch (e) { return []; }
}

let timer = null;
function stopBackupScheduler() { if (timer) { clearInterval(timer); timer = null; } }
function startBackupScheduler() {
  stopBackupScheduler();
  const cfg = getConfig();
  if (!cfg.enabled) { logInfo("[Backup] Scheduled backups are disabled."); return; }
  const run = () => writeFileBackup().catch((e) => { setStatus({ lastError: e.message }); logError("[Backup] Scheduled backup failed: ", e.message); });
  setTimeout(run, 15000); // first run ~15s after start
  timer = setInterval(run, cfg.intervalHours * 3600 * 1000);
  if (timer.unref) timer.unref();
  logInfo(`[Backup] Scheduler on: every ${cfg.intervalHours}h -> ${cfg.dir} (keep ${cfg.keep}).`);
}

module.exports = {
  buildBackup, writeFileBackup, listBackups,
  getConfig, setConfig, getStatus,
  startBackupScheduler, stopBackupScheduler,
  selectExpired,
};
