/**
 * Persisted environment selection. The Super Admin can pick Local / Test / Production from the System
 * screen; the choice is written here (writable app-data, survives reinstalls) and read by db/config.js
 * at startup — taking precedence over HMS_ENV in .env. Switching environments needs an app restart,
 * because the local PouchDB paths and CouchDB sync are wired up once at boot.
 */
const fs = require("fs");
const path = require("path");
const { appDataBase, ensureDir } = require("./paths");

const FILE = path.join(appDataBase, "env.json");
const VALID = ["local", "test", "production"];

/** The persisted environment override, or null if none/invalid. */
function getOverride() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
    const env = (raw && raw.env ? String(raw.env) : "").toLowerCase();
    return VALID.includes(env) ? env : null;
  } catch (e) {
    return null;
  }
}

/** Persist the environment override. Returns the normalized value written. */
function setOverride(env) {
  const v = String(env || "").toLowerCase();
  if (!VALID.includes(v)) throw new Error("env must be one of: " + VALID.join(", "));
  ensureDir(appDataBase);
  fs.writeFileSync(FILE, JSON.stringify({ env: v }, null, 2), { encoding: "utf8" });
  return v;
}

module.exports = { getOverride, setOverride, FILE, VALID };
