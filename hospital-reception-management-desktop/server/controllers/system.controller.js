const path = require("path");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const bcrypt = require("bcryptjs");
const {
  dbStaff, dbAdmin, dbAppointments, dbPatients, dbPatientsId, dbSettings,
  dbTransactions, dbTransactionsRef, dbExpenses, dbExpenseCategories, dbDoctors,
  dbOpds, dbVisitCategories, dbLabTests, dbLocations, dbClosings, dbPharmacy,
  HMS_ENV, COUCH_DB_URI, SYNC_ENABLED,
} = require("../db/config");
const { logError } = require("../utils/logger");
const systemState = require("../utils/systemState");
const backup = require("../utils/backup");
const syncTracker = require("../utils/syncTracker");
const envConfig = require("../utils/envConfig");
const bootstrap = require("../utils/bootstrap");
// Laboratory (LM) documents live in the `labtests` database but are handled by the LM module's own backup,
// restore and protection. These HMS tools must never export, overwrite, push or wipe them.
const { withoutLmDocs, isLmDocId, cloudPushOptions } = require("../lm/database/exclusions");

// System administration (Super Admin surface, Phase 11). Backup/restore covers the HRMS core
// data databases (the legacy pharmacy plumbing DBs are intentionally excluded — Phase 10b removes them;
// `pharmacy` below is the NEW Pharmacy module's own db, unrelated to that legacy plumbing).
const CORE_DBS = {
  staff: dbStaff,
  admin: dbAdmin,
  appointments: dbAppointments,
  patients: dbPatients,
  patients_id: dbPatientsId,
  settings: dbSettings,
  transactions: dbTransactions,
  transactions_ref: dbTransactionsRef,
  expenses: dbExpenses,
  expensecategories: dbExpenseCategories,
  doctor: dbDoctors,
  opds: dbOpds,
  visitcategories: dbVisitCategories,
  labtests: dbLabTests,
  locations: dbLocations,
  closings: dbClosings,
  pharmacy: dbPharmacy,
};

let appVersion = "1.0.0";
try {
  appVersion = require("../package.json").version || appVersion;
} catch (e) { /* ignore */ }

// Only the admin (or, later, super_admin) may use these.
const isPrivileged = (req) => req.user?.role === "admin" || req.user?.role === "super_admin";

