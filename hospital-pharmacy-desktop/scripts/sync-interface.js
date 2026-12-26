#!/usr/bin/env node
/*
 * sync-interface — bring the Pharmacy desk CLIENT's UI in line with the HRMS SERVER app.
 *
 * The server app (../hospital-reception-management-desktop) is the single source of truth for the
 * React interface. This client is UI-only; it must run the SAME build. This script copies the
 * server's interface `src/` and `index.html` over the client's, and mirrors the dependency set —
 * WITHOUT touching the client's own shell (main.js/preload.js), branding assets, or `.env`.
 * Sign-in to the Pharmacist role only is enforced by the shared Login.jsx via preload's
 * appMode "pharmacy" (see Login.jsx's IS_PHARMACY_APP), not by anything in this script.
 *
 * Usage:  npm run sync-interface
 * After it runs, `npm install` (only if deps changed) then `npm run build-interface`.
 */
const fs = require("fs");
const path = require("path");

const CLIENT_IFACE = path.resolve(__dirname, "..", "interface");
// Sibling server repo under the same "Hospital Management System" parent folder.
const SERVER_IFACE = path.resolve(__dirname, "..", "..", "hospital-reception-management-desktop", "interface");

function die(msg) {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

if (!fs.existsSync(SERVER_IFACE)) {
  die(`Server interface not found at:\n    ${SERVER_IFACE}\n  Expected the server app as a sibling folder 'hospital-reception-management-desktop'.`);
}
if (!fs.existsSync(path.join(SERVER_IFACE, "src"))) {
  die(`No src/ in the server interface (${SERVER_IFACE}). Aborting so nothing is destroyed.`);
}

console.log("  Syncing client interface from server app…");
console.log(`    from: ${SERVER_IFACE}`);
console.log(`    to:   ${CLIENT_IFACE}`);

// 1) Replace src/ wholesale (removes anything the server no longer ships).
const clientSrc = path.join(CLIENT_IFACE, "src");
fs.rmSync(clientSrc, { recursive: true, force: true });
fs.cpSync(path.join(SERVER_IFACE, "src"), clientSrc, { recursive: true });
console.log("    ✓ src/ replaced");

// 2) Copy the shared app config / shell HTML (identical between apps; keep them in lock-step).
for (const f of ["index.html", "vite.config.js", "tailwind.config.js", "postcss.config.js"]) {
  const from = path.join(SERVER_IFACE, f);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(CLIENT_IFACE, f));
    console.log(`    ✓ ${f}`);
  }
}

// 3) Mirror dependency sets into the client package.json (preserve its name/version/scripts).
const srvPkg = JSON.parse(fs.readFileSync(path.join(SERVER_IFACE, "package.json"), "utf8"));
const cliPkgPath = path.join(CLIENT_IFACE, "package.json");
const cliPkg = JSON.parse(fs.readFileSync(cliPkgPath, "utf8"));
const depsChanged =
  JSON.stringify(cliPkg.dependencies) !== JSON.stringify(srvPkg.dependencies) ||
  JSON.stringify(cliPkg.devDependencies) !== JSON.stringify(srvPkg.devDependencies);
cliPkg.dependencies = srvPkg.dependencies;
cliPkg.devDependencies = srvPkg.devDependencies;
fs.writeFileSync(cliPkgPath, JSON.stringify(cliPkg, null, 2) + "\n");
console.log(`    ✓ dependencies mirrored${depsChanged ? " (CHANGED)" : " (no change)"}`);

console.log("\n  Done. Next:");
if (depsChanged) console.log("    1) npm install   (deps changed)");
console.log(`    ${depsChanged ? "2" : "1"}) npm run build-interface`);
console.log("\n  Note: main.js / preload.js / .env / assets were left untouched (client-specific).\n");
