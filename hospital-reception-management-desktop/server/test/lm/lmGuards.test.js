const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { lmDesignDoc } = require("../../designDocs/lm.design");

/**
 * Static guards for the LM module's boundaries. They read source files only.
 */
const SERVER = path.resolve(__dirname, "..", "..");
const LM = path.join(SERVER, "lm");

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
const lmFiles = walk(LM);

test("the database handle is reachable only through lm/database/lmStore.js and the wiring file lm/index.js", () => {
  for (const f of lmFiles) {
    const rel = path.relative(LM, f).replace(/\\/g, "/");
    const text = fs.readFileSync(f, "utf8");
    const usesConfig = /require\(\s*["'`][^"'`]*db\/config["'`]\s*\)/.test(text);
    if (["database/lmStore.js", "index.js"].includes(rel)) continue;
    assert.equal(usesConfig, false, `${rel} must not require db/config (use the store)`);
  }
});

test("lmStore opens only dbLabTests and dbLabConfig; index.js opens dbTransactions/dbAdmin read-only for the catch-up and never writes them", () => {
  const store = fs.readFileSync(path.join(LM, "database/lmStore.js"), "utf8");
  assert.match(store, /\.dbLabTests/);
  assert.match(store, /\.dbLabConfig/, "the shared laboratory configuration database is reached through the store too");
  assert.ok(!/\.db(?!LabTests|LabConfig)[A-Z]\w+/.test(store.replace(/dbFactory/g, "")), "lmStore mentions no other database handle (only labtests and the shared labconfig)");
  const wiring = fs.readFileSync(path.join(LM, "index.js"), "utf8");
  assert.ok(!/config\.db(Transactions|Admin)\.(put|bulkDocs|remove|post)/.test(wiring), "HMS databases are only read");
  for (const other of ["dbPatients", "dbStaff", "dbAudit", "dbLedger", "dbClaims"]) assert.ok(!wiring.includes(other), `${other} is not used by the LM module`);
  // Hospital Setup (settings) is the price/catalogue source: read by the catalogue query. Every write goes through ONE path, saveCatalogue:
  // the Super Admin's single-item price change, the add-test action, and the first-time install of the default laboratory package for a NEW
  // hospital (lm/defaults). Nothing else may write, remove or bulk-write it.
  assert.match(wiring, /config\.dbSettings\.query\("settings\/byUserId"/);
  assert.ok(!/config\.dbSettings\.(bulkDocs|remove|post|destroy)/.test(wiring), "LM never bulk-writes or removes Hospital Setup");
  assert.equal((wiring.match(/config\.dbSettings\.put/g) || []).length, 1, "exactly one Hospital Setup write (the price change)");
  assert.ok(/const saveCatalogue[\s\S]*?config\.dbSettings\.put\(doc\)/.test(wiring), "the write lives inside saveCatalogue (the shared price-edit / add-test path)");
  assert.equal((wiring.match(/saveCatalogue\(/g) || []).length, 4, "saveCatalogue is used only by the price edit, the add-test action, the delete-test action and the default-package install");
  assert.ok(/update: \(hospitalId, mutate\) => saveCatalogue\(hospitalId, mutate\)/.test(wiring), "the default package reaches Hospital Setup only through saveCatalogue");
});

test("LM code never writes a price: no money-like field name is used when building LM documents", () => {
  const forbidden = /\b(price|fee|amount|cost|charge)s?\s*:/i;
  for (const f of lmFiles) {
    const rel = path.relative(LM, f).replace(/\\/g, "/");
    if (["config/catalogue.js", "index.js", "seed/seedService.js", "catalogue/registrationCatalogue.js", "config/attributes.js", "defaults/packageBuilder.js", "defaults/defaultsService.js"].includes(rel)) continue;        // defaults/*: the default laboratory package carries the Hospital Setup catalogue entries (name + price, written to Hospital Setup only) and the attribute prices; every document it writes passes assertLmDoc, which refuses a price on anything but a legacy attribute document or the `fieldPrices` map of a laboratory test (attributes.test.js and defaults.test.js prove it); the read-only catalogue view returns the HMS price to the Super Admin; it stores nothing; the registration catalogue is a read-only reception view of the same price; the starter seed writes DEMO prices to Hospital Setup only (starterSeed.test.js proves no LM document holds a price)
    const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
    assert.ok(!forbidden.test(text), `${rel} must not build a price field`);
  }
});

test("no LM file writes into the shared audit database or uses HMS audit helpers", () => {
  for (const f of lmFiles) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/utils\/audit["']/.test(text), `${f} must not use the shared audit trail`);
    assert.ok(!/dbAudit/.test(text), `${f} must not use dbAudit`);
  }
});

test("no LM file adds a dependency that HMS does not already ship", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(SERVER, "package.json"), "utf8"));
  const declared = new Set(Object.keys(pkg.dependencies || {}));
  const builtin = new Set(require("module").builtinModules);
  for (const f of lmFiles) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/require\(\s*["']([^"'.][^"']*)["']\s*\)/g)) {
      const name = m[1].startsWith("@") ? m[1].split("/").slice(0, 2).join("/") : m[1].split("/")[0];
      assert.ok(builtin.has(name) || builtin.has(m[1]) || declared.has(name), `${path.relative(LM, f)} requires "${m[1]}" which is not an existing HMS dependency`);
    }
  }
});

test("every view the LM code queries exists in the lm design document", () => {
  const defined = new Set(Object.keys(lmDesignDoc.views));
  for (const f of lmFiles) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/store\.query\(\s*["'`](\w+)["'`]/g)) assert.ok(defined.has(m[1]), `${path.relative(LM, f)} queries unknown view ${m[1]}`);
  }
});

test("every lm view only emits LM documents (id prefix and type checked) and none uses an HMS field name as key source", () => {
  for (const [name, v] of Object.entries(lmDesignDoc.views)) {
    assert.match(v.map, /indexOf\("lms:"\) === 0/, `${name} must check the lm: id prefix`);
    assert.match(v.map, /lms_/, `${name} must check the lms_ type`);
    for (const f of ["doc.adminId", "doc.admin ", "doc.createdBy", "doc.createdAt"]) assert.ok(!v.map.includes(f), `${name} must not read ${f}`);
  }
});

test("the lm design document view functions run in PouchDB's sandbox", async () => {
  const { makeTempDb } = require("./helpers");
  const t = await makeTempDb("design");
  try {
    await t.db.put({ _id: "lms:order:1", type: "lms_order", hospitalId: "h", hmsOrderNumber: "R1", hmsTokenNumber: "7", deskId: "d1", orderedAt: "2026-01-01", lmsCreatedAt: "2026-01-01", patient: { patientRef: "P-1" }, orderedBy: { accountId: "staff-1", name: "R1" } });
    await t.db.put({ _id: "lms:audit:1", type: "lms_audit", hospitalId: "h", at: "2026-01-01", lmsCreatedAt: "2026-01-01" });
    await t.db.put({ _id: "lms:evt:1", type: "lms_event", hospitalId: "h", at: "2026-01-01", lmsCreatedAt: "2026-01-01" });
    await t.db.put({ _id: "plain-doc", type: "lms_order", hospitalId: "h", hmsOrderNumber: "R2", orderedAt: "2026-01-02" });   // no lm: prefix
    for (const [id, type, extra] of [
      ["lms:cat:A", "lms_category", { code: "A" }], ["lms:test:T", "lms_test", { code: "T" }], ["lms:stype:S", "lms_sample_type", { code: "S" }],
      ["lms:sample:L-261112-0001", "lms_sample", { orderId: "lms:order:1", status: "collected", collectedAt: "2026-01-01", patient: { patientRef: "P-1" }, performedBy: { code: "TECH1", name: "Tech One" }, sampleTypeCode: "S" }],
      ["lms:sample:L-261112-0002", "lms_sample", { orderId: "lms:order:1", status: "rejected", collectedAt: "2026-01-02", patient: { patientRef: "P-1" }, rejection: { reasonCode: "R1" } }],
      ["lms:result:tx:1", "lms_result", { orderId: "lms:order:1", lineNo: 1, status: "submitted", lmsUpdatedAt: "2026-01-01" }],
      ["lms:report:tx:1", "lms_report", { orderId: "lms:order:1", lineNo: 1, lmsUpdatedAt: "2026-01-01", approval: { pathologist: { code: "PATH1", name: "Dr One" } } }],
    ]) await t.db.put({ _id: id, type, hospitalId: "h", lmsCreatedAt: "2026-01-01", ...extra });
    await t.db.put({ _id: "plain-sample", type: "lms_sample", hospitalId: "h", orderId: "x", status: "collected", code: "Z" });   // no lm: prefix: ignored everywhere
    const counts = {};
    for (const view of Object.keys(lmDesignDoc.views)) counts[view] = (await t.db.query(`lms/${view}`, { reduce: false })).rows.length;
    assert.deepEqual(counts, {
      byTypeAndTime: 10, ordersByToken: 1, ordersByDesk: 1, resultsByOrder: 1, resultsByStatus: 1, reportsByOrder: 1, reportsByTime: 1, ordersByTime: 1, ordersByOrderNumber: 1, ordersByPatientRef: 1, ordersByCreator: 1, auditByTime: 1, eventsByTime: 1, opsByStatus: 0,
      configByType: 3, samplesByOrder: 2, samplesByStatus: 2, samplesByTime: 2, samplesByPatientRef: 2,
      samplesByTechnician: 1, reportsByPathologist: 1, samplesBySampleType: 1, samplesByRejectionReason: 1,
    });
  } finally { await t.cleanup(); }
});

test("the HMS route file mounts the module under /lms and the server registers it", () => {
  assert.match(fs.readFileSync(path.join(SERVER, "routes/lm.routes.js"), "utf8"), /router\.use\("\/lms"/);
  assert.match(fs.readFileSync(path.join(SERVER, "index.js"), "utf8"), /'\.\/routes\/lm\.routes'/);
});

test("the authentication middleware is unchanged and /lms is not a public path", () => {
  const auth = fs.readFileSync(path.join(SERVER, "middlewares/auth.js"), "utf8");
  assert.ok(!/\/lm/.test(auth), "authenticateToken does not special-case /lms: every LM request is authenticated");
});
