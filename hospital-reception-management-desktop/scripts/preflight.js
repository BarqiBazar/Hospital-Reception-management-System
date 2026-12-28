#!/usr/bin/env node
/*
 * RELEASE PREFLIGHT — everything that must be true before an installer is allowed to exist.
 *
 * An .exe is the last point at which a mistake is cheap. Once it is signed, copied to a USB stick and
 * carried to a district hospital, a bad build is a person standing at a fee counter with a printer
 * that will not cut and a scanner that eats the patient's name. None of those failures raise an
 * exception in a unit test of the React tree, so the checks that matter here are the ones nobody
 * exercises by clicking around:
 *
 *   1. Server & billing      — what a visit costs, who owes it, what the ledger says
 *   2. Printer (ESC/POS)     — the actual bytes: init, cut, the receipt QR's length header, ASCII
 *   3. Scanner burst reader  — machine-vs-human, the thing that decides whether typing is swallowed
 *   4. Reception client sync — the desks must be built from the same interface source as the server
 *
 * Run on its own:            npm run preflight
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const interfaceDir = path.join(root, "interface");
const monorepo = path.resolve(root, "..");
const syncScript = path.join(monorepo, "scripts", "sync-client.js");

const CHECKS = [
  {
    name: "Server, billing & ledger",
    detail: "fee engine, claims, transactions, permissions",
    cmd: "npm test",
    cwd: root,
  },
  {
    name: "Printer (ESC/POS) & scanner",
    detail: "slip bytes, cut, receipt QR, burst detection",
    cmd: 'node --test "test/*.test.js"',
    cwd: interfaceDir,
  },
  {
    name: "One version number",
    detail: "desks are matched to the server by it",
    cmd: "node scripts/set-version.js --check",
    cwd: monorepo,
    skipIf: () => !fs.existsSync(syncScript),
    skipNote: "monorepo root not present — building from a standalone copy",
  },
  {
    name: "Reception client in sync",
    // Two apps share one interface source. Shipping a client built from stale source is silent and
    // serious: the desks price visits by different rules than the server station, with nothing on
    // screen to say so.
    detail: "desk screens and the updater match their source",
    cmd: "node scripts/sync-client.js --check",
    cwd: monorepo,
    skipIf: () => !fs.existsSync(syncScript),
    skipNote: "monorepo root not present — building from a standalone copy",
  },
];

const run = () => {
  console.log("\n▶ Release preflight\n");
  const results = [];

  for (const c of CHECKS) {
    if (c.skipIf?.()) {
      console.log(`  ~ ${c.name} — skipped (${c.skipNote})`);
      results.push({ ...c, status: "skipped" });
      continue;
    }
    process.stdout.write(`  · ${c.name} … `);
    try {
      const out = execSync(c.cmd, { cwd: c.cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
      // node --test prints its own tallies; surface them rather than a bare "ok".
      const pass = (out.match(/^# pass (\d+)$/m) || out.match(/^ℹ pass (\d+)$/m) || [])[1];
      console.log(pass ? `ok (${pass} tests)` : "ok");
      results.push({ ...c, status: "pass" });
    } catch (e) {
      console.log("FAILED");
      results.push({ ...c, status: "fail", output: `${e.stdout || ""}${e.stderr || ""}`.trim() });
    }
  }

  const failed = results.filter((r) => r.status === "fail");
  if (failed.length) {
    for (const f of failed) {
      console.error(`\n─── ${f.name} ───────────────────────────────`);
      console.error(`    ${f.detail}`);
      console.error(`    ${f.cmd}   (in ${path.relative(monorepo, f.cwd) || "."})`);
      // Only the failing tail — the full log buries the reason.
      const lines = (f.output || "").split("\n");
      console.error(lines.slice(-40).join("\n"));
      if (/sync-client/.test(f.cmd)) {
        console.error("\n    Fix: run  npm run sync:client  from the monorepo root, then rebuild.");
      }
    }
    console.error(`\n  ✗ Preflight failed (${failed.length} of ${results.length}). No installer was built.\n`);
    return 1;
  }

  const skipped = results.filter((r) => r.status === "skipped").length;
  console.log(`\n  ✓ Preflight passed${skipped ? ` (${skipped} skipped)` : ""} — safe to package.\n`);
  return 0;
};

if (require.main === module) process.exit(run());
module.exports = { run };