const getSystemInfo = async (req, res) => {
  try {
    if (!isPrivileged(req)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    const counts = {};
    for (const [name, db] of Object.entries(CORE_DBS)) {
      try {
        const info = await db.info();
        counts[name] = info.doc_count;
      } catch (e) {
        counts[name] = null;
      }
    }
    res.status(200).json({
      appVersion,
      appEnv: HMS_ENV,
      serverTime: new Date().toISOString(),
      dbPrefix: "hrms_",
      couchConfigured: !!process.env.COUCH_DB_URI,
      databases: Object.keys(CORE_DBS),
      counts,
      serverIps: systemState.getServerIps(),
      serverPort: process.env.PORT || 8100,
      cloudSyncConfigured: !!systemState.getCloudUrl(),
    });
  } catch (err) {
    logError("SYSTEM CONTROLLER - INFO: ", err.message);
    res.status(500).json({ message: "Error reading system info", error: err.message });
  }
};

// Go-Live readiness — live checks of the production-prep items an admin must clear before deployment.
// Read-only. Each check: { key, label, status: "ok"|"warn"|"fail", detail, fix }.
const getReadiness = async (req, res) => {
  try {
    if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
    const checks = [];
    const add = (key, label, status, detail, fix) => checks.push({ key, label, status, detail, fix: fix || "" });

    // 1) Super Admin default password
    try {
      const r = await dbAdmin.query("admin/byEmail", { key: "admin@hospital.test", include_docs: true });
      const admin = r.rows[0]?.doc;
      if (admin?.password) {
        const isDef = await bcrypt.compare("Admin@123", admin.password);
        add("superpw", "Super Admin password changed", isDef ? "fail" : "ok",
          isDef ? "Still using the default Admin@123." : "Changed from the default.", "Account menu → Change password");
      } else {
        add("superpw", "Super Admin password", "ok", "Custom Super Admin (default account not present).");
      }
    } catch (e) { add("superpw", "Super Admin password", "warn", "Could not verify."); }

    // 3) Staff default passwords
    try {
      const staff = (await dbStaff.allDocs({ include_docs: true })).rows.map((x) => x.doc).filter((d) => d && !String(d._id).startsWith("_design/"));
      const DEFAULTS = ["Ms@12345", "Reception@123", "Accounts@123"];
      let count = 0;
      for (const s of staff) {
        if (!s.password) continue;
        for (const pw of DEFAULTS) { if (await bcrypt.compare(pw, s.password)) { count++; break; } }
      }
      add("staffpw", "Staff passwords changed", count > 0 ? "warn" : "ok",
        count > 0 ? `${count} account(s) still use a default password.` : "No staff on a default password.",
        "User Management → reset each account's password");
    } catch (e) { add("staffpw", "Staff passwords", "warn", "Could not verify."); }

    // 4) Environment
    add("env", "Running in Production", HMS_ENV === "production" ? "ok" : "warn",
      `Currently running as ${HMS_ENV}.`, "System → Server & Sync → select Production");

    // 5) Off-machine sync (CouchDB) configured + reachable
    if (!SYNC_ENABLED) {
      add("sync", "Off-machine backup (CouchDB sync)", "warn", "Not configured — data lives only on this machine.", "Configure a CouchDB target for this environment");
    } else {
      const ping = await pingUrl(COUCH_DB_URI);
      add("sync", "Off-machine backup (CouchDB sync)", ping.ok ? "ok" : "fail",
        ping.ok ? "Sync target is reachable." : `Sync target is unreachable (${ping.error || ping.status || "no response"}).`,
        "Open the port / TLS on the sync server");
    }

    // 6) Hospital identity
    try {
      const settings = (await dbSettings.allDocs({ include_docs: true })).rows.map((x) => x.doc).find((d) => d && !String(d._id).startsWith("_design/"));
      const hasName = !!(settings?.clinicName || "").trim();
      const hasLogo = !!(settings?.logo || "").trim();
      add("identity", "Hospital identity set", hasName && hasLogo ? "ok" : "warn",
        `${hasName ? "Name set" : "Name missing"}, ${hasLogo ? "logo set" : "logo missing"}.`,
        "Hospital Setup → identity & branding");
    } catch (e) { add("identity", "Hospital identity set", "warn", "Could not verify."); }

    // 7) Laboratory (LM) backup: records + PDF files, integrity check and restore test
    try {
      const lm = require("../lm").getServices();
      if (lm) {
        const o = lm.backup.getOverview();
        const failed = (o.status.lastVerify && !o.status.lastVerify.ok) || (o.status.lastRestoreTest && !o.status.lastRestoreTest.ok);
        add("lmsbackup", "Laboratory (LM) backup", o.healthy ? "ok" : failed ? "fail" : "warn",
          o.healthy ? `Last backup ${o.status.lastBackupAt}; restore test passed.` : o.warnings.join(" "),
          "Laboratory -> Backup status (or System -> backup folder)");
      }
    } catch (e) { add("lmsbackup", "Laboratory (LM) backup", "warn", "Could not verify."); }

    const fails = checks.filter((c) => c.status === "fail").length;
    const warns = checks.filter((c) => c.status === "warn").length;
    res.status(200).json({ env: HMS_ENV, ready: fails === 0 && warns === 0, fails, warns, checks });
  } catch (err) {
    logError("SYSTEM CONTROLLER - READINESS: ", err.message);
    res.status(500).json({ message: "Error building readiness report", error: err.message });
  }
};

const getBackup = async (req, res) => {
  try {
    if (!isPrivileged(req)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    const data = {};
    for (const [name, db] of Object.entries(CORE_DBS)) {
      const result = await db.allDocs({ include_docs: true });
      // Exclude CouchDB design documents; keep everything else.
      data[name] = withoutLmDocs(result.rows
        .map((r) => r.doc)
        .filter((d) => d && !String(d._id).startsWith("_design/")));
    }
    res.status(200).json({
      type: "hrms-backup",
      appVersion,
      createdAt: new Date().toISOString(),
      data,
    });
  } catch (err) {
    logError("SYSTEM CONTROLLER - BACKUP: ", err.message);
    res.status(500).json({ message: "Error creating backup", error: err.message });
  }
};

const restoreBackup = async (req, res) => {
  try {
    if (!isPrivileged(req)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    const payload = req.body;
    if (!payload || payload.type !== "hrms-backup" || !payload.data) {
      return res.status(400).json({ message: "Invalid backup file" });
    }

    const summary = {};
    for (const [name, docs] of Object.entries(payload.data)) {
      const db = CORE_DBS[name];
      if (!db || !Array.isArray(docs)) continue;
      let restored = 0;
      for (const doc of docs) {
        if (!doc || !doc._id || String(doc._id).startsWith("_design/")) continue;
        // This restore overwrites without a revision check, so it must never touch laboratory data: an old
        // HMS backup could silently replace newer results. LM data is restored only by the LM restore.
        if (isLmDocId(doc._id)) continue;
        try {
          // Upsert: preserve the current _rev if the doc already exists, else insert fresh.
          const clean = { ...doc };
          delete clean._rev;
          try {
            const existing = await db.get(clean._id);
            clean._rev = existing._rev;
          } catch (e) {
            if (e.status !== 404) throw e;
          }
          await db.put(clean);
          restored += 1;
        } catch (e) {
          // Skip a single bad/conflicting doc rather than fail the whole restore.
          logError(`SYSTEM RESTORE - ${name}/${doc._id}: `, e.message);
        }
      }
      summary[name] = restored;
    }

    res.status(200).json({ message: "Restore complete", summary });
  } catch (err) {
    logError("SYSTEM CONTROLLER - RESTORE: ", err.message);
    res.status(500).json({ message: "Error restoring backup", error: err.message });
  }
};

// ---- LAN devices + access control ----
const getDevices = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const devices = systemState.listDevices();
  res.status(200).json({
    serverIps: systemState.getServerIps(),
    serverPort: process.env.PORT || 8100,
    devices,
    blocked: systemState.blockedList(),
    counts: {
      total: devices.length,
      online: devices.filter((d) => d.online).length,
      // Count logged-in USERS (sessions), not devices — several users can share one IP (a client and the
      // server app on one machine, or multiple desks behind a NAT), and each should be counted.
      loggedIn: devices.reduce((n, d) => n + (d.loggedInCount || (d.loggedIn ? 1 : 0)), 0),
      blocked: devices.filter((d) => d.blocked).length,
    },
  });
};

const blockDeviceHandler = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const ip = (req.body?.ip || "").toString();
  if (!ip) return res.status(400).json({ message: "ip is required" });
  const self = (req._deviceIp || "").replace("::ffff:", "").replace(/^::1$/, "127.0.0.1");
  // The server host (loopback + its own LAN IPs) and the admin's current device can never be restricted —
  // blocking any of them would lock everyone out and effectively shut the system down.
  if (systemState.isProtectedIp(ip) || ip === self) {
    return res.status(400).json({
      message: "The server device cannot be restricted — doing so would lock every desk out of the system.",
    });
  }
  const ok = systemState.blockDevice(ip);
  if (!ok) return res.status(400).json({ message: "This device cannot be restricted." });
  res.status(200).json({ message: `Device ${ip} restricted` });
};

const unblockDeviceHandler = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const ip = (req.body?.ip || "").toString();
  if (!ip) return res.status(400).json({ message: "ip is required" });
  systemState.unblockDevice(ip);
  res.status(200).json({ message: `Device ${ip} allowed` });
};

