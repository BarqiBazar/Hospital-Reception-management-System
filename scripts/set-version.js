#!/usr/bin/env node
/**
 * One version number for the whole system: the four apps, the server, and their lock files.
 * An update is only offered when the number goes up, and desks are matched to the server by it.
 *
 *   node scripts/set-version.js 1.2.0
 *   node scripts/set-version.js --check        every file carries the same number (exit 1 if not)
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PACKAGES = [
  ".",
  "hospital-reception-management-desktop",
  "hospital-reception-management-desktop/server",
  "hospital-reception-management-desktop-client",
  "hospital-laboratory-desktop",
  "hospital-ms-desktop",
];
const VERSION = /^\d+\.\d+\.\d+$/;

const files = () => PACKAGES.flatMap((dir) => ["package.json", "package-lock.json"]
  .map((name) => path.join(ROOT, dir, name))
  .filter((file) => fs.existsSync(file)));

/** Replace only the version lines, so nothing else in the file is reformatted. */
const withVersion = (file, version) => {
  const text = fs.readFileSync(file, "utf8");
  const own = (key) => new RegExp(`^(${key}"version":\\s*")[^"]*(")`, "m");
  let next = text.replace(own("  "), `$1${version}$2`);
  if (file.endsWith("package-lock.json")) {
    // lockfile v2/v3 repeats the app's own version under packages[""]
    next = next.replace(/("packages":\s*\{\s*"":\s*\{[^}]*?"version":\s*")[^"]*(")/, `$1${version}$2`);
  }
  return { text, next };
};

const versionsIn = (file) => {
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  return [json.version, json.packages?.[""]?.version].filter((v) => v !== undefined);
};

const currentVersions = () => files().flatMap((file) => versionsIn(file).map((version) => ({ file: path.relative(ROOT, file), version })));

const setVersion = (version) => {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a version number like 1.2.0`);
  for (const file of files()) {
    const { text, next } = withVersion(file, version);
    if (next !== text) fs.writeFileSync(file, next);
  }
  const wrong = currentVersions().filter((v) => v.version !== version);
  if (wrong.length) throw new Error(`Could not set the version in: ${wrong.map((w) => w.file).join(", ")}`);
};

if (require.main === module) {
  const arg = process.argv[2];
  try {
    if (arg === "--check") {
      const all = currentVersions();
      const distinct = [...new Set(all.map((v) => v.version))];
      if (distinct.length !== 1) {
        all.forEach((v) => console.error(`  ${v.version}  ${v.file}`));
        throw new Error("The version numbers differ. Run: node scripts/set-version.js <version>");
      }
      console.log(`[version] every package is ${distinct[0]}`);
    } else {
      setVersion(arg || "");
      console.log(`[version] set to ${arg}`);
    }
  } catch (e) {
    console.error(`[version] ${e.message}`);
    process.exit(1);
  }
}

module.exports = { setVersion, currentVersions };
