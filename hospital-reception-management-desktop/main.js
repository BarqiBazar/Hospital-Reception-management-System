const setupEvents = require("./installers/setupEvents");
if (setupEvents.handleSquirrelEvent()) {
  return;
}

const { app, BrowserWindow, screen, ipcMain, dialog, Menu, shell, safeStorage } = require("electron");
const sessionVault = require("./updater/sessionVault");
const path = require("path");
const url = require("url");
const fs = require("fs");
const os = require("os");
const http = require("http");
const net = require("net");
const { logInfo, logError, getLogPath } = require("./logger");
const { printRaw } = require("./rawPrint");
const { registerStationUpdates } = require("./updater/station");

// -------------------------------
// App-scoped state
// -------------------------------
let store;
let mainWindow;

// -------------------------------
// Paths (kept from your original)
// -------------------------------
let appDataPath;
if (process.platform === "win32") {
  appDataPath = path.join(process.env.APPDATA, "hospital-reception-management-system-client", "client");
} else {
  appDataPath = path.join(os.homedir(), ".hospital-reception-management-system-client", "client");
}
const serverUrlFile = path.join(appDataPath, "serverUrl.json"); // kept for compatibility

// -------------------------------
// Electron-Store helpers
// -------------------------------
async function ensureStore() {
  if (!store) {
    await loadStore();
  }
}

async function loadStore() {
  try {
    const { default: Store } = await import("electron-store");
    store = new Store();
    logInfo("electron-store initialized");
  } catch (error) {
    logError(`Error loading electron-store: ${error.message}`);
    throw error;
  }
}

function saveServerUrl(serverIp) {
  try {
    if (!store) {
      logError("Error saving server URL: store is not initialized");
      return;
    }
    const normalized =
      typeof serverIp === "string" ? serverIp.trim().replace(/\/+$/g, "") : "";
    if (!normalized) {
      logInfo("saveServerUrl called with empty/undefined value; ignoring.");
      return;
    }
    store.set("serverUrl", normalized);
    logInfo(`Server URL saved: ${normalized}`);
  } catch (error) {
    logError(`Error saving server URL: ${error.message}`);
  }
}

function getServerUrl() {
  try {
    if (!store) {
      logError("Error retrieving server URL: store is not initialized");
      return "";
    }
    const serverUrl = store.get("serverUrl", "");
    logInfo(`Retrieved Server URL: ${serverUrl}`);
    return serverUrl;
  } catch (error) {
    logError(`Error retrieving server URL: ${error.message}`);
    return "";
  }
}

function saveUserData(userData) {
  try {
    if (!store) throw new Error("Store is not initialized");
    store.set("userData", sessionVault.seal(safeStorage, userData || null));   // the login token is saved encrypted, never the password
    logInfo("User data saved");
  } catch (e) {
    logError(`saveUserData failed: ${e.message}`);
  }
}

function getUserData() {
  try {
    if (!store) throw new Error("Store is not initialized");
    const { value: userData, upgrade } = sessionVault.open(safeStorage, store.get("userData", null));
    if (!userData) logInfo("No user data found");
    if (upgrade) store.set("userData", sessionVault.seal(safeStorage, userData));   // an older plain-text session is re-saved encrypted
    return userData;
  } catch (e) {
    logError(`getUserData failed: ${e.message}`);
    return null;
  }
}

function deleteUserData() {
  try {
    if (!store) throw new Error("Store is not initialized");
    store.delete("userData");
    logInfo("User data deleted");
  } catch (e) {
    logError(`deleteUserData failed: ${e.message}`);
  }
}

function saveClientSettings(clientSettings) {
  try {
    if (!store) throw new Error("Store is not initialized");
    store.set("clientSettings", clientSettings || null);
    logInfo("Client settings saved");
  } catch (e) {
    logError(`saveClientSettings failed: ${e.message}`);
  }
}

function getClientSettings() {
  try {
    if (!store) throw new Error("Store is not initialized");
    const s = store.get("clientSettings", null);
    if (!s) logInfo("No Client Settings Found...");
    return s;
  } catch (e) {
    logError(`getClientSettings failed: ${e.message}`);
    return null;
  }
}

// -------------------------------
function createCustomMenu() {
  const menuTemplate = [
    {
      label: "Support",
      submenu: [
        { label: "Check for Updates", click: () => logInfo("Todo - Implement Check for updates") },
        { label: "Report an Issue", click: () => logInfo("Todo - Implement Reporting") },
        ...(DEV_TOOLS ? [{
          label: "Toggle Developer Tools",
          accelerator: "Ctrl+Shift+I",
          click: (_menuItem, focusedWindow) => focusedWindow && focusedWindow.webContents.toggleDevTools(),
        }] : []),
      ],
    },
  ];
  const customMenu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(customMenu);
}

// When `npm run dev` starts the Vite dev server, it exports this URL so the window loads the live
// (hot-reloading) UI instead of the built interface/dist. Empty in packaged/prod builds → prod behaves
// exactly as before (loads interface/dist, webSecurity stays on).
// SECURITY: an INSTALLED app never honours it. Otherwise anyone able to set an environment variable on a hospital PC could make
// the app load a page of their choice with web security off and the full preload bridge (printing, files, saved logins).
const DEV_SERVER_URL = app.isPackaged ? "" : (process.env.VITE_DEV_SERVER_URL || "");
// Developer tools only while developing: in an installed app they would let anyone change what the screens send to the server.
const DEV_TOOLS = !app.isPackaged;