// ---- Cloud / VPS CouchDB sync ----
const pingUrl = (rawUrl, timeout = 6000) =>
  new Promise((resolve) => {
    try {
      const u = new URL(rawUrl.replace(/\/+$/, "") + "/");
      const lib = u.protocol === "https:" ? https : http;
      const opts = {
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: "/",
        method: "GET",
        timeout,
        auth: u.username ? `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}` : undefined,
      };
      const request = lib.request(opts, (r) => {
        r.resume();
        resolve({ ok: !!r.statusCode, status: r.statusCode });
      });
      request.on("timeout", () => { request.destroy(); resolve({ ok: false, error: "timeout" }); });
      request.on("error", (e) => resolve({ ok: false, error: e.code || e.message }));
      request.end();
    } catch (e) {
      resolve({ ok: false, error: e.message });
    }
  });

// Live CouchDB replication status — polled by the System → Sync screen.
const getSyncStatus = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  res.status(200).json(syncTracker.snapshot());
};

// Run a replication round right now (scheduled mode). Privileged. Returns at once: the round continues in the background and the
// System -> Sync screen shows its progress.
const syncNowRequest = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const cfg = require("../db/config");
  if (!cfg.SYNC_ENABLED) return res.status(409).json({ message: "Sync is off: this installation runs on the local database only." });
  const sch = cfg.syncSchedule();
  if (sch.mode === "live") return res.status(409).json({ message: "Sync is continuous on this installation; there is nothing to start." });
  cfg.syncNow().catch(() => {});
  res.status(202).json({ message: "Sync started", schedule: cfg.syncSchedule() });
};

