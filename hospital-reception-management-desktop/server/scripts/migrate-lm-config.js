#!/usr/bin/env node
/**
 * Move this computer's laboratory CONFIGURATION (categories, tests, result templates and their versions, sample types, rejection
 * reasons, report/label settings) from the local `labtests` database into the shared `labconfig` database.
 *
 * The HMS server does exactly this by itself shortly after it starts, so you normally never need this tool. Use it to check
 * what WOULD happen (the default), or to migrate a data folder while the app is not running (for example a restored backup).
 *
 *   node scripts/migrate-lm-config.js                      dry run on this computer's data (nothing is written)
 *   node scripts/migrate-lm-config.js --apply              do it
 *   node scripts/migrate-lm-config.js --data-dir <dir>     use another folder that contains `labtests` (and `labconfig`)
 *
 * Safe by construction: nothing is deleted, nothing is overwritten, patient data is never read into the shared database, and a
 * second run adds nothing. The app must be CLOSED (the databases are locked while it runs).
 */
const path = require("path");
const os = require("os");
const PouchDB = require("pouchdb");
const { migrateConfigToShared, inspectSharedConfig } = require("../lm/migration/configMigration");

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dirFlag = args.indexOf("--data-dir");
const defaultDir = process.platform === "win32"
  ? path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "hospital-reception-management-system", "server", "databases", "production")
  : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "hospital-reception-management-system", "server", "databases", "production");
const dir = dirFlag >= 0 && args[dirFlag + 1] ? path.resolve(args[dirFlag + 1]) : defaultDir;

(async () => {
  console.log(`Data folder : ${dir}`);
  console.log(`Mode        : ${apply ? "APPLY (copies missing configuration)" : "DRY RUN (nothing is written)"}`);
  const source = new PouchDB(path.join(dir, "labtests"));
  const target = new PouchDB(path.join(dir, "labconfig"));
  const r = await migrateConfigToShared({ source, target, dryRun: !apply });
  console.log(`\nConfiguration documents found in labtests : ${r.examined}`);
  console.log(`  ${apply ? "copied to labconfig" : "would be copied"}              : ${r.copied}  ${JSON.stringify(r.byType)}`);
  console.log(`  already in labconfig                    : ${r.alreadyShared}`);
  if (r.differs.length) console.log(`  DIFFER from the shared copy (kept as they are, the shared one is used): ${r.differs.join(", ")}`);
  const check = await inspectSharedConfig(target);
  console.log(`\nShared database now holds ${check.documents} configuration documents.`);
  console.log(`  synchronisation conflicts : ${check.conflicts.length}${check.conflicts.length ? `  ${JSON.stringify(check.conflicts)}` : ""}`);
  console.log(`  possible duplicates       : ${check.duplicates.length}${check.duplicates.length ? `  ${JSON.stringify(check.duplicates)}` : ""}`);
  if (!apply && r.copied) console.log("\nRun again with --apply to copy them.");
  await source.close(); await target.close();
})().catch((e) => {
  console.error(`\nFailed: ${e && e.message}`);
  if (/lock/i.test(String(e && e.message))) console.error("The databases are locked: close the Hospital app first.");
  process.exit(1);
});
