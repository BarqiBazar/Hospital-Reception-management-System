/**
 * A copy of the databases, taken when a different app version is about to open them for the first time.
 *
 * Must run BEFORE anything requires db/config: requiring it opens (and may move) the databases. So this file depends on
 * nothing but Node, and is called by main.js ahead of the server.
 *
 *   <data folder>/backups/pre-update/from-<old>-to-<new>/
 *
 * Rules: a finished copy is never overwritten (if the new version fails after touching the data, the next start must not
 * replace the good copy with the damaged one); a copy is only given its real name once complete; if it cannot be taken
 * the caller must not start the server.
 */
const fs = require("fs");
const path = require("path");

const MARKER = "app-version.json";
const SETTINGS = [".env", "system-config.json", "env.json", "jwt.secret", "backup-config.json", "lm-backup-config.json"];
const KEEP = 3;
const SPARE_BYTES = 200 * 1024 * 1024;

const readVersion = (base) => {
  try { return String(JSON.parse(fs.readFileSync(path.join(base, MARKER), "utf8")).version || ""); }
  catch (e) { return ""; }
};

const writeVersion = (base, version) => {
  const file = path.join(base, MARKER);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version, since: new Date().toISOString() }, null, 2));
  fs.renameSync(`${file}.tmp`, file);
};

const sizeOf = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((total, entry) => {
  const full = path.join(dir, entry.name);
  return total + (entry.isDirectory() ? sizeOf(full) : fs.statSync(full).size);
}, 0);

// LOCK files are empty markers held open by a running database; they are not data.
const copyTree = (from, to) => {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name === "LOCK") continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else fs.copyFileSync(source, target);
  }
};

const freeBytesAt = (dir) => {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; }
  catch (e) { return null; }                     // unknown: let the copy itself fail if the disk is full
};

const prune = (folder, keep) => {
  const copies = fs.readdirSync(folder, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith("from-") && !e.name.endsWith(".partial"))
    .map((e) => path.join(folder, e.name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || b.localeCompare(a));
  for (const old of copies.slice(Math.max(1, keep))) fs.rmSync(old, { recursive: true, force: true });
};

/** @returns {{taken: boolean, folder?: string}} Throws if a copy is needed and cannot be made. */
const backupOnVersionChange = ({ base, version, freeBytes = freeBytesAt, keep = KEEP, log = console.log }) => {
  if (!base || !version) throw new Error("backupOnVersionChange needs a data folder and a version");
  const previous = readVersion(base);
  if (previous === version) return { taken: false };

  const databases = path.join(base, "databases");
  if (!fs.existsSync(databases) || !fs.readdirSync(databases).length) {
    fs.mkdirSync(base, { recursive: true });
    writeVersion(base, version);                 // a new installation: nothing to save
    return { taken: false };
  }

  const root = path.join(base, "backups", "pre-update");
  const folder = path.join(root, `from-${previous || "unknown"}-to-${version}`);
  if (fs.existsSync(folder)) {
    writeVersion(base, version);
    return { taken: false, folder };
  }

  const needed = sizeOf(databases) + SPARE_BYTES;
  const free = freeBytes(base);
  if (free !== null && free < needed) {
    throw new Error(`Not enough free disk space to save a copy of the data before updating (need about ${Math.ceil(needed / 1048576)} MB, ${Math.floor(free / 1048576)} MB free).`);
  }

  const partial = `${folder}.partial`;
  fs.rmSync(partial, { recursive: true, force: true });     // left by an interrupted attempt
  copyTree(databases, path.join(partial, "databases"));
  for (const name of SETTINGS) {
    const file = path.join(base, name);
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(partial, name));
  }
  fs.renameSync(partial, folder);
  writeVersion(base, version);
  log(`[Update] Saved a copy of the data to ${folder}`);
  try { prune(root, keep); } catch (e) { log(`[Update] Could not remove old data copies: ${e.message}`); }
  return { taken: true, folder };
};

module.exports = { backupOnVersionChange, readVersion, sizeOf, MARKER };
