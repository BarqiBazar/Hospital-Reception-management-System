/**
 * @module ServerSetup
 * @version 1.0.1
 * 
 * @description
 * This module sets up and manages the server for the application. It determines the base path 
 * depending on the environment (Electron or standalone), loads environment variables, adjusts 
 * require paths for production, and sets up routes, middleware, and server lifecycle methods.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');

// Derive the primary MAC from Node's built-in `os` (no external package — the previous `macaddress`
// dependency failed to load inside the packaged app and crashed startup). Returns "" if none found.
const getPrimaryMac = () => {
  try {
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const ni of list || []) {
        if (ni && !ni.internal && ni.mac && ni.mac !== '00:00:00:00:00:00') return ni.mac;
      }
    }
  } catch (_) { /* ignore */ }
  return '';
};

let electronApp;
try {
  const electron = require('electron');
  electronApp = electron.app || electron.remote.app;
} catch (e) {
  console.log('Electron app not available, running in standalone mode');
}

const basePath = electronApp && electronApp.isPackaged
  ? path.join(process.resourcesPath, 'app', 'server')
  : __dirname;

const requireFromBase = (modulePath) => {
  return require(path.join(basePath, modulePath));
};

// Settings first: everything below reads them. They live in the data folder, so an update cannot remove them.
requireFromBase('./utils/settingsFiles').prepareSettings({
  dataDir: requireFromBase('./utils/paths').appDataBase,
  programDir: basePath,
  packaged: !!(electronApp && electronApp.isPackaged),
});

const express = require('express');
const http = require('http');
const { authenticateToken } = requireFromBase('./middlewares/auth');
const { setupDesignDocs } = requireFromBase('./utils/setupDesignDocs');
const systemState = requireFromBase('./utils/systemState');
const security = requireFromBase('./utils/security');
const reportRoutes = requireFromBase('./routes/publicReport.routes');
const app = express();

// Ensure a strong JWT secret exists before any token is signed/verified.
security.ensureJwtSecret();

const PORT = process.env.PORT || 8100;
let server;
// The patient report link on its own listener, for a public tunnel / reverse proxy (see routes/publicReport.routes).
// 0 switches it off. It listens on this computer only unless REPORT_PUBLIC_HOST says otherwise.
const REPORT_PUBLIC_PORT = Number(process.env.REPORT_PUBLIC_PORT ?? 8180);
const REPORT_PUBLIC_HOST = process.env.REPORT_PUBLIC_HOST || '127.0.0.1';
let publicReportServer;

