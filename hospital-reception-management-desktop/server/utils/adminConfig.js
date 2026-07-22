/**
 * Small persisted admin config (writable app-data). Currently holds the "danger-zone" passkey that
 * guards sensitive System actions: switching environment, copying Production→Test, and resetting the
 * local database. Stored outside the app bundle so it survives reinstalls and can be changed from the
 * UI without touching code. Default passkey is set on first use.
 */
const fs = require("fs");
const path = require("path");
const { appDataBase, ensureDir } = require("./paths");

const FILE = path.join(appDataBase, "admin.json");
const DEFAULT_PASSKEY = "khurrum@1234";

const read = () => {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")) || {}; }
  catch (e) { return {}; }
};

/** The effective danger-zone passkey (custom if set, else the default). */
const getPasskey = () => {
  const pk = read().passkey;
  return pk && String(pk).length ? String(pk) : DEFAULT_PASSKEY;
};

/** Persist a new passkey. */
const setPasskey = (pk) => {
  const v = String(pk || "");
  if (v.length < 4) throw new Error("Passkey must be at least 4 characters.");
  const cfg = read();
  cfg.passkey = v;
  ensureDir(appDataBase);
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2), { encoding: "utf8" });
  return true;
};

/** True if the supplied passkey matches. */
const verify = (pk) => String(pk || "") === getPasskey();

/** True while the default passkey is still in use (UI can nudge the admin to change it). */
const isDefault = () => getPasskey() === DEFAULT_PASSKEY;

module.exports = { getPasskey, setPasskey, verify, isDefault, FILE };