function createWindow() {
  const primaryDisplay = screen.getPrimaryDisplay();
  const { width, height } = primaryDisplay.workAreaSize;

  mainWindow = new BrowserWindow({
    width,
    height,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
      devTools: DEV_TOOLS,
      // Dev only: allow the :5173 renderer to reach the API on :8100 cross-origin (prod's file://
      // origin already does). Stays true (secure) in packaged builds.
      webSecurity: !DEV_SERVER_URL,
    },
    autoHideMenuBar: false,
    frame: true,
    fullscreen: false,
    resizable: true,
    maximizable: true,
    minimizable: true,
    icon: path.join(__dirname, "assets", "icon.ico"),
  });

  // Security hardening for navigation/popups
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (e, targetUrl) => {
    const isFile = targetUrl.startsWith("file://");
    const isDevServer = DEV_SERVER_URL && targetUrl.startsWith(DEV_SERVER_URL); // allow HMR reloads
    if (!isFile && !isDevServer) e.preventDefault();
  });

  // Initially load the loading screen
  mainWindow.loadFile("loading.html");

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

async function switchToMainContent() {
  // Dev: load the live Vite dev server (HMR). It may not be up yet, so retry briefly before falling
  // back to the built dist.
  if (DEV_SERVER_URL) {
    for (let attempt = 1; attempt <= 30; attempt++) {
      try {
        await mainWindow.loadURL(DEV_SERVER_URL);
        mainWindow.webContents.openDevTools({ mode: "detach" });
        logInfo(`[Dev] Loaded Vite dev server at ${DEV_SERVER_URL}`);
        return;
      } catch (err) {
        logInfo(`[Dev] Vite dev server not ready (attempt ${attempt}/30) — retrying in 1s...`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    logError(`[Dev] Could not reach Vite dev server at ${DEV_SERVER_URL}; falling back to interface/dist.`);
  }

  const indexPath = path.join(__dirname, "interface", "dist", "index.html");
  if (!fs.existsSync(indexPath)) {
    const msg = `Index file not found at ${indexPath}`;
    logError(msg);
    throw new Error(msg);
  }
  await mainWindow.loadFile(indexPath);
}

// -------------------------------
function showErrorDialog(message) {
  dialog.showErrorBox("Error", message);
}

// -------------------------------
// Single instance lock (safer)
// -------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // Stop here: a second copy must never start a server, copy the data or open it.
  app.quit();
  return;
}
app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

// -------------------------------
// Backend bootstrap (auto-start)
// -------------------------------
// Electron-side default. main.js does not read server/.env, and it presets process.env.PORT
// before the backend loads (dotenv won't override it), so this MUST match PORT in server/.env (8100)
// to keep HRMS isolated from the clinic app (which uses 8000).
const SERVER_PORT = process.env.PORT || 8100;
const SERVER_BASE = `http://localhost:${SERVER_PORT}`;
const HEALTH_PATHS = ["/health", "/api/health", "/"]; // optional, informational

function resolveServerEntry() {
  const devCandidates = [
    path.join(__dirname, "server", "index.js"),
    path.join(__dirname, "server", "server.js"),
    path.join(__dirname, "server", "app.js"),
  ];
  const prodRoot = path.join(process.resourcesPath || "", "app", "server");
  const prodCandidates = [
    path.join(prodRoot, "index.js"),
    path.join(prodRoot, "server.js"),
    path.join(prodRoot, "app.js"),
  ];

  // An INSTALLED app always runs the complete server copy in resources/app/server (it carries the server's own
  // node_modules). Looking inside app.asar first made an installed server start an incomplete copy and crash
  // ("Cannot find module 'compression'").
  if (app.isPackaged) {
    for (const p of prodCandidates) if (fs.existsSync(p)) return { entry: p, mode: "prod" };
    return { entry: null, mode: null };
  }
  for (const p of devCandidates) if (fs.existsSync(p)) return { entry: p, mode: "dev" };
  for (const p of prodCandidates) if (fs.existsSync(p)) return { entry: p, mode: "prod" };
  return { entry: null, mode: null };
}

// Treat any HTTP response as reachable (headers received)
function httpGet(targetUrl, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get(targetUrl, (res) => {
      if (res.statusCode >= 100 && res.statusCode < 600) {
        res.resume();
        resolve(true);
      } else {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });
    req.on("error", reject);
    req.setTimeout(timeout, () => {
      req.destroy(new Error("timeout"));
    });
  });
}

// Primary readiness: TCP port reachable?
function isPortReachable(port, host = "127.0.0.1", timeout = 1200) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const onFail = () => {
      try { socket.destroy(); } catch { }
      resolve(false);
    };
    socket.setTimeout(timeout);
    socket.once("error", onFail);
    socket.once("timeout", onFail);
    socket.connect(port, host, () => {
      try { socket.end(); } catch { }
      resolve(true);
    });
  });
}

async function isServerUp() {
  // Primary: TCP port is open?
  const reachable = await isPortReachable(Number(SERVER_PORT), "127.0.0.1", 1200);
  if (reachable) return true;

  // Optional HTTP probe
  for (const hp of HEALTH_PATHS) {
    try {
      const ok = await httpGet(`${SERVER_BASE}${hp}`, 1200);
      if (ok) return true;
    } catch {
      /* try next */
    }
  }
  return false;
}

// The running server module, so that it can be shut down cleanly.
let backend = null;
let backendStopped = false;

/** Close the server, its sync and its databases. Never hangs: the app must still be able to quit. */
async function shutdownBackend() {
  if (backendStopped) return;
  backendStopped = true;
  try { if (discoverySocket) discoverySocket.close(); } catch (e) { /* ignore */ }
  discoverySocket = null;
  if (!backend || typeof backend.stopServer !== "function") return;
  try {
    await Promise.race([backend.stopServer(), new Promise((r) => setTimeout(r, 20000))]);
  } catch (e) {
    logError(`[Backend] shutdown failed: ${e.message}`);
  }
}

