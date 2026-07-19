/**
 * Writable app-data locations (outside the app bundle, so they survive reinstalls and work when the
 * packaged app's own folder is read-only). Mirrors the base used for the PouchDB databases.
 */
const path = require("path");
const os = require("os");
const fs = require("fs");

const appDataBase = process.platform === "win32"
  ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "hospital-reception-management-system", "server")
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "hospital-reception-management-system", "server");

const ensureDir = (dir) => {
  try { if (dir && !fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); return true; }
  catch (e) { return false; }
};

ensureDir(appDataBase);

module.exports = { appDataBase, ensureDir };
