/**
 * Laboratory app (Electron shell).
 *
 * A separate Windows application for the Laboratory Technician (the Super Admin uses the Server Station). It has NO server and NO database of
 * its own: it shows the Laboratory screens (built from this project's own src/ with `npm run build-interface`) and
 * talks over HTTP to the SAME HMS server and the SAME login that every other HMS station uses. All laboratory data
 * therefore stays on the HMS Server PC, permissions are enforced by that server, and the Laboratory module's backup
 * covers it.
 *
 * Sign-in data and the server address are small JSON files in the app's own user-data folder. The one runtime
 * dependency is the updater (updater/, copied from shared/updater).
 */
const { app, BrowserWindow, screen, ipcMain, shell, safeStorage } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { registerDeskUpdates } = require("./updater/desk");
const sessionVault = require("./updater/sessionVault");

// SECURITY: an INSTALLED app never honours it (it would load any page with web security off and the preload bridge).
const DEV_SERVER_URL = app.isPackaged ? "" : (process.env.LAB_DEV_SERVER_URL || "");
const DEV_TOOLS = !app.isPackaged;               // developer tools only while developing
const SERVER_PORT = 8100;

let mainWindow = null;

// ---- storage: small JSON files in this app's own folder -------------------------------------------------------
const dataDir = () => app.getPath("userData");
const fileOf = (name) => path.join(dataDir(), name);
const readJson = (name, fallback) => { try { return JSON.parse(fs.readFileSync(fileOf(name), "utf8")); } catch (e) { return fallback; } };
const writeJson = (name, value) => {
  fs.mkdirSync(dataDir(), { recursive: true });
  const tmp = `${fileOf(name)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, fileOf(name));
};

// ---- log (plain text file, one per day) -------------------------------------------------------------------------
const log = (level, message) => {
  try {
    const dir = path.join(dataDir(), "logs");
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    fs.appendFileSync(path.join(dir, `lab-${day}.log`), `${new Date().toISOString()} [${level}] ${String(message).slice(0, 2000)}\n`);
  } catch (e) { /* logging must never crash the app */ }
};

// ---- IPC ----------------------------------------------------------------------------------------------------------
// The login token is saved encrypted (never the password).
ipcMain.handle("save-user-data", (_e, userData) => { try { writeJson("user.json", sessionVault.seal(safeStorage, userData || null)); return { success: true }; } catch (e) { log("error", `save-user-data: ${e.message}`); return { success: false, error: e.message }; } });
const loadUser = () => {
  const { value, upgrade } = sessionVault.open(safeStorage, readJson("user.json", null));
  if (upgrade) { try { writeJson("user.json", sessionVault.seal(safeStorage, value)); } catch (e) { /* stays readable as before */ } }   // an older plain-text session is re-saved encrypted
  return value;
};
ipcMain.handle("get-user-data", () => loadUser());
// "Stay signed in" unticked at sign-in: the session is forgotten when the app closes.
app.on("before-quit", () => { try { if (!sessionVault.keepOnExit(loadUser())) fs.rmSync(fileOf("user.json"), { force: true }); } catch (e) { /* never block quitting */ } });
// ---- Saved logins: "Save this login on this PC" (see the reception apps). Sealed list in logins.json; the list answered to the
// sign-in screen holds names only, and a password is handed out for the one name that was picked.
const cleanLogin = (v) => {
  const username = typeof v?.username === "string" ? v.username.trim() : "";
  const password = typeof v?.password === "string" ? v.password : "";
  if (!username || username.length > 60 || !password || password.length > 200) return null;
  return { username, password };
};
const readLogins = () => { const { value } = sessionVault.open(safeStorage, readJson("logins.json", null)); return Array.isArray(value) ? value : []; };
const writeLogins = (list) => writeJson("logins.json", sessionVault.seal(safeStorage, list));
ipcMain.handle("saved-logins:available", () => sessionVault.canSeal(safeStorage));
ipcMain.handle("saved-logins:match", (_e, text) => { try { return sessionVault.matchLogins(readLogins(), text); } catch (e) { return []; } });
ipcMain.handle("saved-logins:password", (_e, username) => { try { return sessionVault.passwordFor(readLogins(), username); } catch (e) { return null; } });
ipcMain.handle("saved-logins:save", (_e, login) => {
  try {
    const clean = cleanLogin(login);
    if (!clean) return { success: false, error: "invalid" };
    if (!sessionVault.canSeal(safeStorage)) return { success: false, error: "encryption-unavailable" };   // never save a password in plain text
    writeLogins(sessionVault.upsertLogin(readLogins(), clean));
    return { success: true };
  } catch (e) { log("error", `saved-logins:save: ${e.message}`); return { success: false, error: "failed" }; }
});
ipcMain.handle("saved-logins:forget", (_e, username) => { try { writeLogins(sessionVault.forgetLogin(readLogins(), username)); return { success: true }; } catch (e) { return { success: false }; } });
ipcMain.handle("delete-user-data", () => { try { fs.rmSync(fileOf("user.json"), { force: true }); return { success: true }; } catch (e) { return { success: false, error: e.message }; } });

const normalizeUrl = (raw) => {
  let s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s.replace(/\/+$/g, "");
};
ipcMain.handle("save-server-url", (_e, serverIp) => {
  const url = normalizeUrl(serverIp);
  if (!url) return { success: false, error: "empty address" };
  try { writeJson("server.json", { url }); return { success: true, saved: url }; } catch (e) { return { success: false, error: e.message }; }
});
ipcMain.handle("get-server-url", () => (readJson("server.json", {}) || {}).url || "");

const probe = (url) => new Promise((resolve) => {
  try {
    const u = new URL(url);
    const req = http.request({ host: u.hostname, port: u.port || SERVER_PORT, path: "/", method: "GET", timeout: 700 }, (res) => { res.resume(); resolve(true); });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
    req.end();
  } catch (e) { resolve(false); }
});
// The Laboratory app only checks the address it already knows and this PC; the user can type any other address.
ipcMain.handle("discover-servers", async () => {
  const saved = (readJson("server.json", {}) || {}).url || "";
  const candidates = [...new Set([saved, `http://localhost:${SERVER_PORT}`].filter(Boolean))];
  const servers = [];
  for (const c of candidates) if (await probe(c)) servers.push(c);
  return { servers, self: false };
});