// A new version is about to open the data for the first time: save a copy first. Throws if that is not possible, and
// then the server is not started. Installed app only (a development run shares the data folder).
async function saveDataBeforeNewVersion(entry) {
  if (!app.isPackaged) return;
  const utils = path.join(path.dirname(entry), "utils");
  const { backupOnVersionChange, readVersion } = require(path.join(utils, "preUpdateBackup"));
  const { appDataBase } = require(path.join(utils, "paths"));
  if (readVersion(appDataBase) === app.getVersion()) return;
  await updateLoading({ showBar: false, title: "Updating…", message: "Saving a copy of the data. Do not switch off." });
  await new Promise((r) => setTimeout(r, 300));          // let the message appear: the copy blocks this process
  const result = backupOnVersionChange({ base: appDataBase, version: app.getVersion(), log: logInfo });
  if (result.taken) logInfo(`[Update] data copy: ${result.folder}`);
}

/**
 * Start backend by requiring the entry module and invoking its exported starter.
 * Your server/index.js exports: { startServer, stopServer } — so we call startServer().
 * Works in both dev & packaged modes.
 */
async function startBackend() {
  const { entry, mode } = resolveServerEntry();
  if (!entry) {
    const msg = "Server entry file not found in ./server or resources/app/server";
    logError(msg);
    throw new Error(msg);
  }

  logInfo(`[Backend] Requiring ${entry} (mode=${mode})`);
  // Make sure the server binds to the port Electron expects
  process.env.PORT = String(SERVER_PORT);

  try {
    await saveDataBeforeNewVersion(entry);
    const mod = require(entry);
    backend = mod;

    if (mod && typeof mod.startServer === "function") {
      logInfo("[Backend] Calling startServer()");
      await mod.startServer();
      logInfo(`[Backend] startServer() resolved, listening should begin on ${SERVER_BASE}`);
      return;
    }

    if (typeof mod === "function") {
      logInfo("[Backend] Entry module is a function, invoking it()");
      mod();
      return;
    }

    if (mod && typeof mod.start === "function") {
      logInfo("[Backend] Calling exported start()");
      await mod.start();
      return;
    }

    if (mod && typeof mod.listen === "function") {
      logInfo("[Backend] Calling exported listen()");
      mod.listen(SERVER_PORT, () => logInfo(`[Backend] listening on ${SERVER_BASE}`));
      return;
    }

    // If we get here, we didn't find a usable starter
    const msg = "Server module did not export startServer()/start()/listen() or a callable function.";
    logError(msg);
    throw new Error(msg);
  } catch (err) {
    logError(`Failed to load backend: ${err.message}`);
    throw err;
  }
}

async function waitForServerReady({ tries = 80, interval = 500 } = {}) { // ~40s
  for (let i = 0; i < tries; i++) {
    if (await isServerUp()) return true;
    await new Promise((r) => setTimeout(r, interval));
  }
  return false;
}

// Small JSON GET (no CORS concerns — main process).
function fetchJson(url, timeout = 2500) {
  return new Promise((resolve) => {
    try {
      const req = http.get(url, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
      });
      req.on("error", () => resolve(null));
      req.setTimeout(timeout, () => { try { req.destroy(); } catch (e) {} resolve(null); });
    } catch { resolve(null); }
  });
}

// Push a progress update into the loading window (loading.html defines window.updateProgress).
async function updateLoading(payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
      await mainWindow.webContents.executeJavaScript(`window.updateProgress && window.updateProgress(${JSON.stringify(payload)})`);
    }
  } catch { /* ignore — the window may already be navigating */ }
}

// Wait for the first-time CouchDB fetch to complete (or a hard cap), showing % on the loading screen.
// Local-only installs (no sync) return instantly; a normal start catches up in a second or two; a fresh
// install pointed at a populated CouchDB shows the fetch climbing to 100% before the app opens.
async function waitForInitialSync({ maxMs = 300000 } = {}) {
  const start = Date.now();
  let shownPct = 0;
  while (Date.now() - start < maxMs) {
    const p = await fetchJson(`${SERVER_BASE}/sync-progress`);
    if (!p) { await new Promise((r) => setTimeout(r, 400)); continue; }
    if (!p.enabled || p.caughtUp) {
      if (p.enabled) await updateLoading({ showBar: true, percent: 100, title: "Ready", message: "Opening the system…", sub: "" });
      return true;
    }
    shownPct = Math.max(shownPct, Number(p.percent) || 0); // monotonic — never step backwards
    await updateLoading({
      showBar: true,
      percent: shownPct,
      title: p.env === "production" ? "Setting up — Production" : "Syncing your data",
      message: "Fetching data from the cloud…",
      sub: `${(p.pulled || 0).toLocaleString()} records fetched${p.pending ? ` · ${(p.pending).toLocaleString()} remaining` : ""}`,
    });
    await new Promise((r) => setTimeout(r, 700));
  }
  return false; // timed out — open anyway; sync keeps running in the background
}

// -------------------------------
// LAN auto-discovery beacon
// -------------------------------
// The server's own LAN IPv4 (prefers a private range). This is the address desks connect to; it stays
// stable when the machine has a static IP / DHCP reservation (see the LAN setup guide).
function getLanIp() {
  const addrs = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const ni of list || []) {
      if (ni.family === "IPv4" && !ni.internal && ni.address) addrs.push(ni.address);
    }
  }
  const pref = addrs.find((a) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a));
  return pref || addrs[0] || "127.0.0.1";
}