app.use(security.securityHeaders);
// CORS for browser-based clients (the packaged Electron apps aren't subject to this — they load from
// file:// and are unaffected either way). Scoped to local/LAN origins only, since this server is never
// meant to be reached from the public internet: localhost/127.0.0.1 (any port, e.g. the Vite dev server
// on :5173) and private LAN ranges (a desk reached over the hospital network from a browser instead of
// the Electron app). Auth is a Bearer token, never a cookie, so this carries none of the CSRF risk a
// cookie-based session would.
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/;
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && LOCAL_ORIGIN.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Device-Mac");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
// PUBLIC patient report link (QR code on laboratory receipts). Before the device monitor and authentication: a patient's
// phone is not a hospital device and has no login. It serves only /r/:txId/:token and checks everything itself.
app.use(reportRoutes.createReportRouter());
// Gzip every JSON response over the LAN — a 1000-row transactions page is ~1.2 MB raw and ~100 KB
// compressed, which is the difference between instant and sluggish on hospital wiring. The live
// event stream (/events, SSE) must NOT be compressed: compression buffers it, and a buffered event
// stream delivers nothing until the connection closes.
const compression = require('compression');
// Update installers are already compressed, and compressing them would break resuming a download.
app.use(compression({
  filter: (req, res) => req.path !== '/events' && !req.path.startsWith('/updates/') && compression.filter(req, res),
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// LAN device monitor + access control (Super Admin). Runs before auth so blocked devices are
// rejected outright and every device (logged in or not) is registered.
app.use((req, res, next) => {
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
  req._deviceIp = ip;
  if (systemState.isBlocked(ip)) {
    return res.status(403).json({ message: 'This device has been restricted by the administrator.' });
  }
  systemState.recordDevice(ip, { mac: req.headers['x-device-mac'] });
  next();
});

// Brute-force protection on the login endpoints (per-IP failed-attempt lockout). The server host is
// exempt; a locked-out desk can be released immediately by confirming the unlock (below).
const loginLimiter = security.createLoginLimiter();
app.use('/admin/login', loginLimiter);
app.use('/staff/login', loginLimiter);

// Unlock (public, no auth — a locked-out user can't authenticate). Lifts the login lockout for the
// caller's device once the user confirms they want to unlock now instead of waiting out the timer.
app.post('/login/unlock', (req, res) => {
  loginLimiter.unlock(req._deviceIp);
  return res.status(200).json({ ok: true, message: 'Unlocked. You can sign in now.' });
});

// Live-refresh stream (SSE). Public + carries only topic names (no row data), so desks stay in sync
// without polling. Placed before auth because EventSource cannot send auth headers and there is
// nothing sensitive on the wire.
const eventBus = requireFromBase('./utils/eventBus');
app.get('/events', eventBus.handler);

// The server's version, before sign-in: a desk checks it is not too old for this server, and the server app checks
// that whatever already answers on its port really is this system.
const { versionInfo } = requireFromBase('./utils/appVersion');
app.get('/version', (req, res) => res.status(200).json(versionInfo()));

// Update files for this hospital's computers (before sign-in; see the route file).
let updateStore = null;
app.use(requireFromBase('./routes/updates.routes').createUpdatesRouter(() => updateStore));

app.use(authenticateToken);

app.get('/', (req, res) => {
  console.log(req.user.permissions);
  res.json({ message: 'Hello world' });
});

// get mac for client (built-in os; never throws / crashes the app)
app.get('/get-mac', (req, res) => {
  res.status(200).json({ macAddress: getPrimaryMac() });
});

// Startup data-sync progress (public) — polled by the loading screen so a first-time install pointed at
// a populated CouchDB shows the fetch progressing (%) instead of a blank spinner.
app.get('/sync-progress', (req, res) => {
  try { res.status(200).json(requireFromBase('./utils/syncTracker').progress()); }
  catch (e) { res.status(200).json({ enabled: false, percent: 100, caughtUp: true }); }
});

const routes = [
  './routes/staff.routes',
  './routes/admin.routes',
  './routes/appointment.routes',
  './routes/patient.routes',
  './routes/settings.routes',
  './routes/transaction.routes',
  './routes/expense.routes',
  './routes/expensecategory.routes',
  './routes/reports.routes',
  './routes/doctor.routes',
  // Government-hospital configuration routes (Phase 3)
  './routes/opd.routes',
  // Visit categories and the separate lab-test catalogue are retired: fees are priced from Hospital
  // Setup (settings.labTests / specialtyTypes) and the visit's category comes from the desk it was
  // collected at. Their databases are still created and backed up, so existing data is untouched.
  './routes/procedure.routes',
  // Location hierarchy (Phase 4)
  './routes/location.routes',
  // Revenue reporting + reconciliation (Phase 10)
  './routes/feereport.routes',
  './routes/closing.routes',
  './routes/ledger.routes',
  './routes/claim.routes',
  './routes/patientflow.routes',
  './routes/staffoverview.routes',
  // System administration: backup/restore/info (Phase 11)
  './routes/system.routes',
  // Public (no-auth) hospital identity for the login screen
  './routes/public.routes',
  // Laboratory Module (LM) (everything under /lms); permission-guarded in server/lm
  './routes/lm.routes',
  // Ambulance module: fleet, drivers, dispatch tokens
  './routes/ambulance.routes',
  // Pharmacy module: catalogue (medicines/suppliers), stock, dispense/sell counter; permission-guarded
  // in server/pharmacy/authorization
  './routes/pharmacy.routes',
];

routes.forEach(route => app.use('/', requireFromBase(route)));

// Build the heavy indexes in the BACKGROUND right after boot, so the first user query never blocks on a
// (re)build — matters after any design-doc change or a large data import (250k+ rows). Fire-and-forget.
async function warmViews() {
  try {
    const db = requireFromBase('./db/config');
    const t = Date.now();
    await Promise.allSettled([
      db.dbTransactions.query('transactions/listByDate', { limit: 1, reduce: false }),
      db.dbTransactions.query('transactions/byCategoryDate', { limit: 1, reduce: false }),
      // Later payments of lab balances: every revenue report reads it. Its first build walks the whole ledger.
      db.dbTransactions.query('collections/byDate', { limit: 1 }),
      // Patient-category filter on the ledger. Measured cold on 250k rows: ~3 MINUTES to build — so the
      // first person to pick a patient type must never be the one who triggers it.
      db.dbTransactions.query('transactions/byPatientTypeDate', { limit: 1, reduce: false }),
      db.dbTransactions.query('transactions/byPatient', { limit: 1, reduce: false }),
      db.dbPatients.query('patients/byPatientRef', { limit: 1, reduce: false }),
      // patients/search, patients/byPhoneDigits and patients/byCreatedAt are NOT warmed any more: name / phone /
      // card / date lookups run on the in-memory patient search list (utils/patientSearchIndex.js). Building
      // those three views at 80 lakh patients took hours and starved the whole server while it did.
      // Fee creation resolves the patient snapshot through THIS view on every single registration —
      // measured cold at 30k patients: ~50 SECONDS to build. A desk must never be the one to pay it.
      db.dbPatients.query('patients/byUserIdAndId', { limit: 1, reduce: false }),
      // Refund headroom + refund reporting; queried on every refund and by the financial reports.
      db.dbRefund && db.dbRefund.query('refunds/byAdminAndDate', { limit: 1, reduce: false }),
      db.dbRefund && db.dbRefund.query('refunds/byAdminAndTransaction', { limit: 1, reduce: false }),
      // Claim dedupe check runs inside every card-scheme fee creation.
      db.dbClaims && db.dbClaims.query('claims/byTransaction', { limit: 1, reduce: false }),
      db.dbAudit && db.dbAudit.query('audit/byAdminAndDate', { limit: 1, reduce: false }),
      db.dbTransactions.query('transactions/facets', { limit: 1, reduce: false }),
      // Saving a visit looks the patient's recent visits up first (duplicate guard); the lists reception and the lab open use these too.
      db.dbTransactions.query('transactions/byPatient', { limit: 1, reduce: false }),
      db.dbTransactions.query('transactions/listByDate', { limit: 1, reduce: false }),
      db.dbTransactions.query('transactions/byCategoryDate', { limit: 1, reduce: false }),
      db.dbLedger && db.dbLedger.query('ledger/byStaff', { limit: 1 }),
      db.dbStaff.query('staff/byAdminId', { limit: 1, reduce: false }),
      // Laboratory lists and their searches (Orders, Samples, Reports): the first search of the day must not be the one that builds them.
      ...(db.dbLabTests ? ['ordersByTime', 'ordersByPatientRef', 'ordersByOrderNumber', 'samplesByTime', 'samplesByPatientRef', 'samplesByStatus', 'resultsByStatus', 'reportsByTime', 'auditByTime', 'configByType']
        .map((v) => db.dbLabTests.query(`lms/${v}`, { limit: 0 })) : []),
      // The patient-ID lists behind the Orders / Samples ID search (built once, then kept up to date).
      (() => { try { return require('./lm').getServices()?.store?.warmPatientRefs?.(); } catch (e) { return null; } })(),
    ].filter(Boolean));
    console.log(`[Warm] heavy views warmed in ${((Date.now() - t) / 1000).toFixed(1)}s`);
    // The laboratory dashboard's first figures (cached until the next laboratory write), so the first screen load is not the slow one.
    try { const lm = require('./lm').getServices(); if (lm && lm.dashboard) for (const h of await lm.hospitalIds()) await lm.dashboard.overview({ hospitalId: h, admin: false }); console.log('[Warm] laboratory dashboard ready'); } catch (e) { console.error('[Warm] dashboard warm-up failed (non-fatal):', e && e.message); }
  } catch (e) {
    console.error('[Warm] view warm-up failed (non-fatal):', e.message);
  }
  warmRollups();
}

// Daily rollups back the revenue dashboard, the fee reports AND the employee ledger. Each is a small
// cached doc built on first read — but building a month of them on demand is a visible wait, so the
// recent window is built here in the background instead. Sequential and best-effort on purpose: this
// must never compete with a live request. Days already cached at the current version return instantly.
async function warmRollups() {
  const DAYS = 62; // ~2 months: covers "this month" and "last month" on the ledger / revenue screens
  try {
    const db = requireFromBase('./db/config');
    const rollup = requireFromBase('./utils/rollup');
    const admins = (await db.dbAdmin.allDocs({ include_docs: true })).rows
      .map((r) => r.doc)
      .filter((d) => d && !String(d._id).startsWith('_design'))
      .map((d) => d._id);
    if (!admins.length) return;

    const t = Date.now();
    let built = 0;
    for (const adminId of admins) {
      for (let i = 0; i < DAYS; i++) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        try { if (await rollup.getDay(adminId, rollup.localDay(d.toISOString()))) built += 1; }
        catch (e) { /* one bad day must not stop the warm-up */ }
      }
    }
    console.log(`[Warm] ${built} daily rollups ready in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  } catch (e) {
    console.error('[Warm] rollup warm-up failed (non-fatal):', e.message);
  }
}

async function startServer() {
  console.log('Starting server...');

  try {
    console.log('Setting up design docs...');
    await setupDesignDocs();
    console.log('Design docs setup complete');

    // First-boot bootstrap: on a fresh install (no admin yet) seed the base accounts + setup so the
    // system is usable immediately on any machine. Idempotent — skips once accounts exist.
    try {
      const bootstrap = requireFromBase('./utils/bootstrap');
      const r = await bootstrap.seedBaseAccountsIfEmpty();
      console.log(r.seeded
        ? `[Bootstrap] Fresh install — seeded base accounts: ${JSON.stringify(r.counts)}`
        : '[Bootstrap] Accounts already present — no seeding needed.');
      // Ensure every desk type has an OPD record (adds a missing Laboratory desk on older installs).
      const opdRes = await bootstrap.ensureOpdDesks();
      if (opdRes.added) console.log(`[Bootstrap] Added ${opdRes.added} missing OPD desk(s).`);

      // Accountants gained Health Card claims + Patient Flow. Existing installs keep the account they
      // were created with, so the permission has to be added here or the screens stay unreachable.
      const perm = await bootstrap.ensureAccountantPermissions();
      if (perm.updated) console.log(`[Bootstrap] Granted Health Card + Patient Flow to ${perm.updated} accountant account(s).`);

      // Receptionists see the laboratory reports of their own patients (view / download / print only).
      const labRep = await bootstrap.ensureReceptionistLabReports();
      if (labRep.updated) console.log(`[Bootstrap] Granted laboratory report viewing to ${labRep.updated} receptionist account(s).`);

      // Bring SEEDED accounts on an already-synced install onto the documented defaults. Seeding above
      // only runs on an empty database, so without this a machine that has ever synced keeps whatever
      // usernames and starter passwords an older build created — and the release notes describe
      // credentials that do not exist. Only untouched accounts are changed; see accountMigration.
      const acct = await requireFromBase('./utils/accountMigration').reconcileSeededAccounts();
      if (acct.renamed.length || acct.reset.length) {
        console.log(`[Accounts] Reconciled defaults — renamed ${acct.renamed.length}, password restored ${acct.reset.length}, left alone ${acct.skipped.length}.`);
      }
    } catch (e) {
      console.error('[Bootstrap] Base-account seed failed (non-fatal):', e.message);
    }

    server = http.createServer(app);
    return new Promise((resolve, reject) => {
      server.listen(PORT, () => {
        console.log(`Server is running on http://localhost:${PORT}`);
        // Post-start hardening/ops: warn about default credentials.
        try { security.runStartupAudit(); } catch (e) { console.error('Startup audit failed:', e.message); }
        // Patient search list: built once in the background (small pages, the server keeps answering), saved to disk,
        // and kept current from the change feed. Until it is ready, searches answer "being prepared" (HTTP 503).
        try {
          const db = requireFromBase('./db/config');
          const { PatientSearchIndex, enable } = requireFromBase('./utils/patientSearchIndex');
          const idx = enable(new PatientSearchIndex({ db: db.dbPatients, file: path.join(db.DB_DIR, 'patient-search.idx') }));
          setImmediate(() => { idx.start(); });
        } catch (e) { console.error('[PatientIndex] could not start (non-fatal):', e.message); }
        // Warm the heavy indexes in the background so the first dashboard/list/report is instant.
        setImmediate(() => { warmViews(); });
        // Automatic scheduled local backups are DISABLED — the admin downloads a backup on demand
        // (System → Data & Backup → Download Backup) and CouchDB sync provides the live off-machine copy.
        // The Laboratory module is the exception to the note above: its data is NOT synced to CouchDB, so it
        // runs its own automatic backups (records + PDF files, integrity check, restore test) and an order
        // catch-up job.
        try { requireFromBase('./lm').startLm(); } catch (e) { console.error('[LM] failed to start (non-fatal):', e.message); }
        startPublicReportServer();
        resolve();
      });
      server.on('error', (error) => {
        console.error(`Server failed to start: ${error.message}`);
        reject(error);
      });
    });
  } catch (error) {
    console.error(`Error starting server: ${error.message}`);
    console.error(error.stack);
    throw error;
  }
}

