const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { lmsDesignDoc } = require("../../designDocs/lms.design");

/**
 * Static guards for the LMS module's boundaries. They read source files only.
 */
const SERVER = path.resolve(__dirname, "..", "..");
const LMS = path.join(SERVER, "lms");

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
const lmsFiles = walk(LMS);

test("the database handle is reachable only through lms/database/lmsStore.js and the wiring file lms/index.js", () => {
  for (const f of lmsFiles) {
    const rel = path.relative(LMS, f).replace(/\\/g, "/");
    const text = fs.readFileSync(f, "utf8");
    const usesConfig = /require\(\s*["'`][^"'`]*db\/config["'`]\s*\)/.test(text);
    if (["database/lmsStore.js", "index.js"].includes(rel)) continue;
    assert.equal(usesConfig, false, `${rel} must not require db/config (use the store)`);
  }
});

test("lmsStore opens only dbLabTests; index.js opens dbTransactions/dbAdmin read-only for the catch-up and never writes them", () => {
  const store = fs.readFileSync(path.join(LMS, "database/lmsStore.js"), "utf8");
  assert.match(store, /\.dbLabTests/);
  assert.ok(!/\.db(?!LabTests)[A-Z]\w+/.test(store.replace(/dbFactory/g, "")), "lmsStore mentions no other database handle");
  const wiring = fs.readFileSync(path.join(LMS, "index.js"), "utf8");
  assert.ok(!/config\.db(Transactions|Admin)\.(put|bulkDocs|remove|post)/.test(wiring), "HMS databases are only read");
  for (const other of ["dbPatients", "dbStaff", "dbAudit", "dbLedger", "dbClaims"]) assert.ok(!wiring.includes(other), `${other} is not used by the LMS module`);
  // Hospital Setup (settings) is the price/catalogue source: READ ONLY, one query, never written.
  assert.match(wiring, /config\.dbSettings\.query\("settings\/byUserId"/);
  assert.ok(!/config\.dbSettings\.(put|bulkDocs|remove|post|destroy)/.test(wiring), "LMS never writes Hospital Setup");
  assert.equal((wiring.match(/dbSettings/g) || []).length, 1, "dbSettings is referenced exactly once (the catalogue read)");
});

test("LMS code never writes a price: no money-like field name is used when building LMS documents", () => {
  const forbidden = /\b(price|fee|amount|cost|charge)s?\s*:/i;
  for (const f of lmsFiles) {
    const rel = path.relative(LMS, f).replace(/\\/g, "/");
    if (["config/catalogue.js", "index.js"].includes(rel)) continue;        // the read-only catalogue view returns the HMS price to the Super Admin; it stores nothing
    const text = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
    assert.ok(!forbidden.test(text), `${rel} must not build a price field`);
  }
});

test("no LMS file writes into the shared audit database or uses HMS audit helpers", () => {
  for (const f of lmsFiles) {
    const text = fs.readFileSync(f, "utf8");
    assert.ok(!/utils\/audit["']/.test(text), `${f} must not use the shared audit trail`);
    assert.ok(!/dbAudit/.test(text), `${f} must not use dbAudit`);
  }
});

test("no LMS file adds a dependency that HMS does not already ship", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(SERVER, "package.json"), "utf8"));
  const declared = new Set(Object.keys(pkg.dependencies || {}));
  const builtin = new Set(require("module").builtinModules);
  for (const f of lmsFiles) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/require\(\s*["']([^"'.][^"']*)["']\s*\)/g)) {
      const name = m[1].startsWith("@") ? m[1].split("/").slice(0, 2).join("/") : m[1].split("/")[0];
      assert.ok(builtin.has(name) || builtin.has(m[1]) || declared.has(name), `${path.relative(LMS, f)} requires "${m[1]}" which is not an existing HMS dependency`);
    }
  }
});

test("every view the LMS code queries exists in the lms design document", () => {
  const defined = new Set(Object.keys(lmsDesignDoc.views));
  for (const f of lmsFiles) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/store\.query\(\s*["'`](\w+)["'`]/g)) assert.ok(defined.has(m[1]), `${path.relative(LMS, f)} queries unknown view ${m[1]}`);
  }
});

test("every lms view only emits LMS documents (id prefix and type checked) and none uses an HMS field name as key source", () => {
  for (const [name, v] of Object.entries(lmsDesignDoc.views)) {
    assert.match(v.map, /indexOf\("lms:"\) === 0/, `${name} must check the lms: id prefix`);
    assert.match(v.map, /lms_/, `${name} must check the lms_ type`);
    for (const f of ["doc.adminId", "doc.admin ", "doc.createdBy", "doc.createdAt"]) assert.ok(!v.map.includes(f), `${name} must not read ${f}`);
  }
});

test("the lms design document view functions run in PouchDB's sandbox", async () => {
  const { makeTempDb } = require("./helpers");
  const t = await makeTempDb("design");
  try {
    await t.db.put({ _id: "lms:order:1", type: "lms_order", hospitalId: "h", hmsOrderNumber: "R1", hmsTokenNumber: "7", deskId: "d1", orderedAt: "2026-01-01", lmsCreatedAt: "2026-01-01", patient: { patientRef: "P-1" } });
    await t.db.put({ _id: "lms:audit:1", type: "lms_audit", hospitalId: "h", at: "2026-01-01", lmsCreatedAt: "2026-01-01" });
    await t.db.put({ _id: "lms:evt:1", type: "lms_event", hospitalId: "h", at: "2026-01-01", lmsCreatedAt: "2026-01-01" });
    await t.db.put({ _id: "plain-doc", type: "lms_order", hospitalId: "h", hmsOrderNumber: "R2", orderedAt: "2026-01-02" });   // no lms: prefix
    for (const [id, type, extra] of [
      ["lms:cat:A", "lms_category", { code: "A" }], ["lms:test:T", "lms_test", { code: "T" }], ["lms:stype:S", "lms_sample_type", { code: "S" }],
      ["lms:sample:L-261112-0001", "lms_sample", { orderId: "lms:order:1", status: "collected", collectedAt: "2026-01-01", patient: { patientRef: "P-1" } }],
      ["lms:sample:L-261112-0002", "lms_sample", { orderId: "lms:order:1", status: "received", collectedAt: "2026-01-02", patient: { patientRef: "P-1" } }],
      ["lms:result:tx:1", "lms_result", { orderId: "lms:order:1", lineNo: 1, status: "submitted", lmsUpdatedAt: "2026-01-01" }],
      ["lms:report:tx:1", "lms_report", { orderId: "lms:order:1", lineNo: 1, lmsUpdatedAt: "2026-01-01" }],
    ]) await t.db.put({ _id: id, type, hospitalId: "h", lmsCreatedAt: "2026-01-01", ...extra });
    await t.db.put({ _id: "plain-sample", type: "lms_sample", hospitalId: "h", orderId: "x", status: "collected", code: "Z" });   // no lms: prefix: ignored everywhere
    const counts = {};
    for (const view of Object.keys(lmsDesignDoc.views)) counts[view] = (await t.db.query(`lms/${view}`, { reduce: false })).rows.length;
    assert.deepEqual(counts, {
      byTypeAndTime: 10, ordersByToken: 1, ordersByDesk: 1, resultsByOrder: 1, resultsByStatus: 1, reportsByOrder: 1, reportsByTime: 1, ordersByTime: 1, ordersByOrderNumber: 1, ordersByPatientRef: 1, auditByTime: 1, eventsByTime: 1,
      configByType: 3, samplesByOrder: 2, samplesByStatus: 2, samplesByTime: 2, samplesByPatientRef: 2,
    });
  } finally { await t.cleanup(); }
});

test("the HMS route file mounts the module under /lms and the server registers it", () => {
  assert.match(fs.readFileSync(path.join(SERVER, "routes/lms.routes.js"), "utf8"), /router\.use\("\/lms"/);
  assert.match(fs.readFileSync(path.join(SERVER, "index.js"), "utf8"), /'\.\/routes\/lms\.routes'/);
});

test("the authentication middleware is unchanged and /lms is not a public path", () => {
  const auth = fs.readFileSync(path.join(SERVER, "middlewares/auth.js"), "utf8");
  assert.ok(!/\/lms/.test(auth), "authenticateToken does not special-case /lms: every LMS request is authenticated");
});