// Answer LAN discovery broadcasts so reception-desk clients auto-find and connect to this server with no
// configuration. A client broadcasts "HMS_DISCOVER" on UDP 8100; we reply with our LAN URL. (Clients also
// fall back to a subnet scan if UDP is blocked by a firewall.)
let discoverySocket = null;
function startDiscoveryBeacon() {
  if (discoverySocket) return;
  try {
    const dgram = require("dgram");
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    sock.on("error", (e) => { logError(`[Discovery] beacon error: ${e.message}`); try { sock.close(); } catch { /* ignore */ } discoverySocket = null; });
    sock.on("message", (msg, rinfo) => {
      if (`${msg}`.indexOf("HMS_DISCOVER") !== 0) return;
      const ip = getLanIp();
      const reply = JSON.stringify({ hms: true, url: `http://${ip}:${SERVER_PORT}`, ip, port: SERVER_PORT });
      try { sock.send(reply, rinfo.port, rinfo.address); } catch { /* ignore */ }
    });
    sock.bind(SERVER_PORT, () => {
      try { sock.setBroadcast(true); } catch { /* ignore */ }
      logInfo(`[Discovery] beacon on UDP ${SERVER_PORT} · reception desks connect to http://${getLanIp()}:${SERVER_PORT}`);
    });
    discoverySocket = sock;
  } catch (e) {
    logError(`[Discovery] could not start beacon: ${e.message}`);
  }
}

// -------------------------------
// Updates (Super Admin, from this computer only)
// -------------------------------
// The server's data folder: the same place as server/utils/paths.js.
const serverDataDir = process.platform === "win32"
  ? path.join(process.env.APPDATA, "hospital-reception-management-system", "server")
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "hospital-reception-management-system", "server");

// Installing a version copies the databases first: refuse while there is no room, with the old version still running.
function updateSpaceProblem() {
  try {
    const { entry } = resolveServerEntry();
    const { sizeOf } = require(path.join(path.dirname(entry), "utils", "preUpdateBackup"));
    const databases = path.join(serverDataDir, "databases");
    const needed = (fs.existsSync(databases) ? sizeOf(databases) : 0) + 1024 * 1024 * 1024;
    const disk = fs.statfsSync(serverDataDir);
    const free = disk.bavail * disk.bsize;
    return free < needed ? `Not enough free disk space to update safely: ${Math.ceil(needed / 1048576)} MB needed, ${Math.floor(free / 1048576)} MB free.` : "";
  } catch (e) {
    logError(`[Update] could not check disk space: ${e.message}`);
    return "";
  }
}

const updates = registerStationUpdates({
  packageName: "hospital-reception-management-system",
  electronApp: app,
  ipcMain,
  log: logInfo,
  dataDir: serverDataDir,
  port: SERVER_PORT,
  fetch: (url, options) => require("electron").net.fetch(url, options),
  getBackend: () => backend,
  shutdownBackend: () => shutdownBackend(),
  spaceProblem: updateSpaceProblem,
});