// ---- Environment selection (Local / Production) ----
// Current environment + what each target is configured as. `active` = the env this running server
// booted with; `selected` = the persisted choice (differs from active until the app is restarted).
const getEnvConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const prod = (process.env.COUCH_DB_URI_PROD || "").trim();
  res.status(200).json({
    active: HMS_ENV,
    selected: envConfig.getOverride() || HMS_ENV,
    targets: {
      local: { configured: true },
      production: { configured: !!prod, url: prod ? syncTracker.maskUrl(prod) : "" },
    },
  });
};

// Persist the chosen environment. Takes effect on the next app restart. Confirmation-gated (UI).
const setEnvConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const env = (req.body?.env || "").toString().toLowerCase();
  if (!["local", "production"].includes(env)) {
    return res.status(400).json({ message: "env must be local or production" });
  }
  if (env === "production" && !(process.env.COUCH_DB_URI_PROD || "").trim()) {
    return res.status(400).json({ message: "The PRODUCTION CouchDB URL is not configured in server/.env (COUCH_DB_URI_PROD)." });
  }
  try {
    envConfig.setOverride(env);
    res.status(200).json({
      ok: true, env, restartRequired: env !== HMS_ENV,
      message: env !== HMS_ENV ? `Environment set to ${env}. Restart the app to apply.` : `Already running as ${env}.`,
    });
  } catch (e) {
    logError("SYSTEM CONTROLLER - SET ENV: ", e.message);
    res.status(500).json({ message: e.message || "Could not save environment" });
  }
};

// Ping the configured target so the UI can show working / not-working before switching.
const getEnvHealth = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const prod = (process.env.COUCH_DB_URI_PROD || "").trim();
  const p = prod ? await pingUrl(prod) : { ok: null };
  res.status(200).json({
    local: { configured: true, reachable: true },
    production: { configured: !!prod, reachable: prod ? p.ok : null, status: p.status || null, error: p.error || null },
  });
};

// Reset the LOCAL database: wipe all data and re-seed only the default accounts + setup. Confirmation-gated (UI).
// Blocked in Production (protects real hospital data).
const resetLocalDatabase = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  if (HMS_ENV === "production") {
    return res.status(400).json({ message: "Reset is disabled in Production to protect real data. Switch to Local first." });
  }
  try {
    // 1) Wipe every core data DB (design docs preserved).
    const wiped = {};
    for (const [name, db] of Object.entries(CORE_DBS)) {
      const all = await db.allDocs();
      const dels = all.rows
        .filter((r) => !String(r.id).startsWith("_design/") && !isLmDocId(r.id))   // never wipe laboratory data
        .map((r) => ({ _id: r.id, _rev: r.value.rev, _deleted: true }));
      if (dels.length) await db.bulkDocs(dels);
      wiped[name] = dels.length;
    }
    // 2) Re-seed the default accounts + setup.
    const { counts } = await bootstrap.seedBase();
    res.status(200).json({
      message: "Local database reset. Default accounts restored — please log in again.",
      wiped, seeded: counts,
    });
  } catch (err) {
    logError("SYSTEM CONTROLLER - RESET LOCAL: ", err.message);
    res.status(500).json({ message: err.message || "Reset failed" });
  }
};

/** What a screen may see: never the URL itself (it carries the remote CouchDB's own password) - only
 * whether one is configured, whether it is lock-protected, and a safe host-only hint. */
const cloudView = () => ({ configured: !!systemState.getCloudUrl(), locked: systemState.cloudLocked(), urlHint: systemState.cloudUrlHint() });

const getCloudConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  res.status(200).json(cloudView());
};

