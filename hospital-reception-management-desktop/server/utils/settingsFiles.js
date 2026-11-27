/**
 * The two settings files a hospital may change, `.env` and `system-config.json`, live in the DATA folder (utils/paths),
 * not in the program folder: an update or reinstall replaces the program folder and everything in it.
 *
 * Older versions kept them beside the server code. On an installed app we copy what an older version left behind, once,
 * and never over a file that is already in the data folder:
 *   Windows  the installer copies them before it removes the old version (installers/installer.nsh)
 *   .deb     the package saves them to LINUX_SAVED_DIR before it unpacks (installers/linux-preinstall.sh)
 */
const fs = require("fs");
const path = require("path");

const SETTINGS_FILES = [".env", "system-config.json"];
const LINUX_SAVED_DIR = "/var/backups/hospital-reception-management-system";

/** Copy settings found in `sources` (first one wins) into `dataDir`. Returns what was copied. */
const adoptSettings = ({ dataDir, sources, log = () => {} }) => {
  const copied = [];
  for (const name of SETTINGS_FILES) {
    const target = path.join(dataDir, name);
    if (fs.existsSync(target)) continue;
    const from = sources.map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file));
    if (!from) continue;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.copyFileSync(from, target, fs.constants.COPYFILE_EXCL);
      copied.push({ name, from });
      log(`[Settings] Kept ${name} from ${from} in the data folder.`);
    } catch (e) {
      log(`[Settings] Could not copy ${from}: ${e.message}`);
    }
  }
  return copied;
};

/**
 * Which `.env` files to load, most important first (a value already set is never replaced). The built-in defaults are
 * only for a computer with no settings file at all, so that carried-over settings behave exactly as they did before.
 */
const envFiles = ({ dataDir, programDir }) => {
  const own = [path.join(dataDir, ".env"), path.join(programDir, ".env")].filter((file) => fs.existsSync(file));
  if (own.length) return own;
  return [path.join(programDir, "defaults.env")].filter((file) => fs.existsSync(file));
};

/** Run once, before anything reads a setting. */
const prepareSettings = ({ dataDir, programDir, packaged, platform = process.platform, savedDir = LINUX_SAVED_DIR, log = console.log }) => {
  if (packaged) adoptSettings({ dataDir, sources: [programDir, ...(platform === "linux" ? [savedDir] : [])], log });
  const files = envFiles({ dataDir, programDir });
  for (const file of files) {
    require("dotenv").config({ path: file });
    log(`[Settings] Loaded ${file}`);
  }
  if (!files.length) log("[Settings] No settings file found, using built-in values.");
  return files;
};

module.exports = { SETTINGS_FILES, LINUX_SAVED_DIR, adoptSettings, envFiles, prepareSettings };