// -------------------------------
// App lifecycle
// -------------------------------
app.whenReady().then(async () => {
  createWindow();

  try {
    await loadStore();
    // createCustomMenu();

    // Ensure backend is up (auto-start if needed)
    if (!(await isServerUp())) {
      await startBackend();
      const up = await waitForServerReady({ tries: 80, interval: 500 }); // ~40s
      if (!up) {
        const msg = `Backend did not start on ${SERVER_BASE}.
• Is another process using port ${SERVER_PORT}?
• Did the server crash on startup (see logs)?
• If your API binds to a different port, set PORT before launch.`;
        logError(msg);
        showErrorDialog(msg);
        app.quit();
        return;
      }
    } else {
      // Installed app: only carry on if what answers is this system at this version. Anything else (another program,
      // or an older copy still running) would serve the desks old rules.
      const info = app.isPackaged ? await fetchJson(`${SERVER_BASE}/version`) : null;
      if (app.isPackaged && !(info && info.app === "hrms-server" && info.version === app.getVersion())) {
        const msg = `Port ${SERVER_PORT} is already used by another program or by an older copy of this system.
Close it, or restart the computer, and open the application again.`;
        logError(msg);
        showErrorDialog(msg);
        app.quit();
        return;
      }
      logInfo(`[Backend] detected running at ${SERVER_BASE}`);
    }

    // Start advertising this server on the LAN so clients auto-connect.
    startDiscoveryBeacon();
    updates.attach();

    // If this install syncs from CouchDB, show the first-time data fetch progressing (%) on the loading
    // screen before opening the app. Local-only / already-synced installs pass through in a moment.
    try {
      await updateLoading({ showBar: false, title: "Starting the system…", message: "Preparing databases…" });
      await waitForInitialSync();
    } catch (e) { logError(`[Startup] sync-progress wait skipped: ${e.message}`); }

    await switchToMainContent();
  } catch (error) {
    logError(`Error during app initialization: ${error.message}`);
    if (error?.stack) logError(error.stack);
    showErrorDialog(`Failed to initialize app: ${error.message}`);
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// "Stay signed in" unticked at sign-in: the session is forgotten when the app closes.
app.on("before-quit", () => {
  try {
    if (store && !sessionVault.keepOnExit(getUserData())) deleteUserData();
  } catch (e) { /* never block quitting */ }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

// Quit only after the server has closed its databases.
app.on("before-quit", (event) => {
  if (backendStopped || !backend) return;
  event.preventDefault();
  shutdownBackend().finally(() => app.quit());
});

// -------------------------------
// IPC handlers
// -------------------------------
ipcMain.handle("save-client-settings", async (_evt, clientSettings) => {
  try {
    await ensureStore();
    saveClientSettings(clientSettings);
    return { success: true };
  } catch (error) {
    logError(`Error saving client settings: ${error.message}`);
    return { success: false, error: error.message };
  }
});

ipcMain.handle("get-client-settings", async () => {
  try {
    await ensureStore();
    return getClientSettings();
  } catch (error) {
    logError(`Error Getting Client Settings: ${error.message}`);
  }
  return null;
});

ipcMain.handle("save-user-data", async (_evt, userData) => {
  try {
    await ensureStore();
    saveUserData(userData);
    return { success: true };
  } catch (error) {
    logError(`Error saving user data: ${error.message}`);
    return { success: false, error: error.message };
  }
});

ipcMain.handle("get-user-data", async () => {
  try {
    await ensureStore();
    return getUserData();
  } catch (error) {
    logError(`Error getting user data: ${error.message}`);
    return null;
  }
});

ipcMain.handle("delete-user-data", async () => {
  try {
    await ensureStore();
    deleteUserData();
    return { success: true };
  } catch (error) {
    logError(`Error deleting user data: ${error.message}`);
    return { success: false, error: error.message };
  }
});

// -------------------------------
// Saved logins: "Save this login on this PC". Username + password are kept SEALED (Windows protection, this PC and
// Windows user only). The sign-in screen asks for suggestions after two or three letters; the list holds names only,
// and a password is handed out for the one name that was picked.
// -------------------------------
const cleanLogin = (v) => {
  const username = typeof v?.username === "string" ? v.username.trim() : "";
  const password = typeof v?.password === "string" ? v.password : "";
  if (!username || username.length > 60 || !password || password.length > 200) return null;
  return { username, password };
};
const readLogins = () => {
  const { value } = sessionVault.open(safeStorage, store.get("savedLogins", null));
  return Array.isArray(value) ? value : [];
};
const writeLogins = (list) => store.set("savedLogins", sessionVault.seal(safeStorage, list));
ipcMain.handle("saved-logins:available", async () => { await ensureStore(); return sessionVault.canSeal(safeStorage); });
ipcMain.handle("saved-logins:match", async (_e, text) => { try { await ensureStore(); return sessionVault.matchLogins(readLogins(), text); } catch (e) { return []; } });
ipcMain.handle("saved-logins:password", async (_e, username) => { try { await ensureStore(); return sessionVault.passwordFor(readLogins(), username); } catch (e) { return null; } });
ipcMain.handle("saved-logins:save", async (_e, login) => {
  try {
    await ensureStore();
    const clean = cleanLogin(login);
    if (!clean) return { success: false, error: "invalid" };
    if (!sessionVault.canSeal(safeStorage)) return { success: false, error: "encryption-unavailable" };   // never save a password in plain text
    writeLogins(sessionVault.upsertLogin(readLogins(), clean));
    return { success: true };
  } catch (e) { logError(`saved-logins:save failed: ${e.message}`); return { success: false, error: "failed" }; }
});
ipcMain.handle("saved-logins:forget", async (_e, username) => { try { await ensureStore(); writeLogins(sessionVault.forgetLogin(readLogins(), username)); return { success: true }; } catch (e) { return { success: false }; } });

ipcMain.handle("save-server-url", async (_event, serverIp) => {
  try {
    await ensureStore();
    saveServerUrl(serverIp);
    return { success: true };
  } catch (error) {
    logError(`Error saving server url: ${error.message}`);
    return { success: false, error: error.message };
  }
});

ipcMain.handle("get-server-url", async () => {
  try {
    await ensureStore();
    return getServerUrl();
  } catch (error) {
    logError(`Error getting server url: ${error.message}`);
    return "";
  }
});

// Auto-discover the HRMS server on the LAN by scanning the local /24 subnet(s) on the HRMS port.
// Returns { url, self } — `self:true` means this machine is the server (localhost).
ipcMain.handle("discover-server", async () => {
  const os = require("os");
  const http = require("http");
  const PORT = 8100;

  const probe = (host, timeout = 500) =>
    new Promise((resolve) => {
      const req = http.request(
        { host, port: PORT, path: "/", method: "GET", timeout },
        (res) => {
          // Any HTTP response on the HRMS port = server present (401 without a token is expected).
          res.resume();
          resolve(`http://${host}:${PORT}`);
        }
      );
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.on("error", () => resolve(null));
      req.end();
    });

  try {
    // 1) This machine might be the server.
    const local = await probe("127.0.0.1", 400);
    if (local) return { url: local, self: true };

    // 2) Candidate hosts from the local /24 subnets (gateway .1 first).
    const bases = new Set();
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const ni of list || []) {
        if (ni.family === "IPv4" && !ni.internal) {
          bases.add(ni.address.split(".").slice(0, 3).join("."));
        }
      }
    }
    const candidates = [];
    for (const base of bases) {
      candidates.push(`${base}.1`);
      for (let i = 2; i <= 254; i++) candidates.push(`${base}.${i}`);
    }

    // 3) Concurrency-limited scan; first responder wins.
    let idx = 0;
    let found = null;
    const workers = Array.from({ length: Math.min(40, candidates.length) }, async () => {
      while (!found && idx < candidates.length) {
        const host = candidates[idx++];
        const url = await probe(host, 500);
        if (url && !found) found = url;
      }
    });
    await Promise.all(workers);
    return { url: found, self: false };
  } catch (error) {
    logError(`Error discovering server: ${error.message}`);
    return { url: null, self: false };
  }
});

ipcMain.handle("get-log-path", () => {
  try {
    return typeof getLogPath === "function" ? getLogPath() : null;
  } catch (e) {
    logError(`Error getting log path: ${e.message}`);
    return null;
  }
});

// Relaunch the whole app (used after switching environment Local/Test/Production, which re-wires the
// database paths + CouchDB sync at boot). Quits this instance and starts a fresh one.
ipcMain.handle("relaunch-app", async () => {
  try {
    logInfo("[App] Relaunch requested (environment change).");
    await shutdownBackend();
    app.relaunch();
    app.exit(0);
    return true;
  } catch (e) {
    logError(`Error relaunching app: ${e.message}`);
    return false;
  }
});

// Open an external URL (e.g. the developer's website) in the user's default browser — never in-app.
ipcMain.handle("open-external", async (_evt, url) => {
  try {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) { await shell.openExternal(url); return true; }
    return false;
  } catch (e) {
    logError(`Error opening external url: ${e.message}`);
    return false;
  }
});

// Is a printer READY to accept a job? `PrinterInfo.status` is a raw number whose meaning is
// PLATFORM-SPECIFIC, and reading it wrong is why a live printer showed as "disconnected":
//   • Windows — a Win32 status BITFIELD: 0 = ready; problem bits include ERROR (0x2) and
//     OFFLINE (0x80). A benign idle printer is 0.
//   • Linux/macOS (CUPS) — the printer-STATE enum: 3 = idle (READY), 4 = processing (busy but
//     up), 5 = stopped/offline. An idle CUPS printer is 3, NOT 0 — so a `status === 0` test marks
//     every connected Linux printer offline, which was the bug.
// The renderer must not re-implement this; we normalise to a boolean HERE, where process.platform
// is known, and always err toward "ready" (an installed printer that merely reports an unknown
// code is still worth offering — the actual print reports real success/failure anyway).
const printerReady = (status) => {
  const s = Number(status);
  if (!Number.isFinite(s)) return true;
  return process.platform === "win32" ? (s & 0x82) === 0 : s !== 5;
};

// List the system printers the app can reach (used by the Printer screen and the desk picker).
ipcMain.handle("get-printers", async () => {
  try {
    if (!mainWindow || !mainWindow.webContents) return [];
    const printers = await mainWindow.webContents.getPrintersAsync();
    return (printers || []).map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      description: p.description || "",
      status: p.status,
      ready: printerReady(p.status),   // platform-normalised — the field the UI should trust
      isDefault: !!p.isDefault,
    }));
  } catch (e) {
    logError(`Error listing printers: ${e.message}`);
    return [];
  }
});