/** Never fatal: if its port is busy the rest of HMS runs normally and the link still works on the hospital network. */
function startPublicReportServer() {
  if (!REPORT_PUBLIC_PORT || publicReportServer) return;
  try {
    const listener = http.createServer(reportRoutes.createPublicReportApp());
    listener.on('error', (e) => { console.error(`[Report link] listener on port ${REPORT_PUBLIC_PORT} could not start: ${e.message}`); publicReportServer = null; });
    listener.listen(REPORT_PUBLIC_PORT, REPORT_PUBLIC_HOST, () => console.log(`[Report link] public listener on ${REPORT_PUBLIC_HOST}:${REPORT_PUBLIC_PORT} (report downloads only)`));
    publicReportServer = listener;
  } catch (e) {
    console.error('[Report link] listener could not start:', e.message);
  }
}

const closeServer = (target, graceMs) => new Promise((resolve) => {
  const force = setTimeout(() => { try { target.closeAllConnections(); } catch (e) { /* non-fatal */ } }, graceMs);
  target.close(() => { clearTimeout(force); resolve(); });
  try { target.closeIdleConnections(); } catch (e) { /* non-fatal */ }
});

/**
 * Shut down cleanly, before the app quits or an update is installed: stop taking requests (those already running get
 * `graceMs` to finish), then stop the background jobs, the CouchDB sync and the databases.
 */
