/**
 * @module LMS
 * Wires the LMS module into the running HMS server: real database handle (`dbLabTests`), private file folder,
 * backup settings, schedulers. Everything is built lazily, so requiring this file (e.g. from a controller under
 * test) never opens a database.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { logInfo, logError } = require("../utils/logger");
const { createLmsStore } = require("./database/lmsStore");
const { createAuditService } = require("./audit/auditService");
const { createOrderService } = require("./orders/orderService");
const { createFileStore } = require("./files/fileStore");
const { createBackupService, startBackupScheduler } = require("./backup/backupService");
const { createNamedListService } = require("./config/namedList");
const { createCategoryService } = require("./config/categories");
const { createTemplateService } = require("./config/templates");
const { createTestService } = require("./config/tests");
const { createCatalogueService } = require("./config/catalogue");
const { createLabelConfigService } = require("./config/labelConfig");
const { createSampleService } = require("./samples/sampleService");
const { createResultService } = require("./results/resultService");
const { createReportConfigService } = require("./config/reportConfig");
const { createReportService } = require("./reports/reportService");
const { createDashboardService } = require("./dashboard/dashboardService");

const DEFAULTS = { enabled: true, intervalHours: 24, keep: 14, restoreTestEveryDays: 7 };
const RECONCILE_EVERY_MS = 10 * 60 * 1000;

let services;          // undefined = not built yet, null = LMS database unavailable (e.g. under test)
let timers = [];

const build = () => {
  const config = require("../db/config");
  if (!config || !config.dbLabTests) return null;
  const { appDataBase } = require("../utils/paths");
  const hmsBackup = require("../utils/backup");

  const store = createLmsStore({ db: config.dbLabTests });
  const audit = createAuditService({ store });
  const orders = createOrderService({ store });
  const fileStore = createFileStore({ dir: path.join(appDataBase, "lms-files") });

  // ---- laboratory configuration and samples (Phase 3) ----
  /** The HMS lab catalogue from Hospital Setup (settings.labTests): READ ONLY. Prices stay in HMS and are never stored by LMS. */
  const fetchCatalogue = async (hospitalId) => {
    const { withItemIds } = require("../utils/patientBilling");
    const res = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true });
    const doc = res.rows.length ? res.rows[0].doc : null;
    return withItemIds(doc && doc.labTests).map((t) => ({ id: t.id, name: t.name, price: Number(t.price) || 0 }));
  };
  let testSvc;   // created below; the other services only call it lazily
  const sampleTypes = createNamedListService({
    store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type",
    blockedReason: async (h, code) => { const n = await testSvc.countActiveUsingSampleType(h, code); return n ? `${n} active test(s) use this sample type. Deactivate or change them first.` : null; },
  });
  const reasons = createNamedListService({ store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason" });
  const categories = createCategoryService({ store, audit, testsUsingCategory: (h, c) => testSvc.countActiveInCategory(h, c) });
  const templates = createTemplateService({ store, audit, activeTestsUsing: (h, c) => testSvc.countActiveUsingTemplate(h, c) });
  testSvc = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue });
  const catalogue = createCatalogueService({ fetchCatalogue, tests: testSvc });
  const label = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests: testSvc, sampleTypes, reasons, labelConfig: label });
  const results = createResultService({ store, audit, orders, tests: testSvc, templates, samples });
  const reportSettings = createReportConfigService({ store, audit });
  let backupRef;   // set below: a backup is requested (debounced) after each report is generated
  let backupTimer;
  const reports = createReportService({
    store, audit, orders, results, tests: testSvc, templates, files: fileStore, settings: reportSettings,
    onGenerated: () => {
      if (backupTimer) return;
      backupTimer = setTimeout(() => { backupTimer = null; Promise.resolve(backupRef && backupRef.runBackup()).catch((e) => logError("[LMS] backup after report failed: ", e && e.message)); }, 15000);
      if (backupTimer.unref) backupTimer.unref();
    },
  });
  const configServices = { categories, sampleTypes, reasons, templates, tests: testSvc, label, reportSettings, catalogue };

  const configFile = path.join(appDataBase, "lms-backup-config.json");
  const getSettings = () => {
    let fromFile = {};
    try { fromFile = JSON.parse(fs.readFileSync(configFile, "utf8")); } catch (e) { /* defaults */ }
    // Backups go next to the HMS backups (same USB drive / network share the Administrator already configured).
    return { ...DEFAULTS, ...fromFile, rootDir: fromFile.dir || path.join(hmsBackup.getConfig().dir, "lms") };
  };

  const createTempDb = async () => {
    const PouchDB = require("pouchdb");
    const dir = path.join(os.tmpdir(), `lms-restore-test-${crypto.randomUUID()}`);
    const db = new PouchDB(dir);
    return {
      db,
      destroy: async () => { try { await db.destroy(); } finally { fs.rmSync(dir, { recursive: true, force: true }); } },
    };
  };

  let appVersion = "";
  try { appVersion = require("../package.json").version || ""; } catch (e) { /* ignore */ }

  const backup = createBackupService({
    store, fileStore, getSettings, statusFile: path.join(appDataBase, "lms-backup-status.json"),
    liveDataDir: appDataBase, createTempDb, appVersion, logInfo, logError,
  });

  backupRef = backup;
  const dashboard = createDashboardService({ store, reports, backup });

  /** HMS laboratory transactions of one hospital since `sinceIso` (existing view, existing index). */
  const fetchTransactions = async (hospitalId, sinceIso) => {
    const res = await config.dbTransactions.query("transactions/byCategoryDate", {
      startkey: [hospitalId, "laboratory", sinceIso], endkey: [hospitalId, "laboratory", {}],
    });
    return res.rows.map((r) => r.value).filter(Boolean);
  };

  const hospitalIds = async () => {
    const res = await config.dbAdmin.allDocs({ include_docs: true });
    return res.rows.map((r) => r.doc).filter((d) => d && !String(d._id).startsWith("_design/") && d.role === "admin").map((d) => d._id);
  };

  return { store, audit, orders, fileStore, backup, getSettings, fetchTransactions, hospitalIds, config: configServices, samples, results, reports, dashboard };
};

