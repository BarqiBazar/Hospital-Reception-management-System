/**
 * @module LM
 * Wires the LM module into the running HMS server: real database handle (`dbLabTests`), private file folder,
 * backup settings, schedulers. Everything is built lazily, so requiring this file (e.g. from a controller under
 * test) never opens a database.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { logInfo, logError } = require("../utils/logger");
const { createLmStore } = require("./database/lmStore");
const { createAuditService } = require("./audit/auditService");
const { createOrderService } = require("./orders/orderService");
const { createFileStore } = require("./files/fileStore");
const { createBackupService, startBackupScheduler } = require("./backup/backupService");
const { createNamedListService } = require("./config/namedList");
const { createCategoryService } = require("./config/categories");
const { createTemplateService } = require("./config/templates");
const { createTestService } = require("./config/tests");
const { createAttributeService } = require("./config/attributes");
const { createCatalogueService } = require("./config/catalogue");
const { createLabelConfigService } = require("./config/labelConfig");
const { createSampleService } = require("./samples/sampleService");
const { createRegistrationCatalogue, buildTokenStatus, pathOf, findInactive } = require("./catalogue/registrationCatalogue");
const { createResultService } = require("./results/resultService");
const { createReportConfigService } = require("./config/reportConfig");
const { createReportService } = require("./reports/reportService");
const { createPortalSettings } = require("./portal/portalSettings");
const { createOutbox } = require("./portal/outbox");
const { createPortalWorker } = require("./portal/worker");
const { createPortalService } = require("./portal/portalService");
const { createReportLinks } = require("./reports/reportLinks");
const { createDashboardService } = require("./dashboard/dashboardService");
const { createRecoveryService } = require("./recovery/recoveryService");
const { registerRecoveryHandlers } = require("./recovery/handlers");
const { migrateConfigToShared, inspectSharedConfig } = require("./migration/configMigration");
const { createDefaultsService } = require("./defaults/defaultsService");

const DEFAULTS = { enabled: true, intervalHours: 24, keep: 14, restoreTestEveryDays: 7 };
const HOSPITALS_CACHE_MS = 60 * 1000;
const RECONCILE_EVERY_MS = 10 * 60 * 1000;
const RECOVERY_EVERY_MS = 10 * 1000;       // due retries are 5 s .. 2 min apart; the sweep only reads two small view ranges

let services;          // undefined = not built yet, null = LM database unavailable (e.g. under test)
let timers = [];

/** @param {object} [injected] databases for tests / tools; defaults to the running HMS server's (db/config). */
const build = (injected) => {
  const config = injected || require("../db/config");
  if (!config || !config.dbLabTests) return null;
  const { appDataBase } = require("../utils/paths");
  const hmsBackup = require("../utils/backup");

  // Patient-related data -> labtests (never replicated). Shared laboratory configuration -> labconfig (replicated with the central HMS database).
  const store = createLmStore({ db: config.dbLabTests, configDb: config.dbLabConfig });
  const audit = createAuditService({ store });
  // Automatic rollback / compensation / retry for failed or interrupted workflows. Invisible: no routes, no screens.
  const eventBus = require("../utils/eventBus");
  const recoveryHandlers = {}; const recoveryAuditBuilders = {};
  const recovery = createRecoveryService({ store, audit, handlers: recoveryHandlers, auditBuilders: recoveryAuditBuilders, broadcast: (t, p) => eventBus.broadcast(t, p), logError, logInfo });
  // The creating account (receptionist / Super Admin) is read from the HMS transaction itself (createdBy, createdByUser): the
  // LM module never opens the staff database.
  const orders = createOrderService({ store, recovery });
  const fileStore = createFileStore({ dir: path.join(appDataBase, "lms-files"), mirrorDb: config.dbLabFiles, onError: logError });
  // Copy report PDFs that are not in the synced `labfiles` database yet (existing reports, or an earlier failed copy). Background, best effort.
  if (config.dbLabFiles) setTimeout(() => { fileStore.mirrorAll().then((r) => { if (r.copied) logInfo(`[LM Files] mirrored ${r.copied} of ${r.total} report file(s) to labfiles`); }).catch((e) => logError("[LM Files] backfill failed", e)); }, 15000).unref();

  // ---- laboratory configuration and samples (Phase 3) ----
  /** The HMS lab catalogue from Hospital Setup (settings.labTests): READ ONLY. Prices stay in HMS and are never stored by LM. */
  const fetchCatalogue = async (hospitalId) => {
    const { withItemIds } = require("../utils/patientBilling");
    const res = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true });
    const doc = res.rows.length ? res.rows[0].doc : null;
    // `labTestsDemo.prices` (written only by the starter-catalogue seed) remembers the demo price it set per item: the price is
    // still flagged DEMO until the Super Admin changes it in Hospital Setup.
    const demo = (doc && doc.labTestsDemo && doc.labTestsDemo.prices) || {};
    return withItemIds(doc && doc.labTests).map((t) => ({ id: t.id, name: t.name, price: Number(t.price) || 0, demoPrice: demo[t.id] !== undefined && Number(demo[t.id]) === (Number(t.price) || 0) }));
  };
  /**
   * The ONLY write LM makes to Hospital Setup: the Super Admin changes the price of one catalogue item from the
   * laboratory screen. The price stays in settings.labTests (the same number billing uses); LM stores none.
   */
  const saveCatalogue = async (hospitalId, mutate) => {
    const { LmError } = require("./common/errors");
    for (let attempt = 0; ; attempt += 1) {
      const { withItemIds } = require("../utils/patientBilling");
      const res = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true });
      const doc = res.rows.length ? res.rows[0].doc : null;
      if (!doc) throw new LmError("LMS_NOT_FOUND", "The price list has not been created yet.", 404);
      const list = withItemIds(doc.labTests);
      const result = mutate(list, LmError, doc);       // edits ONE item of the list (price), appends ONE new item, or (default package install) merges the package catalogue; throws a LmError to refuse
      if (result && result.noWrite) return result;     // nothing to change: Hospital Setup is not saved again
      doc.labTests = list;
      doc.updatedAt = new Date().toISOString();
      try {
        await config.dbSettings.put(doc);
        return result;
      } catch (e) {
        if (e && (e.status === 409 || e.name === "conflict") && attempt < 2) continue;      // Hospital Setup was saved at the same moment: retry on the fresh copy
        throw e;
      }
    }
  };
  const setCataloguePrice = (hospitalId, itemId, value) => saveCatalogue(hospitalId, (list, LmError) => {
    const idx = list.findIndex((t) => t.id === itemId);
    if (idx < 0) throw new LmError("LMS_NOT_FOUND", "That test is not on the price list.", 404);
    const before = Number(list[idx].price) || 0;
    list[idx] = { ...list[idx], price: value };
    return { name: list[idx].name, before, after: value };
  });
  /** Super Admin adds a NEW billable test (name + price) to Hospital Setup from the Tests screen. Existing items are never changed. */
  const addCatalogueItem = (hospitalId, name, value) => saveCatalogue(hospitalId, (list, LmError) => {
    const { slugId } = require("../utils/patientBilling");
    if (list.some((t) => String(t.name).trim().toLowerCase() === name.toLowerCase())) throw new LmError("LMS_DUPLICATE", "A test with this name is already on the price list.", 409);
    const id = slugId(name);
    if (!id || list.some((t) => t.id === id)) throw new LmError("LMS_DUPLICATE", "A test with a similar name is already on the price list.", 409);
    list.push({ id, name, price: value });
    return { id, name, price: value };
  });
  /**
   * Super Admin deletes a billable test: it leaves settings.labTests and every patient category's own price for it (billing.laboratory.items)
   * is dropped in the SAME save, so no category keeps a price for a test that no longer exists.
   */
  const removeCatalogueItem = (hospitalId, itemId) => saveCatalogue(hospitalId, (list, LmError, doc) => {
    const { itemKey } = require("../utils/patientBilling");
    const idx = list.findIndex((t) => t.id === itemId);
    if (idx < 0) throw new LmError("LMS_NOT_FOUND", "That test is not in the price list.", 404);
    const [gone] = list.splice(idx, 1);
    const keys = new Set([itemKey(gone), gone.id, gone.name].filter(Boolean));
    for (const p of Array.isArray(doc.patientTypes) ? doc.patientTypes : []) {
      const lab = p && p.billing && p.billing.laboratory;
      if (lab && lab.items && typeof lab.items === "object") for (const k of Object.keys(lab.items)) if (keys.has(k)) delete lab.items[k];
    }
    return { id: gone.id, name: gone.name, price: Number(gone.price) || 0 };
  });
  /** What the patient was charged and paid for one HMS transaction (read-only; never stored by LM). */
  const fetchPayment = async (txId) => {
    const { paymentSummary } = require("../utils/paymentSummary");
    try { return paymentSummary(await config.dbTransactions.get(txId)); } catch (e) { if (e && (e.status === 404 || e.name === "not_found")) return null; throw e; }
  };
  let testSvc;   // created below; the other services only call it lazily
  // Permanent deletion (every list below): allowed only once inactive and, where a real record could reference it
  // (a sample, a test), only once nothing does — a MAX_USAGE_ROWS cap keeps the count cheap on a long-lived hospital.
  const MAX_USAGE_ROWS = 500;
  const usageCount = async (view, hospitalId, code) => {
    const rows = await store.query(view, { startkey: [hospitalId, code], endkey: [hospitalId, code, {}], limit: MAX_USAGE_ROWS });
    return rows.length;
  };
  const sampleTypes = createNamedListService({
    store, audit, prefix: "stype", type: "lms_sample_type", label: "Sample type",
    extraText: [{ key: "container", max: 200 }, { key: "collectionInstructions", max: 600 }],
    blockedReason: async (h, code) => { const n = await testSvc.countActiveUsingSampleType(h, code); return n ? `${n} active test(s) use this sample type. Deactivate or change them first.` : null; },
    // Delete needs BOTH zero (configuration): tests that still name it, active or not, AND zero real samples of that type.
    usageCheck: async (h, code) => (await testSvc.countUsingSampleType(h, code)) + (await usageCount("samplesBySampleType", h, code)),
  });
  const reasons = createNamedListService({
    store, audit, prefix: "reason", type: "lms_rejection_reason", label: "Rejection reason",
    usageCheck: (h, code) => usageCount("samplesByRejectionReason", h, code),
  });
  // Technician (who performed/collected a sample) and Pathologist (who verified a report): admin-maintained names, no login
  // account of their own — the same pattern as sample types and rejection reasons above.
  const technicians = createNamedListService({
    store, audit, prefix: "tech", type: "lms_technician", label: "Technician",
    usageCheck: (h, code) => usageCount("samplesByTechnician", h, code),
  });
  const pathologists = createNamedListService({
    store, audit, prefix: "pathologist", type: "lms_pathologist", label: "Pathologist",
    usageCheck: (h, code) => usageCount("reportsByPathologist", h, code),
  });
  const categories = createCategoryService({
    store, audit, testsUsingCategory: (h, c) => testSvc.countActiveInCategory(h, c), testsEverUsingCategory: (h, c) => testSvc.countInCategory(h, c),
  });
  const templates = createTemplateService({
    store, audit, activeTestsUsing: (h, c) => testSvc.countActiveUsingTemplate(h, c), testsEverUsing: (h, c) => testSvc.countUsingTemplate(h, c),
  });
  testSvc = createTestService({ store, audit, categories, sampleTypes, templates, fetchCatalogue, ordersUsing: require("./config/testUsage").createTestUsage({ store }) });
  const attributes = createAttributeService({ store, audit, tests: testSvc, templates });
  const catalogue = createCatalogueService({ fetchCatalogue, tests: testSvc, updatePrice: setCataloguePrice, addItem: addCatalogueItem, removeItem: removeCatalogueItem, audit });
  const label = createLabelConfigService({ store, audit });
  const samples = createSampleService({ store, audit, orders, tests: testSvc, sampleTypes, reasons, technicians, labelConfig: label, recovery });
  // Reception read-only views: the registration catalogue (group / subgroup / test / price) and the live sample-submission state for the token.
  const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue, tests: testSvc, categories, attributes });
  const tokenStatus = async ({ hospitalId, txId }) => {
    const d = await samples.orderDetail({ hospitalId, txId });
    if (!d) return null;
    const byCode = new Map((await categories.list(hospitalId)).map((c) => [c.code, c]));
    const paths = new Map();
    for (const line of d.order.tests) {
      const r = await testSvc.resolveForLine(hospitalId, line);
      paths.set(line.lineNo, r ? pathOf(r.test.categoryCode, byCode) : { group: "", subgroup: "" });
    }
    return { orderNumber: d.order.hmsOrderNumber, cancelled: d.order.status === "cancelled", lines: buildTokenStatus({ lines: d.lines, samples: d.samples, groupOf: (l) => paths.get(l.lineNo) }) };
  };
  /** Names among the billed tests that the laboratory has configured as INACTIVE (or whose category is inactive). Read-only. */
  const inactiveBilledTests = async ({ hospitalId, tests }) => {
    const [defs, cats] = await Promise.all([testSvc.list(hospitalId), categories.list(hospitalId)]);
    return findInactive({ tests, defs, cats });
  };
  const results = createResultService({ store, audit, orders, tests: testSvc, templates, samples, attributes, recovery });
  // The hospital name printed on every report is the system configuration's Hospital Name (settings.clinicName), read on every report.
  const reportSettings = createReportConfigService({
    store, audit,
    hospitalNameOf: async (hospitalId) => { const r = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true }); return r.rows.length ? r.rows[0].doc.clinicName : ""; },
  });
  // Patient report e-mail (report service): the outbox is a LOCAL database that is never replicated; the key lives in a private file.
  const portalSettings = createPortalSettings({ file: path.join(appDataBase, "portal-settings.json") });
  const outbox = config.dbReportOutbox ? createOutbox({ db: config.dbReportOutbox }) : null;
  let portalRef = null;
  const portalWorker = outbox ? createPortalWorker({
    outbox, settings: portalSettings, logError,
    readPdf: (job) => portalRef.readPdf(job), onResult: (job, data) => portalRef.onResult(job, data), onFailed: (job, msg) => portalRef.onFailed(job, msg),
  }) : null;
  // The link inside the QR code printed on a report: this report on a phone (the same address and secret token as the receipt's
  // QR code, utils/reportUrl). "" when this computer has no address yet: the QR code then holds the report's facts as text.
  const reportLinks = createReportLinks({ store });       // the token in the QR code on a laboratory receipt and on each report
  const reportLink = async ({ hospitalId, txId, lineNo }) => {
    const { reportBase, reportUrlFor } = require("../utils/reportUrl");
    const r = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true });
    const { base } = reportBase({ configured: r.rows.length ? r.rows[0].doc.reportBaseUrl : "" });
    if (!base) return "";
    return reportUrlFor(base, txId, await reportLinks.tokenFor({ hospitalId, txId }), lineNo);
  };
  let backupRef;   // set below: a backup is requested (debounced) after each report is generated
  let backupTimer;
  const reports = createReportService({
    store, audit, orders, results, tests: testSvc, categories, templates, files: fileStore, settings: reportSettings, pathologists, recovery, reportLink,
    publicPrefix: () => portalSettings.get().reportPrefix,        // Configuration > Patient e-mail: the online report link prefix
    onPublished: (a) => (portalRef ? portalRef.enqueuePublished(a) : null),
    onGenerated: () => {
      if (backupTimer) return;
      backupTimer = setTimeout(() => { backupTimer = null; Promise.resolve(backupRef && backupRef.runBackup()).catch((e) => logError("[LM] backup after report failed: ", e && e.message)); }, 15000);
      if (backupTimer.unref) backupTimer.unref();
    },
  });
  if (outbox) {
    portalRef = createPortalService({
      outbox, worker: portalWorker, settings: portalSettings, reports, files: fileStore, audit, logError,
    });      // the patient's e-mail address comes with the order (copied from the HMS transaction, like the father's name): this module never opens the patients database
  }
  const portal = portalRef;
  const configServices = { categories, sampleTypes, reasons, technicians, pathologists, templates, tests: testSvc, attributes, label, reportSettings, catalogue };

  // DEFAULT LABORATORY PACKAGE: a new hospital starts with our master configuration (see defaults/defaultsService.js).
  const defaults = createDefaultsService({
    configDb: config.dbLabConfig || config.dbLabTests,
    // Hospital Setup is read here and written ONLY through saveCatalogue (the single, conflict-retrying path every catalogue write uses).
    settings: {
      read: async (hospitalId) => { const r = await config.dbSettings.query("settings/byUserId", { key: hospitalId, include_docs: true }); return r.rows.length ? r.rows[0].doc : null; },
      update: (hospitalId, mutate) => saveCatalogue(hospitalId, mutate),
    },
    // A hospital that has not started operating has no HMS transactions yet.
    isFresh: async () => {
      if (!config.dbTransactions) return true;
      const r = await config.dbTransactions.allDocs({ limit: 25 });
      return !r.rows.some((x) => !String(x.id).startsWith("_design/"));
    },
    audit, logInfo,
  });
  configServices.defaults = defaults;

  const configFile = path.join(appDataBase, "lms-backup-config.json");
  const getSettings = () => {
    let fromFile = {};
    try { fromFile = JSON.parse(fs.readFileSync(configFile, "utf8")); } catch (e) { /* defaults */ }
    // Backups go next to the HMS backups (same USB drive / network share the Administrator already configured).
    return { ...DEFAULTS, ...fromFile, rootDir: fromFile.dir || path.join(hmsBackup.getConfig().dir, "lms") };
  };

  const createTempDb = async () => {
    const PouchDB = require("pouchdb");
    const dir = path.join(os.tmpdir(), `lm-restore-test-${crypto.randomUUID()}`);
    const db = new PouchDB(dir);
    return {
      db,
      destroy: async () => { try { await db.destroy(); } finally { fs.rmSync(dir, { recursive: true, force: true }); } },
    };
  };

  let appVersion = "";
  try { appVersion = require("../package.json").version || ""; } catch (e) { /* ignore */ }

  const backup = createBackupService({
    store, fileStore, getSettings, statusFile: path.join(appDataBase, "lm-backup-status.json"),
    liveDataDir: appDataBase, createTempDb, appVersion, logInfo, logError,
  });

  backupRef = backup;
  const dashboard = createDashboardService({ store, reports, backup, recovery, results });

  /** HMS laboratory transactions of one hospital since `sinceIso` (existing view, existing index). */
  const fetchTransactions = async (hospitalId, sinceIso) => {
    const res = await config.dbTransactions.query("transactions/byCategoryDate", {
      startkey: [hospitalId, "laboratory", sinceIso], endkey: [hospitalId, "laboratory", {}],
    });
    return res.rows.map((r) => r.value).filter(Boolean);
  };

  const fetchTransaction = async (txId) => {
    try { return await config.dbTransactions.get(txId); } catch (e) { if (e && (e.status === 404 || e.name === "not_found")) return null; throw e; }
  };
  registerRecoveryHandlers({ handlers: recoveryHandlers, auditBuilders: recoveryAuditBuilders, samples, results, reports, orders, fetchTransaction });

  const listHospitalIds = async () => {
    const res = await config.dbAdmin.allDocs({ include_docs: true });
    return res.rows.map((r) => r.doc).filter((d) => d && !String(d._id).startsWith("_design/") && d.role === "admin").map((d) => d._id);
  };
  // The background jobs ask often; the list of hospitals hardly ever changes, so it is cached for about a minute.
  let hospitalCache = { at: 0, ids: [] };
  const hospitalIds = async () => {
    if (Date.now() - hospitalCache.at < HOSPITALS_CACHE_MS) return hospitalCache.ids;
    const ids = await listHospitalIds();
    hospitalCache = { at: Date.now(), ids };
    return ids;
  };

  const notify = (topic) => eventBus.broadcast(topic);

  /** Shared-configuration health for the Super Admin: how many documents, conflicts, duplicates, and the last migration. */
  const migration = { last: null };
  const sharedConfigStatus = async () => {
    const separate = !!config.dbLabConfig && config.dbLabConfig !== config.dbLabTests;
    if (!separate) return { shared: false, documents: 0, conflicts: [], duplicates: [], migration: migration.last };
    return { shared: true, ...(await inspectSharedConfig(config.dbLabConfig)), migration: migration.last };
  };
  /** Copy configuration still held only in labtests into the shared database (idempotent, never deletes or overwrites). */
  const migrateConfig = async ({ dryRun = false } = {}) => {
    const r = await migrateConfigToShared({ source: config.dbLabTests, target: config.dbLabConfig, dryRun });
    if (!dryRun) migration.last = { ...r, at: new Date().toISOString() };
    return r;
  };
  configServices.shared = { status: sharedConfigStatus, migrate: migrateConfig };
  return { sharedConfigStatus, migrateConfig, defaults, rawDatabases: { patient: config.dbLabTests, config: config.dbLabConfig }, notify, fetchTransaction, fetchPayment, inactiveBilledTests, attributePricing: (hospitalId) => attributes.pricingByHmsTest(hospitalId), registrationCatalogue, tokenStatus, store, audit, recovery, orders, fileStore, backup, getSettings, fetchTransactions, hospitalIds, config: configServices, samples, results, reports, reportLinks, dashboard, portal, portalWorker, portalSettings };
};