/**
 * Not locked yet: `newPassword` is required and locks it. Locked: `password` must open the lock, and a
 * `newPassword` with it changes the lock password. `cloudSyncUrl` left out of the body keeps the saved one;
 * an explicit empty string clears it (turns cloud sync off).
 */
const saveCloudConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const { cloudSyncUrl, password, newPassword } = req.body || {};
  const wasLocked = systemState.cloudLocked();
  const unlocked = systemState.unlockCloud(password);
  if (!unlocked.ok) return res.status(unlocked.blocked ? 429 : 403).json({ message: unlocked.message, field: "password" });
  if (!wasLocked || newPassword !== undefined) {
    if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 200) {
      return res.status(422).json({ message: "Choose a lock password of at least 8 characters.", field: "newPassword" });
    }
  }
  if (typeof cloudSyncUrl === "string") systemState.setCloudUrl(cloudSyncUrl);
  if (newPassword !== undefined) systemState.setCloudLock(newPassword);
  res.status(200).json(cloudView());
};

/** Checks the lock password only (counts towards the 5 tries); changes nothing. For an "Unlock to edit" button. */
const unlockCloudConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const r = systemState.unlockCloud(req.body?.password);
  if (!r.ok) return res.status(r.blocked ? 429 : 403).json({ message: r.message, field: "password" });
  res.status(200).json({ ok: true });
};

const testCloud = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const url = req.body?.url || systemState.getCloudUrl();
  if (!url) return res.status(400).json({ message: "No cloud URL provided" });
  const r = await pingUrl(url);
  res.status(200).json({ reachable: r.ok, status: r.status || null, error: r.error || null });
};

const syncCloud = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const cloud = systemState.getCloudUrl();
  if (!cloud) return res.status(400).json({ message: "Configure a cloud CouchDB URL first" });
  try {
    // Push directly from the LOCAL PouchDB to the cloud CouchDB. This works whether or not a local
    // CouchDB exists (local-only default mode), because the source of truth is always the local
    // PouchDB — no dependency on Docker / a local CouchDB replication source.
    const base = cloud.replace(/\/+$/, "");
    const summary = {};
    for (const [name, localDB] of Object.entries(CORE_DBS)) {
      const target = `${base}/hrms_${name}`;
      try {
        // `labtests` also holds laboratory (LM) documents, which must not leave the Server PC.
        const r = await localDB.replicate.to(target, name === "labtests" ? cloudPushOptions({ create_target: true }) : { create_target: true });
        summary[name] = r?.ok ? (r?.docs_written ?? "ok") : "failed";
      } catch (e) {
        summary[name] = "error: " + (e.message || "").slice(0, 60);
      }
    }
    res.status(200).json({ message: "Cloud sync complete", summary });
  } catch (err) {
    logError("SYSTEM CONTROLLER - CLOUD SYNC: ", err.message);
    res.status(500).json({ message: "Cloud sync failed", error: err.message });
  }
};

// ---- Automated backups ----
const getBackupConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  res.status(200).json({ config: backup.getConfig(), status: backup.getStatus() });
};

const updateBackupConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  const cfg = backup.setConfig({
    enabled: req.body?.enabled,
    dir: req.body?.dir,
    intervalHours: req.body?.intervalHours,
    keep: req.body?.keep,
  });
  // Apply the new schedule immediately.
  try { backup.startBackupScheduler(); } catch (e) { /* non-fatal */ }
  res.status(200).json({ message: "Backup settings saved", config: cfg });
};

const runBackupNow = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  try {
    const status = await backup.writeFileBackup(req.body?.dir || undefined);
    res.status(200).json({ message: "Backup created", status });
  } catch (err) {
    logError("SYSTEM CONTROLLER - BACKUP NOW: ", err.message);
    res.status(500).json({ message: err.message || "Backup failed" });
  }
};

const listBackupFiles = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  res.status(200).json({ dir: backup.getConfig().dir, backups: backup.listBackups() });
};

module.exports = {
  getSystemInfo, getReadiness, getBackup, restoreBackup,
  getBackupConfig, updateBackupConfig, runBackupNow, listBackupFiles,
  getDevices, blockDeviceHandler, unblockDeviceHandler,
  getCloudConfig, saveCloudConfig, unlockCloudConfig, testCloud, syncCloud, getSyncStatus, syncNowRequest,
  getEnvConfig, setEnvConfig, getEnvHealth, resetLocalDatabase,
};
