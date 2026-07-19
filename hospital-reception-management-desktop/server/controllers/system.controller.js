const path = require("path");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const {
  dbStaff, dbAdmin, dbAppointments, dbPatients, dbPatientsId, dbSettings,
  dbTransactions, dbTransactionsRef, dbExpenses, dbExpenseCategories, dbDoctors,
  dbOpds, dbVisitCategories, dbLabTests, dbLocations, dbClosings,
} = require("../db/config");
const { logError } = require("../utils/logger");
const systemState = require("../utils/systemState");
const backup = require("../utils/backup");

// System administration (Super Admin surface, Phase 11). Backup/restore covers the HRMS core
// data databases (the legacy pharmacy plumbing DBs are intentionally excluded — Phase 10b removes them).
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

const getBackup = async (req, res) => {
  try {
    if (!isPrivileged(req)) {
      return res.status(403).json({ message: "Not allowed" });
    }
    const data = {};
    for (const [name, db] of Object.entries(CORE_DBS)) {
      const result = await db.allDocs({ include_docs: true });
      // Exclude CouchDB design documents; keep everything else.
      data[name] = result.rows
        .map((r) => r.doc)
        .filter((d) => d && !String(d._id).startsWith("_design/"));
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

const getCloudConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  res.status(200).json({ cloudSyncUrl: systemState.getCloudUrl() });
};

const saveCloudConfig = async (req, res) => {
  if (!isPrivileged(req)) return res.status(403).json({ message: "Not allowed" });
  systemState.setCloudUrl(req.body?.cloudSyncUrl || "");
  res.status(200).json({ message: "Cloud sync URL saved" });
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
        const r = await localDB.replicate.to(target, { create_target: true });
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
  getSystemInfo, getBackup, restoreBackup,
  getBackupConfig, updateBackupConfig, runBackupNow, listBackupFiles,
  getDevices, blockDeviceHandler, unblockDeviceHandler,
  getCloudConfig, saveCloudConfig, testCloud, syncCloud,
};
