#!/usr/bin/env node
/**
 * Build one release and sign it, ready to upload to your website.
 *
 *   node scripts/release.js 1.2.0
 *
 * 1. writes the version number into every package, copies the shared code, runs all tests, builds the screens
 * 2. builds the Windows installers here and the Linux packages in WSL Ubuntu
 * 3. checks that no settings file or secret got into any app
 * 4. signs release.json
 * 5. leaves the upload folder in release/upload/ :
 *        upload/<version>/        <- upload this folder FIRST
 *        upload/release.json      <- upload this file LAST (it is what makes the release visible)
 *
 * Needs: signing keys (scripts/update-keys.js) and the website address (shared/updater/config.js).
 * For a trial build only: --skip-tests, --skip-windows, --skip-linux.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { execFileSync, execSync } = require("child_process");
const { setVersion } = require("./set-version");
const { passphrase, KEY_DIR } = require("./update-keys");
const { signRelease, verifyRelease, VERSION } = require("../shared/updater/release");

// An upper-case drive letter: the screen build fails on Windows when started from "d:\..." in lower case.
const ROOT = path.resolve(__dirname, "..").replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const APPS = [
  { app: "server", label: "Server", dir: "hospital-reception-management-desktop" },
  { app: "client", label: "Client", dir: "hospital-reception-management-desktop-client" },
  { app: "lab", label: "Laboratory", dir: "hospital-laboratory-desktop" },
  { app: "ms", label: "MS", dir: "hospital-ms-desktop" },
];

const expectedFiles = (version, { windows = true, linux = true } = {}) => APPS.flatMap(({ app, label }) => [
  ...(windows ? [{ app, kind: "nsis", name: `HRMS-${label}-Setup-${version}.exe` }] : []),
  ...(linux ? [{ app, kind: "appimage", name: `HRMS-${label}.AppImage` }, { app, kind: "deb", name: `HRMS-${label}-${version}.deb` }] : []),
]);

/** The signed list: every expected installer with its size and fingerprint. Throws if one is missing. */
const releasePayload = (folder, version, which) => ({
  product: "hrms",
  version,
  published: new Date().toISOString(),
  files: expectedFiles(version, which).map((f) => {
    const file = path.join(folder, f.name);
    if (!fs.existsSync(file)) throw new Error(`Missing installer: ${f.name}`);
    const data = fs.readFileSync(file);
    return { ...f, size: data.length, sha512: crypto.createHash("sha512").update(data).digest("base64") };
  }),
});

/** Files and settings that must never be inside a published app. Returns a list of problems. */
const findSecrets = (dir) => {
  const problems = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) { if (entry.name !== "node_modules") walk(full); continue; }
      const name = entry.name.toLowerCase();
      if (name === ".env" || name === ".env.production" || name === "system-config.json" || name === "jwt.secret") problems.push(`${full}: a settings file`);
      else if (name.endsWith(".pem") || name.endsWith(".pfx") || name.endsWith(".p12")) problems.push(`${full}: a key or certificate`);
      else if (name.endsWith(".env") || name === ".env.example") {
        const text = fs.readFileSync(full, "utf8");
        if (/^(JWT_SECRET|COUCH_DB_URI\w*)=\S/m.test(text)) problems.push(`${full}: contains a secret setting`);
      }
    }
  };
  walk(dir);
  return problems;
};

/** Paths inside a packed app that must not be there: settings and keys, or earlier build output. */
const unwantedInApp = (files) => files
  .map((f) => f.replace(/\\/g, "/"))
  .filter((f) => !f.includes("/node_modules/"))
  .filter((f) => /\/(\.env(\.production)?|system-config\.json|jwt\.secret|[^/]+\.(pem|pfx|p12))$/i.test(f)
    || /^\/dist(-[^/]*)?$/i.test(f) || /\.(exe|appimage|deb|zip)$/i.test(f));

/** The same check inside the packed app code (app.asar). */
const findSecretsInAsar = (asarFile) => {
  const asar = require(path.join(ROOT, APPS[0].dir, "node_modules", "@electron", "asar"));
  return unwantedInApp(asar.listPackage(asarFile)).map((f) => `${asarFile}: contains ${f}`);
};

const checkResources = (resources) => {
  if (!fs.existsSync(resources)) throw new Error(`Nothing to check at ${resources}`);
  const problems = [...findSecrets(resources), ...findSecretsInAsar(path.join(resources, "app.asar"))];
  if (!fs.existsSync(path.join(resources, "app-update.yml"))) problems.push(`${resources}: app-update.yml is missing`);
  if (problems.length) throw new Error(`The build is not safe to publish:\n  ${problems.join("\n  ")}`);
};

