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
  getSystemInfo, getBackup, restoreBackup,
  getBackupConfig, updateBackupConfig, runBackupNow, listBackupFiles,
  getDevices, blockDeviceHandler, unblockDeviceHandler,
  getCloudConfig, saveCloudConfig, testCloud, syncCloud,
} = require("../controllers/system.controller");

router.get("/system/info", getSystemInfo);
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

// Cloud / VPS CouchDB sync
router.get("/system/cloud", getCloudConfig);
router.post("/system/cloud", saveCloudConfig);
router.post("/system/cloud/test", testCloud);
router.post("/system/cloud/sync", syncCloud);

module.exports = router;
