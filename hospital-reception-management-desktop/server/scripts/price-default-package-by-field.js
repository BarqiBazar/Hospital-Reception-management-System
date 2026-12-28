#!/usr/bin/env node
/**
 * Give every test of the DEFAULT laboratory package equal field prices that add up exactly to the test's own catalogue price, so a new
 * hospital starts with "every test is priced by field" (the Super Admin then edits each price). Deterministic and idempotent: a test that
 * already has field prices is left alone; nothing else in the package changes except `packageVersion`. It reads and writes only
 * lm/defaults/defaultPackage.json (no database, no running app) and validates the result before writing.
 *
 *   node server/scripts/price-default-package-by-field.js [--package-version 3] [--dry-run]
 */
const fs = require("fs");
const path = require("path");
const { validatePackage } = require("../lm/defaults/packageBuilder");
const { splitEqually, sumPrices } = require("../lm/config/fieldPriceSplit");

const FILE = path.join(__dirname, "..", "lm", "defaults", "defaultPackage.json");
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const DRY = process.argv.includes("--dry-run");
const norm = (s) => String(s || "").trim().toLowerCase();
const fieldCodesOf = (def) => ((def && def.sections) || []).flatMap((s) => (s.fields || []).map((f) => f.code));

const pkg = JSON.parse(fs.readFileSync(FILE, "utf8"));
const price = new Map(pkg.catalogue.map((c) => [norm(c.name), c.price]));
const tpl = new Map(pkg.docs.filter((d) => d.type === "lms_template").map((t) => [t.code, t]));
let priced = 0; let already = 0;
for (const t of pkg.docs.filter((d) => d.type === "lms_test")) {
  if (t.fieldPrices && Object.keys(t.fieldPrices).length) { already += 1; continue; }
  const whole = price.get(norm(t.hmsTestName));
  const codes = fieldCodesOf((tpl.get(t.templateCode) || {}).definition);
  if (!(whole > 0) || !codes.length) throw new Error(`Test ${t.code}: cannot price it (catalogue price ${whole}, ${codes.length} fields).`);
  t.fieldPrices = splitEqually(whole, codes);
  if (sumPrices(t.fieldPrices) !== whole) throw new Error(`Test ${t.code}: the field prices do not add up to ${whole}.`);
  priced += 1;
}
if (priced) pkg.packageVersion = arg("--package-version", String(Number(pkg.packageVersion) + 1));
const errors = validatePackage(pkg);
if (errors.length) { console.error(`The package would not be valid:\n - ${errors.join("\n - ")}`); process.exit(1); }
console.log(`${priced} test(s) priced by field, ${already} already priced; package version ${pkg.packageVersion}${DRY ? " (dry run: nothing written)" : ""}.`);
if (!DRY && priced) fs.writeFileSync(FILE, `${JSON.stringify(pkg, null, 1)}\n`, "utf8");
