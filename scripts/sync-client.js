#!/usr/bin/env node
/**
 * Mirror the server app's interface source into the two screen-only desks.
 *
 *   SOURCE (the only place screens are edited):  hospital-reception-management-desktop/interface/src
 *   TARGETS (generated, never edited by hand):
 *     client  hospital-reception-management-desktop-client/interface/src   Reception Desk
 *     lab     hospital-laboratory-desktop/src                               Laboratory Desk
 *
 * WHY THIS EXISTS
 * The apps share their React interface byte for byte, with nothing of their own. That was kept in step BY HAND, and
 * the failure mode is silent and serious: one forgotten copy and a desk runs old screens and old pricing rules while
 * the server station shows the new ones, with no error anywhere. (The Laboratory Desk did exactly that: its copy
 * stayed frozen at 13 Nov while the server's lab screens moved on.)
 *
 * So the copy is no longer a thing anyone has to remember. Every build and start runs this first, which means a desk
 * cannot be built from stale source.
 *
 * Only the interface source folder is mirrored. Everything else (package.json, main.js, electron config) is each
 * desk's own and is never touched.
 *
 *   node scripts/sync-client.js                  mirror to every target, reporting what changed
 *   node scripts/sync-client.js --check          report drift and exit 1 (CI / pre-release gate)
 *   node scripts/sync-client.js --only=lab       just one target (client | lab); combine with --check
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "hospital-reception-management-desktop", "interface", "src");
const TARGETS = {
  client: { label: "reception client", dest: path.join(ROOT, "hospital-reception-management-desktop-client", "interface", "src"), fix: "npm run sync:client" },
  lab: { label: "laboratory desk", dest: path.join(ROOT, "hospital-laboratory-desktop", "src"), fix: "npm run sync:lab" },
};
const CHECK = process.argv.includes("--check");
const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length) : "";

if (only && !TARGETS[only]) {
  console.error(`[sync-client] unknown target "${only}" (use: ${Object.keys(TARGETS).join(" | ")})`);
  process.exit(1);
}
if (!fs.existsSync(SRC)) {
  console.error(`[sync-client] source interface not found: ${SRC}`);
  process.exit(1);
}

/** Every file under `dir`, as paths relative to it. */
const walk = (dir, base = dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out;
};

const list = (label, arr) => {
  if (!arr.length) return;
  console.log(`  ${label} (${arr.length}):`);
  arr.slice(0, 12).forEach((f) => console.log(`    ${f}`));
  if (arr.length > 12) console.log(`    …and ${arr.length - 12} more`);
};

const srcFiles = walk(SRC);
const srcSet = new Set(srcFiles);
let outOfStep = 0;

for (const [name, target] of Object.entries(TARGETS)) {
  if (only && only !== name) continue;
  const { dest, label } = target;
  const destFiles = fs.existsSync(dest) ? walk(dest) : [];
  const added = [];
  const updated = [];
  const removed = [];

  for (const rel of srcFiles) {
    const from = path.join(SRC, rel);
    const to = path.join(dest, rel);
    if (!fs.existsSync(to)) {
      added.push(rel);
    } else if (!fs.readFileSync(from).equals(fs.readFileSync(to))) {
      updated.push(rel);
    } else {
      continue; // identical — nothing to do
    }
    if (!CHECK) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    }
  }

  // A file deleted from the server app must not linger in the desk, still importable and stale.
  for (const rel of destFiles) {
    if (srcSet.has(rel)) continue;
    removed.push(rel);
    if (!CHECK) fs.rmSync(path.join(dest, rel), { force: true });
  }

  const drift = added.length + updated.length + removed.length;
  if (!drift) {
    console.log(`[sync-client] ${label} interface already matches the server app (${srcFiles.length} files).`);
    continue;
  }
  console.log(`[sync-client] ${label}: ${CHECK ? "DRIFT DETECTED" : "syncing"} — ${drift} file(s):`);
  list("added", added);
  list("updated", updated);
  list("removed", removed);
  if (CHECK) {
    console.error(`[sync-client] the ${label} is out of step with the server app. Run: ${target.fix}`);
    outOfStep += 1;
  } else {
    console.log(`[sync-client] done — ${label} now matches (${srcFiles.length} files).`);
  }
}

process.exit(outOfStep ? 1 : 0);
