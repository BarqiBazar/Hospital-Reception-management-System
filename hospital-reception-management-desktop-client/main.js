const setupEvents = require("./installers/setupEvents");
if (setupEvents.handleSquirrelEvent()) {
  return;
}

const { app, BrowserWindow, screen, ipcMain, dialog, Menu, shell, safeStorage } = require("electron");
const sessionVault = require("./updater/sessionVault");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { logInfo, logError, getLogPath } = require("./logger");
const { printRaw } = require("./rawPrint");
const { registerDeskUpdates } = require("./updater/desk");

// -------------------------------
// App-scoped state
// -------------------------------
let store;
let mainWindow;

// -------------------------------
// Paths
// -------------------------------
let appDataPath;
if (process.platform === "win32") {
  appDataPath = path.join(process.env.APPDATA, "clinic-management-system-client", "client");
} else {
  appDataPath = path.join(os.homedir(), ".clinic-management-system-client", "client");
}
// (Kept for compatibility if referenced elsewhere; not used here)
const serverUrlFile = path.join(appDataPath, "serverUrl.json");

// -------------------------------
// Electron-Store helpers
// -------------------------------
async function ensureStore() {
  if (!store) await loadStore();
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
    if (!store) throw new Error("Store is not initialized");
    const normalized =
      typeof serverIp === "string" ? serverIp.trim().replace(/\/+$/g, "") : "";
    if (!normalized) {
      logInfo("saveServerUrl called with empty/undefined value; ignoring.");
      return;
    }
    console.log("Saving Server URL:", normalized);

    store.set("serverUrl", normalized);
    // Force sync and verify
    const verify = store.get("serverUrl", "");
    if (verify !== normalized) {
      console.log("Verification mismatch:", verify, "vs", normalized);
      logError("Server URL verification mismatch after saving.");
    } else {
      logInfo(`Server URL saved and verified: ${normalized}`);
    }
  } catch (error) {
    logError(`Error saving server URL: ${error.message}`);
  }
}