const getServices = () => {
  if (services === undefined) {
    try { services = build(); } catch (e) { logError("LM: services could not be built: ", e && e.message); services = null; }
  }
  return services;
};

/** For HMS controllers: create/update the LM order for a laboratory transaction. Never throws, never blocks billing. */
const syncOrderSafe = async (tx) => {
  try {
    const s = getServices();
    if (!s) return { result: "skipped", reason: "lm-unavailable" };
    return await s.orders.syncSafe(tx);
  } catch (e) {
    logError("LM: order sync hook failed (billing unaffected): ", e && e.message);
    return { result: "error" };
  }
};

/**
 * For HMS billing: which of the billed tests are inactive in the laboratory configuration. Fails OPEN (returns []) if the laboratory
 * module is unavailable or errors, so an LM problem can never block billing; the interface already refuses inactive tests.
 */
const inactiveTestsSafe = async (hospitalId, tests) => {
  try {
    const s = getServices();
    if (!s) return [];
    return await s.inactiveBilledTests({ hospitalId, tests });
  } catch (e) {
    logError("LM: inactive-test check failed (billing unaffected): ", e && e.message);
    return [];
  }
};

/**
 * For HMS billing: Map<hmsTestId, { testCode, attributes[] }> of the attribute-priced tests. Unlike the inactive-test check this does
 * NOT fail open: if the laboratory module cannot answer, the caller must refuse an order that names attributes (never bill the
 * whole-test price by mistake). Returns null when the module is unavailable.
 */