async function stopServer({ graceMs = 5000 } = {}) {
  const listeners = [publicReportServer, server].filter((s) => s && s.listening);
  publicReportServer = null;
  server = null;
  if (!listeners.length) return;
  console.log('Shutting down server...');
  try { requireFromBase('./lm').stopLm(); } catch (e) { /* non-fatal */ }
  try { requireFromBase('./utils/eventBus').closeAll(); } catch (e) { /* non-fatal */ }   // live streams never end by themselves
  await Promise.all(listeners.map((s) => closeServer(s, graceMs)));
  try { await requireFromBase('./db/config').closeDatabases(); }
  catch (e) { console.error(`Error closing the databases: ${e.message}`); }
  console.log('Server shut down successfully');
}

/** Is this the sign-in token of an administrator? (For actions of the server app itself, such as updating.) */
const isAdminToken = async (token) => {
  try {
    const { resolveAdminFromToken } = requireFromBase('./controllers/admin.controller');
    return (await resolveAdminFromToken(token)).status === 200;
  } catch (e) {
    return false;
  }
};

/** The server app hands over the downloaded releases, to be served to the desks. */
const setUpdateStore = (store) => { updateStore = store; };

/** Tell every connected desk something (see utils/eventBus). */
const announce = (topic, payload) => requireFromBase('./utils/eventBus').broadcast(topic, payload);

module.exports = { startServer, stopServer, isAdminToken, setUpdateStore, announce };
