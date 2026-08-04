#!/usr/bin/env node
/**
 * Mirror the desktop app's interface source into the reception-desk client.
 *
 * WHY THIS EXISTS
 * The two Electron apps share their entire React interface — 249 files, byte for byte, with nothing
 * of the client's own. That was kept in step BY HAND, and the failure mode is silent and serious: one
 * forgotten copy and the reception desks run different pricing rules from the server station, with no
 * error anywhere and nothing on screen to say so.
 *
 * So the copy is no longer a thing anyone has to remember. `build:client` runs this first, which means
 * the client cannot be built from stale source.
 *
 * Only `interface/src` is mirrored. Everything else (package.json, main.js, electron config) is the
 * client's own and is never touched.
 *
 *   node scripts/sync-client.js          mirror, reporting what changed
 *   node scripts/sync-client.js --check  report drift and exit 1 — for CI / a pre-release gate
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "hospital-reception-management-desktop", "interface", "src");
const DEST = path.join(ROOT, "hospital-reception-management-desktop-client", "interface", "src");
const CHECK = process.argv.includes("--check");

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

const srcFiles = walk(SRC);
const destFiles = fs.existsSync(DEST) ? walk(DEST) : [];

const added = [];
const updated = [];
const removed = [];

for (const rel of srcFiles) {
  const from = path.join(SRC, rel);
  const to = path.join(DEST, rel);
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

// A file deleted from the desktop app must not linger in the client, still importable and stale.
const srcSet = new Set(srcFiles);
for (const rel of destFiles) {
  if (srcSet.has(rel)) continue;
  removed.push(rel);
  if (!CHECK) fs.rmSync(path.join(DEST, rel), { force: true });
}

const drift = added.length + updated.length + removed.length;
const list = (label, arr) => {
  if (!arr.length) return;
  console.log(`  ${label} (${arr.length}):`);
  arr.slice(0, 12).forEach((f) => console.log(`    ${f}`));
  if (arr.length > 12) console.log(`    …and ${arr.length - 12} more`);
};

if (!drift) {
  console.log(`[sync-client] client interface already matches the desktop app (${srcFiles.length} files).`);
  process.exit(0);
}

console.log(`[sync-client] ${CHECK ? "DRIFT DETECTED" : "syncing"} — ${drift} file(s):`);
list("added", added);
list("updated", updated);
list("removed", removed);

if (CHECK) {
  console.error("[sync-client] the reception client is out of step with the desktop app. Run: npm run sync:client");
  process.exit(1);
}
console.log(`[sync-client] done — client now matches (${srcFiles.length} files).`);
