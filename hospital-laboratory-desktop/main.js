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
const { app, BrowserWindow, screen, ipcMain, shell, safeStorage, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const http = require("http");
const { registerDeskUpdates } = require("./updater/desk");
const sessionVault = require("./updater/sessionVault");
const { printRaw: sendRawPrint } = require("./rawPrint");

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

// Per-machine printer preferences (default printer, roll width, slip format…) — the Printer screen
// reads/writes this. Same small-JSON-file pattern as user.json/server.json above.
ipcMain.handle("save-client-settings", (_e, clientSettings) => { try { writeJson("client-settings.json", clientSettings || null); return { success: true }; } catch (e) { log("error", `save-client-settings: ${e.message}`); return { success: false, error: e.message }; } });
ipcMain.handle("get-client-settings", () => readJson("client-settings.json", null));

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

// ---- printing -------------------------------------------------------------------------------------------------------
// Printer-STATE normalisation differs by OS:
//   • Windows — a bitmask; PRINTER_STATUS_PAUSED (0x01) / PRINTER_STATUS_ERROR (0x02) mean not ready.
//   • Linux/macOS (CUPS) — the printer-STATE enum: 3 = idle (READY), 4 = processing, 5 = stopped. An
//     idle CUPS printer is 3, NOT 0, so a `status === 0` test marks every connected Linux printer
//     offline. Always err toward "ready" — the actual print reports real success/failure anyway.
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
      ready: printerReady(p.status),
      isDefault: !!p.isDefault,
    }));
  } catch (e) {
    log("error", `Error listing printers: ${e.message}`);
    return [];
  }
});

// Raw ESC/POS to the selected queue (Windows only — see rawPrint.js).
ipcMain.handle("print-raw", async (_evt, payload) => {
  const { data, deviceName } = payload || {};
  try {
    const bytes = Buffer.from(data && data.length ? data : []);
    const res = await sendRawPrint(deviceName, bytes);
    if (!res.success) log("error", `Raw print failed (${deviceName}): ${res.reason}`);
    return res;
  } catch (e) {
    log("error", `Raw print threw: ${e.message}`);
    return { success: false, reason: e.message };
  }
});

// Thermal roll geometry. 80mm stock by default (58mm supported per machine), ~2mm of unprintable
// edge each side. ROLL_MAX_H_MM is the render canvas (tall enough that no slip reflows) and the
// ceiling for a runaway document; the printed page is cut down to the measured content height.
const ROLL_W_MM = 80;
const ROLL_MARGIN_MM = 2;
const ROLL_MIN_H_MM = 60;
const ROLL_MAX_H_MM = 1200;
// Trailing FEED. On a thermal printer the cutter sits ~10-15mm PAST the print head, so a page that
// ends exactly at the last line leaves that line still inside the mechanism — the slip looks cut
// short and the tail never emerges. This blank tail is part of the printed page, so the paper
// advances far enough for the cutter to land on empty roll below the content.
const ROLL_FEED_MM = 16;

// Print the given (inline-styled) HTML silently to a chosen printer (no OS dialog). The receipt/slip
// documents use inline styles, so an offscreen window renders them correctly without the app CSS.
ipcMain.handle("print-html", async (_evt, payload) => {
  const { html, deviceName, widthMm, silent = true } = payload || {};
  if (!html) return { success: false, reason: "no-content" };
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
        // printing — `did-finish-load` only means the document parsed.
        const heightMm = await win.webContents.executeJavaScript(`(async () => {
          try { await document.fonts.ready; } catch (e) {}
          await Promise.all([...document.images].map((img) => img.complete
            ? Promise.resolve()
            : new Promise((r) => { img.onload = img.onerror = r; })));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const b = document.body;
          const px = Math.max(b.scrollHeight, b.getBoundingClientRect().height);
          return px * 25.4 / 96;
        })()`);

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
// opposed to the 80mm thermal roll above, which every other slip/report prints on.
const PAGE_SIZES = {
  A5: { css: "148mm 210mm", size: "A5", margin: 8 },
  A4: { css: "210mm 297mm", size: "A4", margin: 10 },
  Legal: { css: "216mm 356mm", size: "Legal", margin: 10 },
};

const FIT_MIN_ZOOM = 0.75;
const FIT_MIN_ZOOM_MULTI = 0.85;
const FIT_NEAR_MISS = 1.3;
const FIT_SLIVER = 0.35;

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
// (fonts + images settled) and page-fitted. Shared by print-page and save-pdf below.
const renderPageWindow = (html, pageSize, { landscape = false, marginMm, fit = true } = {}) => new Promise((resolve, reject) => {
  const { css, margin } = PAGE_SIZES[pageSize] || PAGE_SIZES.A4;
  const cssSize = landscape ? css.split(" ").reverse().join(" ") : css;
  const useMargin = Number.isFinite(marginMm) ? marginMm : margin;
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
        try { await win.webContents.executeJavaScript(pageFitScript(availHMm)); } catch (e) { /* print unfitted */ }
      }
      resolve(win);
    } catch (e) { reject(e); }
  });
  win.webContents.once("did-fail-load", (_e, _c, desc) => reject(new Error(desc || "load-failed")));
});

// Print inline-styled HTML at a real page size (A5/A4/Legal), silently, to an explicitly chosen
// printer — used by the government-form print/download picker. Distinct from print-html above,
// which always uses the 80mm thermal-roll geometry for ordinary receipts/slips.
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
    log("error", `Page print failed: ${e.message}`);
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
    log("error", `Save PDF failed: ${e.message}`);
    return { success: false, reason: e.message };
  } finally {
    setTimeout(() => { try { win && win.close(); } catch (e) { /* ignore */ } }, 800);
  }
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