const getServices = () => {
  if (services === undefined) {
    try { services = build(); } catch (e) { logError("LMS: services could not be built: ", e && e.message); services = null; }
  }
  return services;
};

/** For HMS controllers: create/update the LMS order for a laboratory transaction. Never throws, never blocks billing. */
const syncOrderSafe = async (tx) => {
  try {
    const s = getServices();
    if (!s) return { result: "skipped", reason: "lms-unavailable" };
    return await s.orders.syncSafe(tx);
  } catch (e) {
    logError("LMS: order sync hook failed (billing unaffected): ", e && e.message);
    return { result: "error" };
  }
};

/** Start the catch-up job and the backup scheduler. Called once from server/index.js after the design docs exist. */
const startLms = () => {
  const s = getServices();
  if (!s) { logInfo("[LMS] database handle not available; LMS jobs not started."); return; }
  const catchUp = async () => {
    try {
      for (const hospitalId of await s.hospitalIds()) {
        const r = await s.orders.reconcile({ hospitalId, days: 7, fetchTransactions: s.fetchTransactions });
        if (r.created || r.updated || r.cancelled || r.flagged || r.error) logInfo(`[LMS] catch-up: ${JSON.stringify(r)}`);
      }
    } catch (e) { logError("[LMS] catch-up failed: ", e && e.message); }
  };
  const first = setTimeout(catchUp, 30000);
  const every = setInterval(catchUp, RECONCILE_EVERY_MS);
  if (first.unref) first.unref();
  if (every.unref) every.unref();
  timers = [first, every];
  const scheduler = startBackupScheduler({ service: s.backup, getSettings: s.getSettings, logInfo, logError });
  timers.push({ unref() {}, stop: scheduler.stop });
  logInfo("[LMS] module started (order catch-up every 10 minutes; LMS backups scheduled).");
};

const stopLms = () => {
  for (const t of timers) { try { if (t.stop) t.stop(); else { clearTimeout(t); clearInterval(t); } } catch (e) { /* ignore */ } }
  timers = [];
};

module.exports = { getServices, syncOrderSafe, startLms, stopLms };
