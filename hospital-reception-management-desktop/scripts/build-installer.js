#!/usr/bin/env node
/*
 * Build a PRODUCTION or TEST installer.
 *
 * Bakes the matching server/.env (HMS_ENV + the right CouchDB URL) into the package, and gives each
 * variant a distinct product name / appId + artifact name so PRODUCTION and TEST apps can be installed
 * side by side on one machine (they already keep separate data folders per HMS_ENV).
 *
 *   node scripts/build-installer.js prod   → dist/HRMS-Production-Setup-<version>.exe
 *   node scripts/build-installer.js test   → dist/HRMS-Test-Setup-<version>.exe
 *
 * Requires the real env file to exist:  server/.env.production  or  server/.env.test
 * (copy the matching .example, fill real values — those files are gitignored).
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const variant = (process.argv[2] || "").toLowerCase();
if (!["prod", "production", "test"].includes(variant)) {
  console.error("Usage: node scripts/build-installer.js <prod|test>");
  process.exit(1);
}
const isProd = variant === "prod" || variant === "production";

const root = path.resolve(__dirname, "..");
const envPath = path.join(root, "server", ".env");
const variantEnv = path.join(root, "server", isProd ? ".env.production" : ".env.test");

if (!fs.existsSync(variantEnv)) {
  console.error(`\n  ✗ Missing ${path.relative(root, variantEnv)}.\n    Copy ${path.basename(variantEnv)}.example → ${path.basename(variantEnv)} and fill in the real values.\n`);
  process.exit(1);
}

/*
 * TESTS RUN BEFORE THE INSTALLER IS BUILT, not after.
 *
 * The point of the gate is that a failing build produces no artifact at all — there is then nothing
 * on disk to accidentally sign, copy to a USB stick and install at a hospital. `--skip-tests` exists
 * for a throwaway local build and says so loudly.
 */
if (process.argv.includes("--skip-tests")) {
  console.warn("\n  ! --skip-tests: printer, scanner and billing checks are being SKIPPED.");
  console.warn("    Do not ship this artifact.\n");
} else {
  const { run } = require("./preflight");
  if (run() !== 0) process.exit(1);
}

const pkg = require(path.join(root, "package.json"));
const version = pkg.version || "1.0.0";
const productName = isProd ? "Hospital Reception Management System" : "Hospital Reception Management System (Test)";
const appId = isProd ? "com.doonkhav.hrms.production" : "com.doonkhav.hrms.test";
const artifact = `HRMS-${isProd ? "Production" : "Test"}-Setup-${version}.exe`;

// Back up the current .env, swap in the variant, build, then restore — so a dev's working .env is safe.
const backup = fs.existsSync(envPath) ? fs.readFileSync(envPath) : null;
try {
  fs.copyFileSync(variantEnv, envPath);
  console.log(`\n▶ Building ${isProd ? "PRODUCTION" : "TEST"} installer`);
  console.log(`    env      : ${path.basename(variantEnv)} (HMS_ENV=${isProd ? "production" : "test"})`);
  console.log(`    product  : ${productName}`);
  console.log(`    artifact : dist/${artifact}\n`);

  execSync("npm run build-interface", { cwd: root, stdio: "inherit" });

  const cmd = [
    "npx electron-builder build --win --publish never",
    `-c.appId=${appId}`,
    `-c.productName="${productName}"`,
    `-c.nsis.artifactName="${artifact}"`,
  ].join(" ");
  execSync(cmd, { cwd: root, stdio: "inherit" });

  console.log(`\n  ✓ Done → dist/${artifact}\n`);
} catch (e) {
  console.error(`\n  ✗ Build failed: ${e.message}\n`);
  process.exitCode = 1;
} finally {
  if (backup != null) fs.writeFileSync(envPath, backup);
  else { try { fs.unlinkSync(envPath); } catch (_) { /* ignore */ } }
}