const wslPath = (p) => p.replace(/^([A-Za-z]):/, (_m, d) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, "/");

const main = async () => {
  const args = process.argv.slice(2);
  const version = args.find((a) => VERSION.test(a));
  const flag = (name) => args.includes(`--${name}`);
  if (!version) throw new Error("Give the new version number: node scripts/release.js 1.2.0");
  const which = { windows: !flag("skip-windows"), linux: !flag("skip-linux") };

  const keys = require("../shared/updater/keys");
  if (!keys.length) throw new Error("There are no signing keys yet. Run: node scripts/update-keys.js");
  const { WEBSITE } = require("../shared/updater/config");
  if (!/^https:\/\//i.test(WEBSITE)) throw new Error("Set your website address (https) in shared/updater/config.js, then run: node scripts/sync-client.js");
  const key = keys.find((k) => fs.existsSync(path.join(KEY_DIR, `${k.id}.pem`)));
  if (!key) throw new Error(`No private key found in ${KEY_DIR}.`);
  const privateKey = fs.readFileSync(path.join(KEY_DIR, `${key.id}.pem`), "utf8");
  // Ask now: a wrong passphrase must not be discovered after an hour of building.
  const secret = await passphrase(false);
  crypto.createPrivateKey({ key: privateKey, passphrase: secret });

  const run = (command) => execSync(command, { cwd: ROOT, stdio: "inherit" });
  setVersion(version);
  run("node scripts/sync-client.js");
  if (!flag("skip-tests")) run("npm test");
  run("npm run build:all");

  const work = path.join(ROOT, "release", `build-${version}`);
  const files = path.join(work, "files");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(files, { recursive: true });

  if (which.windows) {
    for (const { dir } of APPS) {
      const out = path.join(work, "windows", dir);
      console.log(`\n== Windows: ${dir}`);
      execFileSync(process.execPath, ["node_modules/electron-builder/cli.js", "build", "--win", "nsis", "--x64", "--publish", "never",
        "--config.npmRebuild=false", `-c.directories.output=${out}`], { cwd: path.join(ROOT, dir), stdio: "inherit" });
      checkResources(path.join(out, "win-unpacked", "resources"));
      for (const name of fs.readdirSync(out).filter((n) => n.endsWith(".exe"))) fs.copyFileSync(path.join(out, name), path.join(files, name));
    }
  }
  if (which.linux) {
    const script = fs.readFileSync(path.join(__dirname, "release-linux.sh"), "utf8").replace(/\r\n/g, "\n");
    const linuxOut = path.join(work, "linux");
    execFileSync("wsl.exe", ["-d", "Ubuntu", "--", "bash", "-s", "--", wslPath(ROOT), wslPath(linuxOut), version],
      // Read as one function with no input of its own, or a command in it could swallow the rest of the script.
      { input: `main() {
${script}
}
main "$@" </dev/null
`, stdio: ["pipe", "inherit", "inherit"] });
    for (const { dir } of APPS) for (const format of ["appimage", "deb"]) checkResources(path.join(linuxOut, "unpacked", dir, format));
    for (const name of fs.readdirSync(linuxOut).filter((n) => /\.(AppImage|deb)$/.test(n))) fs.copyFileSync(path.join(linuxOut, name), path.join(files, name));
  }

  const text = signRelease(releasePayload(files, version, which), { privateKey, passphrase: secret, keyId: key.id });
  const payload = verifyRelease(text, keys);
  const upload = path.join(ROOT, "release", "upload");
  const target = path.join(upload, version);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const f of payload.files) fs.copyFileSync(path.join(files, f.name), path.join(target, f.name));
  fs.writeFileSync(path.join(target, "release.json"), text);
  fs.writeFileSync(path.join(upload, "release.json"), text);

  console.log(`\nRelease ${version} is ready: ${upload}`);
  console.log(`  1. upload the folder  ${version}/   to ${WEBSITE}/${version}/`);
  console.log(`  2. then upload        release.json  to ${WEBSITE}/release.json`);
  if (!which.windows || !which.linux) console.log("  NOTE: this is a partial release (a system was skipped).");
};

if (require.main === module) main().catch((e) => { console.error(`\n[release] ${e.message}`); process.exit(1); });

module.exports = { expectedFiles, releasePayload, findSecrets, unwantedInApp, wslPath };