// Raw ESC/POS to the selected queue — the path receipt printers actually use here (see rawPrint.js).
ipcMain.handle("print-raw", async (_evt, payload) => {
  const { data, deviceName } = payload || {};
  try {
    const bytes = Buffer.from(data && data.length ? data : []);
    const res = await printRaw(deviceName, bytes);
    if (!res.success) logError(`Raw print failed (${deviceName}): ${res.reason}`);
    return res;
  } catch (e) {
    logError(`Raw print threw: ${e.message}`);
    return { success: false, reason: e.message };
  }
});

ipcMain.handle("app-log", async (_evt, payload) => {
  const msg = `[ui] ${payload?.message || ""}`;
  if (payload?.level === "error") logError(msg); else logInfo(msg);
  return true;
});

// Thermal roll geometry. 80mm stock, ~2mm of unprintable edge each side. ROLL_MAX_H_MM is the render
// canvas (tall enough that no slip reflows) and the ceiling for a runaway document; the printed page is
// cut down to the measured content height.
const ROLL_W_MM = 80;
const ROLL_MARGIN_MM = 2;
const ROLL_MIN_H_MM = 60;
const ROLL_MAX_H_MM = 1200;
// Trailing FEED. On a thermal printer the cutter sits ~10-15mm PAST the print head, so a page that
// ends exactly at the last line leaves that line still inside the mechanism — the slip looks cut short
// and the tail never emerges. This blank tail is part of the printed page, so the paper advances far
// enough for the cutter to land on empty roll below the content.
const ROLL_FEED_MM = 16;