const attributePricingSafe = async (hospitalId) => {
  try {
    const s = getServices();
    if (!s) return null;
    return await s.attributePricing(hospitalId);
  } catch (e) {
    logError("LM: attribute pricing lookup failed: ", e && e.message);
    return null;
  }
};

/** Start the catch-up job and the backup scheduler. Called once from server/index.js after the design docs exist. */
const startLm = () => {
  const s = getServices();
  if (!s) { logInfo("[LM] database handle not available; LM jobs not started."); return; }
  const catchUp = async () => {
    try {
      for (const hospitalId of await s.hospitalIds()) {
        const r = await s.orders.reconcile({ hospitalId, days: 7, fetchTransactions: s.fetchTransactions });
        if (r.created || r.updated || r.cancelled || r.flagged || r.error) logInfo(`[LM] catch-up: ${JSON.stringify(r)}`);
      }
    } catch (e) { logError("[LM] catch-up failed: ", e && e.message); }
  };
  // Once per start: orders created before receptionist tracking get their creating account from the HMS transaction (idempotent).
  let backfilled = false;
  const backfillCreators = async () => {
    if (backfilled) return;
    try {
      for (const hospitalId of await s.hospitalIds()) {
        const r = await s.orders.backfillOrderedBy({ hospitalId, fetchTransaction: s.fetchTransaction });
        if (r.examined) logInfo(`[LM] order creator backfill: ${JSON.stringify(r)}`);
      }
      backfilled = true;
    } catch (e) { logError("[LM] order creator backfill failed (retried at the next catch-up): ", e && e.message); }
  };
  // SHARED CONFIGURATION: configuration still held only in this computer's labtests database is copied into the shared
  // labconfig database (once the first catch-up with the central database is done, so the central catalogue wins; at most
  // 60 s). Idempotent: nothing is deleted or overwritten, only missing documents are added. Retried at the next catch-up.
  let configMigrated = false;
  const migrateSharedConfig = async () => {
    if (configMigrated) return;
    try {
      const { SYNC_ENABLED } = require("../db/config");
      if (SYNC_ENABLED) {
        const tracker = require("../utils/syncTracker");
        for (let i = 0; i < 30; i += 1) {
          const st = tracker.snapshot().dbs.find((d) => d.name === "labconfig");
          if (st && st.status === "paused") break;
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      const r = await s.migrateConfig();
      configMigrated = true;
      if (r.examined) logInfo(`[LM] shared configuration: ${r.copied} copied to the shared database, ${r.alreadyShared} already there${r.differs.length ? `, ${r.differs.length} differ (kept as is)` : ""}.`);
      if (r.differs.length) logError("[LM] these configuration documents differ between this computer and the shared database (the shared one is used): ", r.differs.join(", "));
    } catch (e) { logError("[LM] shared configuration migration failed (retried later): ", e && e.message); }
  };
  // DEFAULT LABORATORY PACKAGE for a NEW hospital: once the labtests -> labconfig copy above has finished (so existing configuration is
  // seen first) and, when synchronisation is on, once labconfig has caught up with the central database (so a new computer of an
  // existing hospital sees the hospital's own configuration and marker before deciding). Idempotent: a marker document records the decision.
  let defaultsDone = false;
  const ensureDefaults = async () => {
    if (defaultsDone || !configMigrated) return;
    try {
      const { SYNC_ENABLED } = require("../db/config");
      if (SYNC_ENABLED) {
        const tracker = require("../utils/syncTracker");
        let caughtUp = false;
        for (let i = 0; i < 30 && !caughtUp; i += 1) {
          const st = tracker.snapshot().dbs.find((d) => d.name === "labconfig");
          if (st && st.status === "paused") caughtUp = true; else await new Promise((r) => setTimeout(r, 2000));
        }
        if (!caughtUp) return;                       // cannot tell yet whether the hospital already has a configuration: try again later
      }
      const ids = await s.hospitalIds();
      if (!ids.length) return;
      let waiting = false;
      for (const hospitalId of ids) {
        const r = await s.defaults.ensure({ hospitalId });
        if (r.status === "waiting") waiting = true;
      }
      defaultsDone = !waiting;
    } catch (e) { logError("[LM] default laboratory package could not be installed (retried later): ", e && e.message); }
  };
  const startupJobs = async () => { await migrateSharedConfig(); await ensureDefaults(); };
  const migrateFirst = setTimeout(startupJobs, 3000);
  if (migrateFirst.unref) migrateFirst.unref();
  timers.push(migrateFirst);
  // LIVE: tell every open laboratory screen when the shared configuration changes (here or on another computer).
  try {
    const cfgDb = s.rawDatabases.config;
    if (cfgDb && cfgDb !== s.rawDatabases.patient && cfgDb.changes) {
      let debounce = null;
      const feed = cfgDb.changes({ since: "now", live: true });
      feed.on("change", () => { clearTimeout(debounce); debounce = setTimeout(() => { try { s.notify("lm-config"); } catch (e) { /* best effort */ } }, 300); if (debounce.unref) debounce.unref(); });
      feed.on("error", (e) => logError("[LM] configuration change feed stopped: ", e && e.message));
      timers.push({ unref() {}, stop: () => { try { feed.cancel(); } catch (e) { /* ignore */ } } });
    }
  } catch (e) { logError("[LM] configuration change feed could not start: ", e && e.message); }
  const first = setTimeout(async () => { await catchUp(); await backfillCreators(); await startupJobs(); }, 30000);
  const every = setInterval(async () => { await catchUp(); await backfillCreators(); await startupJobs(); }, RECONCILE_EVERY_MS);
  if (first.unref) first.unref();
  if (every.unref) every.unref();
  timers.push(first, every);
  // Background recovery: finish / retry / compensate interrupted operations (first pass shortly after start, to pick up what a crash left).
  const recover = async () => {
    try {
      for (const hospitalId of await s.hospitalIds()) {
        const r = await s.recovery.sweep({ hospitalId });
        if (r.examined) logInfo(`[LM] recovery: ${JSON.stringify(r)}`);
      }
    } catch (e) { logError("[LM] recovery sweep failed: ", e && e.message); }
  };
  const prune = async () => { try { for (const hospitalId of await s.hospitalIds()) await s.recovery.prune({ hospitalId }); } catch (e) { logError("[LM] recovery housekeeping failed: ", e && e.message); } };
  const recFirst = setTimeout(recover, 45000);
  const recEvery = setInterval(recover, RECOVERY_EVERY_MS);
  const pruneEvery = setInterval(prune, 6 * 3600 * 1000);
  for (const t of [recFirst, recEvery, pruneEvery]) { if (t.unref) t.unref(); timers.push(t); }
  const scheduler = startBackupScheduler({ service: s.backup, getSettings: s.getSettings, logInfo, logError });
  timers.push({ unref() {}, stop: scheduler.stop });
  // Patient report e-mail: the outbox worker (every 60 s, and right after a report is published). Does nothing until the service is set up.
  if (s.portalWorker) { s.portalWorker.start().catch((e) => logError("[LM] report outbox could not start: ", e && e.message)); timers.push({ unref() {}, stop: () => s.portalWorker.stop() }); }
  logInfo("[LM] module started (order catch-up every 10 minutes; LM backups scheduled).");
};

const stopLm = () => {
  for (const t of timers) { try { if (t.stop) t.stop(); else { clearTimeout(t); clearInterval(t); } } catch (e) { /* ignore */ } }
  timers = [];
};

module.exports = { getServices, syncOrderSafe, inactiveTestsSafe, attributePricingSafe, startLm, stopLm, build };
