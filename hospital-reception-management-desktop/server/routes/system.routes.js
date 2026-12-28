/**
 * @module Routes/SystemRoutes
 * @version 1.0.0
 *
 * @description
 * System administration (Super Admin surface, Phase 11): system info + backup/restore of the
 * HRMS core databases. Admin/super_admin only (enforced in the controller). Auth is global.
 */

const express = require("express");
const router = express.Router();

const {
  getSystemInfo, getReadiness, getBackup, restoreBackup,
  getBackupConfig, updateBackupConfig, runBackupNow, listBackupFiles,
  getDevices, blockDeviceHandler, unblockDeviceHandler,
  getCloudConfig, saveCloudConfig, unlockCloudConfig, testCloud, syncCloud, getSyncStatus, syncNowRequest,
  getEnvConfig, setEnvConfig, getEnvHealth, resetLocalDatabase,
} = require("../controllers/system.controller");

router.get("/system/info", getSystemInfo);
router.get("/system/readiness", getReadiness);
router.get("/system/backup", getBackup);
router.post("/system/restore", restoreBackup);

// Automated backups: schedule config, run-now, and file listing
router.get("/system/backup-config", getBackupConfig);
router.post("/system/backup-config", updateBackupConfig);
router.post("/system/backup-now", runBackupNow);
router.get("/system/backups", listBackupFiles);

// LAN devices + access control
router.get("/system/devices", getDevices);
router.post("/system/devices/block", blockDeviceHandler);
router.post("/system/devices/unblock", unblockDeviceHandler);

// Live CouchDB replication status (active/paused, target, synced vs pending)
router.get("/system/sync", getSyncStatus);
// Start a replication round now (scheduled sync mode)
router.post("/system/sync/now", syncNowRequest);

// Environment selection (Local / Production) + target health
router.get("/system/env", getEnvConfig);
router.post("/system/env", setEnvConfig);
router.get("/system/env/health", getEnvHealth);
router.post("/system/env/reset-local", resetLocalDatabase);

// Cloud / VPS CouchDB sync
router.get("/system/cloud", getCloudConfig);
router.post("/system/cloud", saveCloudConfig);
router.post("/system/cloud/unlock", unlockCloudConfig);
router.post("/system/cloud/test", testCloud);
router.post("/system/cloud/sync", syncCloud);

module.exports = router;