function getServerUrl() {
  try {
    if (!store) throw new Error("Store is not initialized");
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
// Menu (optional)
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

// -------------------------------
// Window
// -------------------------------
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
      // Dev only: allow the :5174 renderer to reach the LAN server cross-origin. Stays true (secure)
      // in packaged builds.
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
// Dialog helper
// -------------------------------
function showErrorDialog(message) {
  dialog.showErrorBox("Error", message);
}

// -------------------------------
// Single instance lock (safer)
// -------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// -------------------------------
// Updates: fetched from the server PC, installed from the sign-in screen
// -------------------------------
registerDeskUpdates({
  appName: "client",
  packageName: "hospital-reception-management-system-client",
  electronApp: app,
  ipcMain,
  getServerUrl: async () => { await ensureStore(); return getServerUrl(); },
  log: logInfo,
});

// -------------------------------
// App lifecycle
// -------------------------------
app.whenReady().then(async () => {
  createWindow();

  try {
    await loadStore();
    // createCustomMenu();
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
    return null;
  }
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
    // Return confirmation for front-end
    const confirmed = getServerUrl();
    return { success: true, saved: confirmed };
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

ipcMain.handle("get-log-path", () => {
  try {
    return typeof getLogPath === "function" ? getLogPath() : null;
  } catch (e) {
    logError(`Error getting log path: ${e.message}`);
    return null;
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

// Auto-discover the HRMS server on the LAN by scanning the local /24 subnet(s) on the HRMS port.
// Returns { url, self } — `self:true` means this machine is the server (localhost).
// Fast LAN discovery: broadcast "HMS_DISCOVER" on UDP 8100 and collect the servers that answer with
// their LAN URL. Much faster and more reliable than a 254-address TCP scan (used as the fallback).
function udpDiscover(timeout = 1200) {
  return new Promise((resolve) => {
    let sock;
    try {
      const dgram = require("dgram");
      const PORT = 8100;
      sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      const found = new Set();
      let done = false;
      const finish = () => { if (done) return; done = true; try { sock.close(); } catch { /* ignore */ } resolve([...found]); };
      sock.on("error", () => finish());
      sock.on("message", (msg) => {
        try { const d = JSON.parse(`${msg}`); if (d && d.hms && d.url) found.add(d.url); } catch { /* ignore */ }
      });
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch { /* ignore */ }
        const payload = Buffer.from("HMS_DISCOVER");
        const targets = new Set(["255.255.255.255"]);
        const ifaces = os.networkInterfaces();
        for (const list of Object.values(ifaces)) {
          for (const ni of list || []) {
            if (ni.family === "IPv4" && !ni.internal && ni.address && ni.netmask) {
              const ip = ni.address.split(".").map(Number);
              const mask = ni.netmask.split(".").map(Number);
              const bc = ip.map((o, i) => (o & mask[i]) | (~mask[i] & 255)).join(".");
              targets.add(bc);
            }
          }
        }
        for (const t of targets) { try { sock.send(payload, PORT, t); } catch { /* ignore */ } }
        setTimeout(finish, timeout);
      });
    } catch { resolve([]); }
  });
}

ipcMain.handle("discover-server", async () => {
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

    // 1b) Fast path — ask the LAN via the UDP beacon (server auto-answers with its IP).
    const beacon = await udpDiscover(1000);
    if (beacon.length) return { url: beacon[0], self: false };

    // 2) Fallback: candidate hosts from the local /24 subnets (gateway .1 first).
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

// Discover ALL HRMS servers on the LAN (for the login dropdown). Returns every host that responds on
// port 8100, plus whether this machine itself is a server.
ipcMain.handle("discover-servers", async () => {
  const http = require("http");
  const PORT = 8100;
  const probe = (host, timeout = 500) =>
    new Promise((resolve) => {
      const req = http.request({ host, port: PORT, path: "/", method: "GET", timeout }, (res) => { res.resume(); resolve(`http://${host}:${PORT}`); });
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.on("error", () => resolve(null));
      req.end();
    });
  try {
    const self = await probe("127.0.0.1", 400);

    // Fast path — collect everything the UDP beacon returns.
    const servers = await udpDiscover(1200);
    if (servers.length) return { servers, self: !!self };

    // Fallback: subnet scan when UDP is unavailable/blocked.
    const bases = new Set();
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const ni of list || []) {
        if (ni.family === "IPv4" && !ni.internal) bases.add(ni.address.split(".").slice(0, 3).join("."));
      }
    }
    const candidates = [];
    for (const base of bases) { candidates.push(`${base}.1`); for (let i = 2; i <= 254; i++) candidates.push(`${base}.${i}`); }
    let idx = 0;
    const workers = Array.from({ length: Math.min(50, candidates.length) }, async () => {
      while (idx < candidates.length && servers.length < 12) {
        const host = candidates[idx++];
        const url = await probe(host, 500);
        if (url && !servers.includes(url)) servers.push(url);
      }
    });
    await Promise.all(workers);
    return { servers, self: !!self };
  } catch (error) {
    logError(`Error discovering servers: ${error.message}`);
    return { servers: [], self: false };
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

// Thermal roll geometry. 80mm stock by default (58mm supported per machine), ~2mm of unprintable
// edge each side. ROLL_MAX_H_MM is the render canvas (tall enough that no slip reflows) and the
// ceiling for a runaway document; the printed page is cut down to the measured content height.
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
                                // …but only when the squeeze stays above FIT_MIN_ZOOM_MULTI, so a
                                // legitimately-used last page is never crushed to save it.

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
  // can waste up to ~a row of height that a flat screen measurement never sees. Budget for it —
  // otherwise a document measured as "exactly N pages" still spills a few lines onto page N+1.
  const budget = target * availPx - (target - 1) * 36 - 4;
  let z = budget / content;
  if (z < floor) return { pages, zoom: 1 };
  z = Math.min(1, z) - 0.005;
  body.style.zoom = String(z);
  // Zoom reflows the text, so the shrunken document is NOT exactly content×z — re-measure and
  // nudge down until it truly fits the budget (or hits the readability floor).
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
  // The content box left inside one page. The WIDTH is stated on <body> below so the offscreen
  // window lays the document out at the printed width — the window is ~800px wide by default, and a
  // document measured at 800px reflows TALLER at the page's real width, which made the fit pass
  // under-count pages and let a "fitted" document spill onto an extra sheet.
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