ipcMain.handle("app-log", (_e, payload) => { log((payload && payload.level) || "info", (payload && payload.message) || ""); return true; });
ipcMain.handle("get-log-path", () => path.join(dataDir(), "logs"));
ipcMain.handle("open-external", async (_e, url) => {
  try { const u = new URL(String(url)); if (u.protocol === "https:" || u.protocol === "http:") { await shell.openExternal(u.toString()); return true; } } catch (e) { /* ignore */ }
  return false;
});

// ---- updates: fetched from the server PC, installed from the sign-in screen ----------------------------------------
registerDeskUpdates({
  appName: "lab",
  packageName: "hospital-laboratory-desktop",
  electronApp: app,
  ipcMain,
  getServerUrl: () => (readJson("server.json", {}) || {}).url || "",
  log: (message) => log("info", message),
});

// ---- window -------------------------------------------------------------------------------------------------------
const pagePath = () => path.join(__dirname, "interface-dist", "index.html");

function createWindow() {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width, height, title: "Hospital Management System", autoHideMenuBar: false, icon: path.join(__dirname, "assets", "icon.ico"),
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: path.join(__dirname, "preload.js"), webSecurity: !DEV_SERVER_URL, devTools: DEV_TOOLS },
  });
  // Only a generated report PDF (a blob: URL made by this page) may open in its own window; everything else is refused.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => (url.startsWith("blob:")
    ? { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: DEV_TOOLS } } }
    : { action: "deny" }));
  mainWindow.webContents.on("will-navigate", (e, target) => {
    const ok = target.startsWith("file://") || (DEV_SERVER_URL && target.startsWith(DEV_SERVER_URL));
    if (!ok) e.preventDefault();
  });
  mainWindow.on("closed", () => { mainWindow = null; });
  if (DEV_SERVER_URL) return mainWindow.loadURL(`${DEV_SERVER_URL.replace(/\/+$/, "")}/index.html`);
  if (!fs.existsSync(pagePath())) {
    log("error", `Interface not built: ${pagePath()}`);
    return mainWindow.loadURL(`data:text/html,${encodeURIComponent("<h3 style='font-family:sans-serif'>The Laboratory interface is not built yet. Run: npm run build-interface</h3>")}`);
  }
  return mainWindow.loadFile(pagePath());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(() => {
    createWindow();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