// Print the given (inline-styled) HTML silently to a chosen printer (no OS dialog). The receipt/slip
// documents use inline styles, so an offscreen window renders them correctly without the app CSS.
ipcMain.handle("print-html", async (_evt, payload) => {
  const { html, deviceName, widthMm, silent = true } = payload || {};
  if (!html) return { success: false, reason: "no-content" };
  // Roll STOCK width — 58mm receipt printers exist alongside the deployed 80mm ones. The margin is
  // the head's unprintable edge and is the same on both stocks.
  const rollW = Number(widthMm) === 58 ? 58 : ROLL_W_MM;
  return await new Promise((resolve) => {
    let win;
    let settled = false;
    const finish = (r) => { if (settled) return; settled = true; resolve(r); setTimeout(() => { try { win && win.close(); } catch (e) { /* ignore */ } }, 800); };
    try {
      win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    } catch (e) {
      return resolve({ success: false, reason: e.message });
    }
    // Slips print on an 80mm THERMAL ROLL. The page box is set in TWO steps because CSS `@page` has no
    // "as tall as the content" option:
    //   1. render at roll WIDTH with a generous height so nothing is clipped or reflowed,
    //   2. measure what was actually laid out, then restate `@page` at exactly that height.
    // An exact-height page is what makes the driver stop and cut right after the last line instead of
    // feeding a whole sheet. (`size: 80mm auto` looks right but is invalid CSS — a length may not be
    // mixed with the `auto` keyword — so the browser drops the whole declaration and silently falls
    // back to the default paper, which prints an almost-blank 80mm strip off an A4-wide layout.)
    const doc = `<!doctype html><html><head><meta charset="utf-8"><style id="hms-page-box">` +
      `@page{size:${rollW}mm ${ROLL_MAX_H_MM}mm;margin:${ROLL_MARGIN_MM}mm}` +
      `*{-webkit-print-color-adjust:exact;print-color-adjust:exact}` +
      `body{margin:0;font-family:Arial,Helvetica,sans-serif;width:${rollW - ROLL_MARGIN_MM * 2}mm}` +
      `.page-break-after{page-break-after:always;break-after:page}` +
      `</style></head><body>${html}<div style="height:${ROLL_FEED_MM}mm"></div></body></html>`;
    win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(doc)).catch(() => finish({ success: false, reason: "load-failed" }));
    win.webContents.once("did-finish-load", async () => {
      try {
        // Wait for fonts AND images (the hospital logo is a data-URI <img>) before measuring or
        // printing — `did-finish-load` only means the document parsed, and printing an unpainted page
        // is a classic cause of a blank receipt.
        const heightMm = await win.webContents.executeJavaScript(`(async () => {
          try { await document.fonts.ready; } catch (e) {}
          await Promise.all([...document.images].map((img) => img.complete
            ? Promise.resolve()
            : new Promise((r) => { img.onload = img.onerror = r; })));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const b = document.body;
          const px = Math.max(b.scrollHeight, b.getBoundingClientRect().height);
          return px * 25.4 / 96;   // CSS px -> mm at 96dpi
        })()`);

        // Restate the page box at the measured height (plus the margins and a hair of slack).
        //
        // This rewrites the document's OWN <style>. webContents.insertCSS() looks like the natural
        // tool but does NOT work here: an injected stylesheet takes no part in page-box resolution, so
        // the page silently stayed at the render height and the printer fed a metre of blank roll and
        // never reached a cut. Verified by printing to PDF and reading /MediaBox.
        const h = Math.min(ROLL_MAX_H_MM, Math.max(ROLL_MIN_H_MM, Math.ceil(Number(heightMm) || 0) + ROLL_MARGIN_MM * 2 + 2));
        await win.webContents.executeJavaScript(
          `document.getElementById('hms-page-box').firstChild.data =` +
          ` document.getElementById('hms-page-box').firstChild.data.replace(` +
          ` /@page\\{[^}]*\\}/, '@page{size:${rollW}mm ${h}mm;margin:${ROLL_MARGIN_MM}mm}'), true`
        );

        // No default printer chosen: `silent` is false here, so this shows the OS's own
        // printer-picker dialog instead of guessing a device. The dialog is native, independent of
        // this window's (hidden) visibility, and the callback below only fires once the user has
        // printed or cancelled it.
        const opts = { silent, printBackground: true, margins: { marginType: "none" } };
        if (deviceName) opts.deviceName = deviceName;
        win.webContents.print(opts, (success, reason) => finish({ success, reason: reason || null }));
      } catch (e) {
        finish({ success: false, reason: e.message });
      }
    });
    win.webContents.once("did-fail-load", (_e, _c, desc) => finish({ success: false, reason: desc || "load-failed" }));
    // A silent print is fast — 12s catches a genuinely stuck job. A non-silent one waits on the
    // user to see the dialog, pick a printer and click Print, so it needs minutes, not seconds.
    setTimeout(() => finish({ success: false, reason: "timeout" }), silent ? 12000 : 5 * 60 * 1000);
  });
});

// Real paper sizes for full-page government forms (e.g. the Emergency "Daily Progress Report") — as
// opposed to the 80mm thermal roll above, which every other slip/report prints on. `size` is passed
// straight through to Electron's `print`/`printToPDF` (which accept these exact strings); `css` states
// the same size for the page's own `@page` box so the layout doesn't get silently rescaled to fit.
const PAGE_SIZES = {
  A5: { css: "148mm 210mm", size: "A5", margin: 8 },
  A4: { css: "210mm 297mm", size: "A4", margin: 10 },
  Legal: { css: "216mm 356mm", size: "Legal", margin: 10 }, // "A4 big"
};

// ---- INTELLIGENT PAGE FITTING (print-page / save-pdf) --------------------------------------
// A document that overshoots its page by a LITTLE should not spend a second sheet on the tail of a
// table, and a 3-pages-and-one-line report should not emit a page holding one line. After the
// offscreen window has laid the document out, we measure it against the page's content height and,
// within a readability floor, compress the near-miss away with `zoom` (Chromium's zoom reflows at
// the same physical width, so this is a real re-layout — smaller type and tighter lines — not a
// squashed photograph of the A4 layout). Anything that genuinely needs its pages keeps them.
const FIT_MIN_ZOOM = 0.75;      // one-pager floor — below 75%, readability loses to paper
const FIT_MIN_ZOOM_MULTI = 0.85; // multi-page floor — only a GENTLE squeeze may absorb a tail page
const FIT_NEAR_MISS = 1.3;      // ≤ 1.3 pages of content compresses onto one page
const FIT_SLIVER = 0.35;        // a trailing page under 35% full is a tail worth absorbing…

const pageFitScript = (availHMm) => `(() => {
  const availPx = ${availHMm} * 96 / 25.4;
  const doc = document.documentElement, body = document.body;
  const measure = () => Math.max(doc.scrollHeight, Math.ceil(doc.getBoundingClientRect().height));
  const content = measure();
  if (content <= availPx + 1) return { pages: 1, zoom: 1 };
  const pages = content / availPx;
  const whole = Math.floor(pages), frac = pages - whole;
  let target = 0;
  if (pages <= ${FIT_NEAR_MISS}) target = 1;
  else if (frac > 0.005 && frac < ${FIT_SLIVER}) target = whole;
  if (!target) return { pages, zoom: 1 };
  const floor = target === 1 ? ${FIT_MIN_ZOOM} : ${FIT_MIN_ZOOM_MULTI};
  // The print engine keeps rows/keep-together blocks whole across page breaks, so every boundary
  // can waste up to ~a row of height that a flat screen measurement never sees. Budget for it.
  const budget = target * availPx - (target - 1) * 36 - 4;
  let z = budget / content;
  if (z < floor) return { pages, zoom: 1 };
  z = Math.min(1, z) - 0.005;
  body.style.zoom = String(z);
  for (let i = 0; i < 10; i += 1) {
    if (measure() <= budget) break;
    z -= 0.01;
    if (z < floor) { body.style.zoom = ""; return { pages, zoom: 1 }; }
    body.style.zoom = String(z);
  }
  return { pages, zoom: z };
})()`;

