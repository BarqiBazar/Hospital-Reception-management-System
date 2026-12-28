/**
 * Builds the DEFAULT LABORATORY PACKAGE (server/lm/defaults/defaultPackage.json) from an existing hospital's laboratory
 * configuration. Read only: it never writes to the databases it reads.
 *
 *   node scripts/export-lm-defaults.js --labconfig <labconfig folder> --settings <settings folder>
 *        [--out lm/defaults/defaultPackage.json] [--hospital <id>] [--package-version 1] [--packaged-at <ISO time>]
 *        [--skip-attributes <id,id>] [--skip-min-percent <TESTCODE,TESTCODE>] [--dry-run]
 *
 * IMPORTANT: point it at a COPY of the databases, or at the folders of an application that is CLOSED (an open application holds
 * the LevelDB lock). The folders are `<app data>/server/databases/<env>/labconfig` and `.../settings`.
 *
 * It is reproducible: the same input and --packaged-at give the same file. Run it again whenever the master configuration changes,
 * review the diff, and bump --package-version. Entries that are scratch data in the source can be left out with --skip-attributes
 * (attribute document ids, e.g. lms:attr:CBC:FOO) and --skip-min-percent (test codes); everything left out is listed in the report.
 */
const fs = require("fs");
const path = require("path");

const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : dflt; };
const list = (v) => (v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : []);
const dryRun = process.argv.includes("--dry-run");

(async () => {
  const labDir = arg("labconfig"); const setDir = arg("settings");
  if (!labDir || !setDir) { console.error("Usage: node scripts/export-lm-defaults.js --labconfig <folder> --settings <folder> [--out file] [--hospital id] [--package-version n] [--packaged-at ISO] [--skip-attributes ids] [--skip-min-percent codes] [--dry-run]"); process.exit(2); }
  const PouchDB = require("pouchdb");
  const { buildPackage } = require("../lm/defaults/packageBuilder");
  const { readConfigDocs } = require("../lm/migration/configMigration");
  const starter = require("../lm/seed/starter");

  const lab = new PouchDB(path.resolve(labDir)); const settingsDb = new PouchDB(path.resolve(setDir));
  try {
    const docs = await readConfigDocs(lab);
    const hospitals = [...new Set(docs.map((d) => d.hospitalId))];
    const hospitalId = arg("hospital") || (hospitals.length === 1 ? hospitals[0] : null);
    if (!hospitalId) throw new Error(`The source holds configuration of ${hospitals.length} hospitals (${hospitals.join(", ")}); pass --hospital <id>.`);
    const settings = (await settingsDb.allDocs({ include_docs: true })).rows.map((r) => r.doc).find((d) => d && !String(d._id).startsWith("_design/") && Array.isArray(d.labTests) && (d.createdBy === hospitalId || !d.createdBy));
    if (!settings) throw new Error("The source has no Hospital Setup document with a lab catalogue.");
    const fallbackPrices = Object.fromEntries(starter.TESTS.map((t) => [t.code, t.demoPrice]));
    const packagedAt = arg("packaged-at", new Date().toISOString());
    const { package: pkg, report } = buildPackage({
      docs, settings, hospitalId, packagedAt, packageVersion: String(arg("package-version", "1")),
      skipAttributes: list(arg("skip-attributes")), skipMinPercent: list(arg("skip-min-percent")), fallbackPrices,
    });
    console.log(`${dryRun ? "[DRY RUN] " : ""}Default laboratory package from hospital "${hospitalId}":`);
    console.log(JSON.stringify(report, null, 2));
    if (!dryRun) {
      const out = path.resolve(arg("out", path.join(__dirname, "..", "lm", "defaults", "defaultPackage.json")));
      fs.writeFileSync(out, `${JSON.stringify(pkg, null, 1)}\n`, "utf8");
      console.log(`Written: ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
    }
    process.exit(0);
  } catch (e) {
    console.error("EXPORT FAILED:", e.message);
    process.exit(1);
  } finally { try { await lab.close(); await settingsDb.close(); } catch (e) { /* ignore */ } }
})();