// Render inline-styled HTML at a real, fixed page size in an offscreen window, resolving once loaded
// (fonts + images settled) and page-fitted. Shared by print-page and save-pdf below — they differ
// only in what they do with the rendered window.
const renderPageWindow = (html, pageSize, { landscape = false, marginMm, fit = true } = {}) => new Promise((resolve, reject) => {
  const { css, margin } = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
  // Orientation flips the page box; margins may be overridden by the hospital's print policy.
  const cssSize = landscape ? css.split(" ").reverse().join(" ") : css;
  const useMargin = Number.isFinite(marginMm) ? marginMm : margin;
  // The content box left inside one page. The WIDTH is stated on <body> so the offscreen window
  // lays the document out at the printed width — otherwise the default ~800px window width makes it
  // reflow taller, the fit pass under-counts pages, and a "fitted" document spills a second sheet.
  const pageWMm = parseFloat(cssSize.split(" ")[0]) || 210;
  const pageHMm = parseFloat(cssSize.split(" ")[1]) || 297;
  const contentWMm = Math.max(30, pageWMm - 2 * useMargin);
  const availHMm = Math.max(40, pageHMm - 2 * useMargin);
  let win;
  try {
    win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  } catch (e) {
    return reject(e);
  }
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>` +
    `@page{size:${cssSize};margin:${useMargin}mm}` +
    `*{-webkit-print-color-adjust:exact;print-color-adjust:exact}` +
    `html,body{margin:0;font-family:Arial,Helvetica,sans-serif}` +
    `body{width:${contentWMm}mm}` +
    `</style></head><body>${html}</body></html>`;
  win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(doc)).catch((e) => reject(e));
  win.webContents.once("did-finish-load", async () => {
    try {
      await win.webContents.executeJavaScript(`(async () => {
        try { await document.fonts.ready; } catch (e) {}
        await Promise.all([...document.images].map((img) => img.complete
          ? Promise.resolve()
          : new Promise((r) => { img.onload = img.onerror = r; })));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      if (fit) {
        // Best-effort: a failed fit pass must never cost the print itself.
        try { await win.webContents.executeJavaScript(pageFitScript(availHMm)); } catch (e) { /* print unfitted */ }
      }
      resolve(win);
    } catch (e) { reject(e); }
  });
  win.webContents.once("did-fail-load", (_e, _c, desc) => reject(new Error(desc || "load-failed")));
});

// Print inline-styled HTML at a real page size (A5/A4/Legal), silently, to an explicitly chosen
// printer — used by the government-form print/download picker, where the printer was already picked
// in-app, so a second OS dialog would be redundant. Distinct from print-html above, which always uses
// the 80mm thermal-roll geometry for ordinary receipts/slips.
ipcMain.handle("print-page", async (_evt, payload) => {
  const { html, deviceName, pageSize = "A4", landscape = false, copies = 1, marginMm, fit } = payload || {};
  if (!html) return { success: false, reason: "no-content" };
  let win;
  try {
    win = await renderPageWindow(html, pageSize, { landscape: !!landscape, marginMm, fit: fit !== false });
    const { size } = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
    const opts = {
      silent: true, printBackground: true, margins: { marginType: "none" }, pageSize: size,
      landscape: !!landscape,
      copies: Math.min(5, Math.max(1, parseInt(copies, 10) || 1)),
    };
    if (deviceName) opts.deviceName = deviceName;
    return await new Promise((resolve) => {
      win.webContents.print(opts, (success, reason) => resolve({ success, reason: reason || null }));
    });
  } catch (e) {
    logError(`Page print failed: ${e.message}`);
    return { success: false, reason: e.message };
  } finally {
    setTimeout(() => { try { win && win.close(); } catch (e) { /* ignore */ } }, 800);
  }
});

// Render inline-styled HTML to a PDF at a real page size and let the user Save As — used by the same
// government-form picker as print-page.
ipcMain.handle("save-pdf", async (_evt, payload) => {
  const { html, pageSize = "A4", filename = "report.pdf", landscape = false, marginMm, fit } = payload || {};
  if (!html) return { success: false, reason: "no-content" };
  let win;
  try {
    win = await renderPageWindow(html, pageSize, { landscape: !!landscape, marginMm, fit: fit !== false });
    const { size } = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
    const data = await win.webContents.printToPDF({ pageSize: size, printBackground: true, margins: { marginType: "none" }, landscape: !!landscape });
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Save PDF", defaultPath: filename, filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (canceled || !filePath) return { success: false, reason: "cancelled" };
    await fs.promises.writeFile(filePath, data);
    return { success: true, path: filePath };
  } catch (e) {
    logError(`Save PDF failed: ${e.message}`);
    return { success: false, reason: e.message };
  } finally {
    setTimeout(() => { try { win && win.close(); } catch (e) { /* ignore */ } }, 800);
  }
});

// -------------------------------
// Global error handling
// -------------------------------
process.on("uncaughtException", (error) => {
  logError("Uncaught Exception:");
  if (error?.stack) logError(error.stack);
  showErrorDialog(`An unexpected error occurred: ${error.message}`);
  app.quit();
});

process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  logError(`Unhandled Rejection: ${msg}`);
});
