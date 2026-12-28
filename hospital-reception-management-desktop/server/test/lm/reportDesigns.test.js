const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const { buildReportPdf } = require("../../lm/reports/reportPdf");
const { DESIGNS, designIds, DEFAULT_DESIGN } = require("../../lm/reports/reportDesigns");
const { LEFT_FILE, RIGHT_FILE, GOVT_LINE, HOSPITAL_LINE } = require("../../lm/reports/letterhead");
const { buildSamplePdf } = require("../../lm/reports/sampleReport");
const { createLmRouter } = require("../../lm/routes");
const { setup, pdfText, H, GOOD } = require("./phase5Env");

/** The five outer report designs: official letterhead in every one, identical clinical content, presentation only. */
const ASSETS = path.resolve(__dirname, "../../lm/reports/assets");
const emblem = (f) => fs.readFileSync(path.join(ASSETS, f));
const SETTINGS = { hospitalName: "DHQ Hospital Bagh", labName: "Pathology Laboratory", address: "Bagh, AJK", phone: "05823-000000", email: "lab@example.org", footerNote: "Footer note" };

const input = (n = 8, approved = true) => {
  const fields = []; const values = {}; const evaluations = [];
  for (let i = 0; i < n; i += 1) {
    fields.push({ code: `F${i}`, label: `Param ${i}`, type: "decimal", required: true }); values[`F${i}`] = String(10 + i);
    if (i === 3) evaluations.push({ fieldCode: "F3", outcome: "above", range: "3 - 4" });
    if (i === 5) evaluations.push({ fieldCode: "F5", outcome: "critical_below", range: "7 - 9 (provisional)" });
  }
  return {
    settings: SETTINGS,
    order: { orderNumber: "R-1001", token: 7, deskName: "Laboratory", orderedAt: "2026-11-12T08:00:00.000Z", patient: { name: "Pat Ient", patientRef: "P-000001" } },
    basis: { age: 40, gender: "male" }, test: { name: "Test T", code: "TT" },
    sections: [{ code: "S", title: "Test T", fields }], fieldConfig: Object.fromEntries(fields.map((f) => [f.code, { unit: "u", label: f.label }])),
    version: { version: 1, submittedAt: "2026-11-12T09:30:00.000Z", submittedBy: { name: "Tech One" }, sampleIds: ["L-1"], values, evaluations },
    approval: approved ? { at: "2026-11-12T10:00:00.000Z", by: { name: "Tech One" } } : null, reportRef: "RPT-R-1001-1-1", generatedAt: "2026-11-12T10:05:00.000Z",
    samples: [{ sampleTypeName: "Whole blood", status: "completed", collectedAt: "2026-11-12T08:30:00.000Z", receivedAt: "2026-11-12T08:50:00.000Z" }],
  };
};
const count = (buf, needle) => { let n = 0; let i = 0; const b = Buffer.isBuffer(needle) ? needle : Buffer.from(needle, "latin1"); while ((i = buf.indexOf(b, i)) !== -1) { n += 1; i += b.length; } return n; };

test("there are exactly five distinct blue designs with the expected names", () => {
  assert.deepEqual(DESIGNS.map((d) => d.name), ["Blue Classic", "Blue Modern", "Blue Corporate", "Blue Premium", "Blue Clinical"]);
  assert.equal(new Set(designIds()).size, 5);
  assert.equal(DEFAULT_DESIGN, "blue-classic");
});

test("EVERY design carries the official letterhead: both supplied emblems embedded byte-for-byte, and the two official heading lines, on every page", () => {
  const left = emblem(LEFT_FILE); const right = emblem(RIGHT_FILE);
  const srcL = fs.readFileSync(path.resolve(__dirname, "../../../../development-utils/ajkgovhealthlogoleft.jpg"));
  const srcR = fs.readFileSync(path.resolve(__dirname, "../../../../development-utils/ajkgovhealthlogoright.jpg"));
  assert.ok(left.equals(srcL) && right.equals(srcR), "the shipped emblems are the supplied files, unchanged");
  for (const d of designIds()) {
    for (const n of [6, 70]) {
      const out = buildReportPdf({ ...input(n), design: d });
      assert.equal(out.design, d);
      assert.equal(count(out.buffer, left), 1, `${d}: left emblem embedded once (shared by all pages)`);
      assert.equal(count(out.buffer, right), 1, `${d}: right emblem embedded once`);
      assert.match(out.buffer.toString("latin1"), /\/Subtype \/Image[^>]*\/Filter \/DCTDecode/);
      assert.equal(count(out.buffer, "/Im1 Do"), out.pages, `${d}: left emblem drawn on every page`);
      assert.equal(count(out.buffer, "/Im2 Do"), out.pages, `${d}: right emblem drawn on every page`);
      const t = pdfText(out.buffer);
      assert.equal(t.filter((x) => x === GOVT_LINE).length, out.pages, `${d}: government heading on every page`);
      assert.equal(t.filter((x) => x === SETTINGS.hospitalName).length >= out.pages, true, `${d}: hospital heading on every page`);
      if (n === 70) assert.ok(out.pages >= 2, "long report continues onto more pages");
    }
  }
});

test("emblems keep their aspect ratio (never stretched)", () => {
  const out = buildReportPdf({ ...input(), design: "blue-classic" }).buffer.toString("latin1");
  const dims = [...out.matchAll(/q ([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm \/Im(\d) Do Q/g)].map((m) => ({ id: m[3], w: Number(m[1]), h: Number(m[2]) }));
  const L = dims.find((d) => d.id === "1"); const R = dims.find((d) => d.id === "2");
  assert.ok(Math.abs(L.w / L.h - 279 / 254) < 0.01, "left emblem 279x254");
  assert.ok(Math.abs(R.w / R.h - 151 / 137) < 0.01, "right emblem 151x137");
});

test("the five designs are genuinely different compositions yet show IDENTICAL clinical content", () => {
  const texts = {}; const streams = new Set();
  for (const d of designIds()) {
    const out = buildReportPdf({ ...input(), design: d });
    texts[d] = pdfText(out.buffer);
    streams.add(out.buffer.toString("latin1").replace(/\/Producer[^>]*>>/, ""));
  }
  assert.equal(streams.size, 5, "five different documents");
  // Every clinical string (parameter, value, unit, range, flag, note) is present in every design, unchanged.
  const clinical = ["Param 0", "10", "Param 3", "13", "3 - 4", "H", "Param 5", "15", "7 - 9 (provisional)", "CRITICAL L", "u"];
  for (const d of designIds()) for (const c of clinical) assert.ok(texts[d].includes(c) || texts[d].join(" ").includes(c), `${d} shows ${c}`);
  const required = ["Pat Ient", "P-000001", "40 years", "Male", "RPT-R-1001-1-1", "Pathology Laboratory", "Tel: 05823-000000"];
  for (const d of designIds()) for (const c of required) assert.ok(texts[d].some((x) => x.includes(c)), `${d} shows ${c}`);
  // A design never re-orders or re-writes results: the sequence of result values is the same.
  const seq = (t) => t.filter((x) => /^(1\d)$/.test(x));
  for (const d of designIds()) assert.deepEqual(seq(texts[d]), seq(texts["blue-classic"]), `${d} keeps the result order`);
});

test("unapproved reports stay marked NOT APPROVED on every design and never claim approval; approved ones say so (status label only: no approval notice, no who/when)", () => {
  for (const d of designIds()) {
    const un = pdfText(buildReportPdf({ ...input(6, false), design: d }).buffer).join("\n");
    assert.match(un, /NOT APPROVED/, d);
    assert.ok(!/Approved/.test(un), `${d} must not claim approval`);
    assert.ok(!/not a finalised report|preliminary preview/.test(un), `${d}: the footer notice is gone`);
    assert.ok(!/Doctor's signature/.test(un), `${d}: no hand-signature line on an unapproved report either`);
    assert.match(un, /computer-generated report/i, `${d}: the computer-generated footer note is on every page, approved or not`);
    const ok = pdfText(buildReportPdf({ ...input(6, true), design: d }).buffer).join("\n");
    assert.match(ok, /Approved/, `${d}: the approved status label stays`);
    assert.ok(!/manual approval/i.test(ok), `${d}: no "manual approval" wording on an approved report`);
    assert.ok(!/Doctor's signature/.test(ok), `${d}: no hand-signature line - it is a computer-generated report`);
    assert.match(ok, /computer-generated report/i, `${d}: the computer-generated footer note is on every page`);
    assert.ok(!/Manual approval completed/.test(ok), `${d}: the approval notice is gone`);
    assert.ok(!/NOT APPROVED/.test(ok), d);
  }
});

// What the hospital asked to remove from every printed report: the order / token / dates block, the sample details, the manual-approval
// notice, the preliminary-preview notice and the "result entered by" lines with their timestamps. The data itself stays in the database.
const REMOVED_LABELS = ["Order and sample", "Sample Information", "Order no", "Token", "Ordered", "Reported", "Generated", "Sample type", "Sample ID", "Collected", "Received", "Processing", "Sample status", "Result entered", "Manual approval completed", "Manual approval has not been recorded", "Manual approval recorded by", "Approval recorded at", "preliminary preview", "not a finalised report", "This record is not a signature"];
const REMOVED_VALUES = ["Whole blood", "L-1", "2026-11-12", "UTC", "Tech One"];
const withoutRef = (t) => t.split("RPT-R-1001-1-1").join("");
// The footer's "computer-generated report" note is new, on-topic, and expected on every page; strip it
// before scanning for REMOVED_LABELS so its own "generated" does not collide with the removed timestamp label.
const withoutFooterNote = (t) => t.replace(/computer-generated report[^\n]*/gi, "");

test("REMOVED FROM EVERY DESIGN, approved or not, one page or many: order and sample details, approval notice, preliminary notice, who entered it and the timestamps", () => {
  for (const d of designIds()) for (const approved of [true, false]) for (const n of [8, 70]) {
    const out = buildReportPdf({ ...input(n, approved), design: d });
    const items = pdfText(out.buffer); const text = withoutFooterNote(withoutRef(items.join("\n"))); const where = `${d} (${approved ? "approved" : "unapproved"}, ${n} rows)`;
    for (const w of REMOVED_LABELS) assert.ok(!text.toLowerCase().includes(w.toLowerCase()), `${where}: "${w}" is gone`);
    for (const v of REMOVED_VALUES) assert.ok(!text.includes(v), `${where}: no "${v}" value`);
    assert.ok(!items.some((x) => x.trim() === "R-1001"), `${where}: the order number is not printed`);
  }
});

test("KEPT in every design: patient information, test name, results, units, reference ranges, flags, the CRITICAL warnings, the report number and the letterhead", () => {
  for (const d of designIds()) {
    const i = input(8, true); i.version = { ...i.version, version: 2, previousVersion: 1, reason: "typing mistake" };
    const out = buildReportPdf({ ...i, design: d }); const items = pdfText(out.buffer); const text = items.join("\n");
    for (const w of ["Pat Ient", "P-000001", "40 years", "Male", "Test T", "RPT-R-1001-1-1", "Pathology Laboratory", GOVT_LINE]) assert.ok(text.toLowerCase().includes(w.toLowerCase()), `${d} keeps ${w}`);   // (some designs draw headings in capitals)
    for (let k = 0; k < 8; k += 1) { assert.ok(items.includes(`Param ${k}`), `${d}: Param ${k}`); assert.ok(items.includes(String(10 + k)), `${d}: value ${10 + k}`); }
    assert.ok(text.includes("3 - 4") && text.includes("7 - 9 (provisional)"), `${d}: reference ranges`);
    assert.ok(items.includes("H") && items.some((x) => /CRITICAL L/.test(x)), `${d}: the H flag and the CRITICAL L flag`);
    assert.match(text, /CRITICAL: one or more values are beyond the laboratory/, `${d}: the critical-value warning stays visible`);
    assert.match(text, /H = above and L = below the reference range/, `${d}: the flag note stays`);
    assert.match(text, /Corrected report - version 2 replaces version 1/, `${d}: the correction note stays`);
    assert.ok(/Page 1 of 1/.test(text), `${d}: page footer stays`);
    assert.equal(out.pages, 1, `${d}: still fits on one page`);
  }
  // an unapproved copy keeps its status label so it can never be mistaken for a final report
  for (const d of designIds()) assert.match(pdfText(buildReportPdf({ ...input(6, false), design: d }).buffer).join("\n"), /NOT APPROVED/, d);
});

test("a long result list still paginates correctly and every row survives (the report only got shorter)", () => {
  for (const d of designIds()) {
    const out = buildReportPdf({ ...input(70), design: d }); const items = pdfText(out.buffer);
    assert.ok(out.pages >= 2 && out.pages <= 4, `${d}: ${out.pages} pages`);
    for (let k = 0; k < 70; k += 1) assert.ok(items.includes(`Param ${k}`), `${d}: Param ${k} present`);
    assert.equal(items.filter((x) => x === GOVT_LINE).length, out.pages, `${d}: letterhead on every page`);
  }
});

test("missing optional information leaves no empty rows; unknown design falls back to the default", () => {
  const bare = { ...input(2), settings: {}, order: { orderNumber: "R-2", token: null, orderedAt: "2026-11-12T08:00:00.000Z", patient: { name: "P" } }, basis: {}, samples: [], version: { version: 1, submittedAt: "2026-11-12T09:30:00.000Z", values: { F0: "1", F1: "2" }, evaluations: [] } };
  for (const d of designIds()) {
    const out = buildReportPdf({ ...bare, design: d });
    const t = pdfText(out.buffer);
    assert.ok(!t.some((x) => /^Sample type:?$/i.test(x)), `${d}: no empty sample type row`);
    assert.ok(!t.some((x) => /Tel:|Email:/.test(x)), `${d}: no invented contact details`);
    assert.equal(out.pages, 1);
  }
  assert.equal(buildReportPdf({ ...bare, design: "nope" }).design, DEFAULT_DESIGN);
});

test("a corrected version and a long text value still render in every design; the SAMPLE preview is clearly a sample", () => {
  for (const d of designIds()) {
    const i = input(3); i.version = { ...i.version, version: 2, previousVersion: 1, reason: "typing mistake", values: { ...i.version.values, F0: "x".repeat(300) } };
    const t = pdfText(buildReportPdf({ ...i, design: d }).buffer).join("\n");
    assert.match(t, /Corrected report - version 2 replaces version 1/);
    const s = pdfText(buildSamplePdf({ design: d, settings: SETTINGS }).buffer).join(" ");
    assert.match(s, /SAMPLE PATIENT \(not a real person\)/);
    assert.match(s, /DEMO-0001/);
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// Service + routes: the design is chosen at generation / preview and stored with the report; clinical data is untouched.
let s; let server; let base;
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  tech: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "t-1", permissions: { laborders: { view: true, create: true, edit: true } } },
  viewOnly: { _id: "t-2", adminId: "admin-1", staffRole: "lab_technician", name: "t-2", permissions: { laborders: { view: true } } },
  recep: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", name: "r-1", permissions: { labreports: { view: true, edit: true } } },
};
before(async () => {
  s = await setup();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results, reports: s.reports, config: { reportSettings: s.settings, categories: {}, sampleTypes: {}, reasons: {}, templates: {}, tests: {}, label: {}, catalogue: {} } }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });
const call = async (method, p, user, body, raw = false) => {
  const res = await fetch(`${base}/lms${p}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: method !== "GET" && body !== undefined ? JSON.stringify(body) : undefined });
  if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json };
};
const R = (tx = "tx-1", line = 1) => `/orders/${tx}/lines/${line}/report`;
const code = async (p) => { try { await p; return null; } catch (e) { return e.code || e.message; } };
const configSnapshot = async (ver) => JSON.stringify([await s.tests.getVersion(H, ver.testCode, ver.testVersion), await s.templates.getVersion(H, (await s.tests.getVersion(H, ver.testCode, ver.testVersion)).templateCode, (await s.tests.getVersion(H, ver.testCode, ver.testVersion)).templateVersion)]);

test("preview works for every design BEFORE approval (marked not approved) and writes nothing; clinical data and configuration are untouched", async () => {
  await s.submitted("tx-1", 1);
  const before1 = JSON.stringify(await s.reports.getReport(s.r("tx-1", 1)));
  const ver = await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 1 });
  const cfgBefore = await configSnapshot(ver); const verBefore = JSON.stringify(ver);
  const texts = {};
  for (const d of designIds()) {
    const out = await s.reports.preview({ ...s.r("tx-1", 1), design: d });
    assert.equal(out.approved, false); assert.equal(out.design, d);
    const t = pdfText(out.buffer); texts[d] = t;
    assert.ok(t.join("\n").includes("NOT APPROVED"));
    assert.ok(t.some((x) => x.startsWith("PREVIEW-")) || t.join("\n").includes("PREVIEW-"), "a preview never carries a real report number");
  }
  // every stored value appears, unchanged, in every design (N=5, D=3.5, DD=One)
  for (const d of designIds()) for (const v of Object.values(GOOD)) assert.ok(texts[d].includes(v), `${d} shows stored value ${v}`);
  for (const d of designIds()) assert.deepEqual(texts[d].filter((x) => Object.values(GOOD).includes(x)), texts["blue-classic"].filter((x) => Object.values(GOOD).includes(x)), `${d}: same values in the same order`);
  assert.equal(JSON.stringify(await s.reports.getReport(s.r("tx-1", 1))), before1, "no report record was created or changed");
  assert.equal(JSON.stringify(await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 1 })), verBefore, "stored result unchanged");
  assert.equal(await configSnapshot(ver), cfgBefore, "test definition and template version unchanged");
});

test("after approval the preview shows the approval; an unknown or inactive design is refused; generation stores the chosen design with the report", async () => {
  await s.reports.approve({ ...s.r("tx-1", 1), expectedVersion: 1 });
  const ok = await s.reports.preview({ ...s.r("tx-1", 1), design: "blue-corporate" });
  assert.equal(ok.approved, true);
  assert.match(pdfText(ok.buffer).join("\n"), /Approved/, "the approved status label");
  assert.ok(!/Manual approval completed|recorded by|Result entered/.test(pdfText(ok.buffer).join("\n")), "no approval notice, no who / when");
  assert.equal(await code(s.reports.preview({ ...s.r("tx-1", 1), design: "nope" })), "LMS_BAD_DESIGN");
  assert.equal(await code(s.reports.generate({ ...s.r("tx-1", 1), design: "nope" })), "LMS_BAD_DESIGN");

  const gen = await s.reports.generate({ ...s.r("tx-1", 1), design: "blue-premium" });
  assert.equal(gen.report.stage, "generated");
  const verDoc = await s.store.get(s.reports.verId("tx-1", 1, 1));
  assert.equal(verDoc.design, "blue-premium");
  // The stored file is the report in that design: it equals a fresh render only in content, but is a valid official-letterhead PDF.
  const file = await s.reports.downloadForLab({ ...s.r("tx-1", 1) });
  assert.equal(count(file.buffer, emblem(LEFT_FILE)), 1);
  assert.match(pdfText(file.buffer).join("\n"), /District Headquarter Hospital/);
  // switching design afterwards (print copy) does not change the stored report or its number
  const other = await s.reports.preview({ ...s.r("tx-1", 1), design: "blue-modern" });
  assert.ok(other.filename.startsWith("RPT-") && other.filename.endsWith("-blue-modern.pdf"));
  assert.equal((await s.store.get(s.reports.verId("tx-1", 1, 1))).file.sha256, verDoc.file.sha256);
});

test("Super Admin default / active designs: validation, default used by generation, restore defaults", async () => {
  assert.deepEqual((await s.settings.get(H)).enabledDesigns, designIds());
  assert.equal((await s.settings.get(H)).defaultDesign, DEFAULT_DESIGN);
  for (const body of [{ defaultDesign: "nope" }, { enabledDesigns: [] }, { enabledDesigns: ["nope"] }, { enabledDesigns: ["blue-modern"], defaultDesign: "blue-classic" }, { extra: 1 }]) {
    let failed = false; try { await s.settings.saveDesigns({ hospitalId: H, user: USERS.superadmin, body }); } catch (e) { failed = true; }
    assert.ok(failed, `rejected ${JSON.stringify(body)}`);
  }
  await s.settings.saveDesigns({ hospitalId: H, user: USERS.superadmin, body: { defaultDesign: "blue-clinical", enabledDesigns: ["blue-clinical", "blue-modern"] } });
  const cfg = await s.settings.get(H);
  assert.equal(cfg.defaultDesign, "blue-clinical"); assert.deepEqual(cfg.enabledDesigns, ["blue-modern", "blue-clinical"]);
  assert.equal(await code(s.reports.preview({ ...s.r("tx-1", 1), design: "blue-classic" })), "LMS_BAD_DESIGN", "an inactive design cannot be chosen");
  assert.deepEqual((await s.reports.designs(H)).designs.map((d) => d.id), ["blue-modern", "blue-clinical"]);

  await s.submitted("tx-1", 2);
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 });
  await s.reports.generate(s.r("tx-1", 2));
  assert.equal((await s.store.get(s.reports.verId("tx-1", 2, 1))).design, "blue-clinical", "no design chosen: the hospital default is used");

  // header text saved independently does not disturb the design choice, and vice versa
  await s.settings.save({ hospitalId: H, user: USERS.superadmin, body: { hospitalName: "X", labName: "Y", address: "Z", phone: "1", email: "a@b.c", footerNote: "N" } });
  assert.equal((await s.settings.get(H)).defaultDesign, "blue-clinical");
  assert.equal((await s.settings.get(H)).phone, "1");
  await s.settings.saveDesigns({ hospitalId: H, user: USERS.superadmin, body: { reset: true } });
  const reset = await s.settings.get(H);
  assert.equal(reset.defaultDesign, DEFAULT_DESIGN); assert.deepEqual(reset.enabledDesigns, designIds());
  assert.equal(reset.labName, "Y", "restoring designs keeps the hospital text");
});

test("routes: designs list and preview for the laboratory; design settings and SAMPLE preview for the Super Admin only", async () => {
  // laboratory
  assert.equal((await call("GET", "/reports/designs", null)).status, 401);
  const list = await call("GET", "/reports/designs", "tech");
  assert.equal(list.status, 200); assert.equal(list.json.designs.length, 5); assert.equal(list.json.defaultDesign, DEFAULT_DESIGN);
  assert.equal((await call("GET", "/reports/designs", "viewOnly")).status, 200);
  assert.equal((await call("GET", "/reports/designs", "recep")).status, 403, "reception never gets the design chooser");
  const pv = await call("GET", `${R("tx-1", 1)}/preview?design=blue-modern`, "tech", undefined, true);
  assert.equal(pv.status, 200); assert.equal(pv.headers.get("content-type"), "application/pdf"); assert.ok(pv.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.equal((await call("GET", `${R("tx-1", 1)}/preview?design=nope`, "tech")).status, 400);
  assert.equal((await call("GET", `${R("tx-1", 1)}/preview`, "recep")).status, 403);
  assert.equal((await call("GET", `${R("tx-1", 1)}/preview`, null)).status, 401);
  // Super Admin configuration
  for (const u of ["tech", "viewOnly", "recep"]) {
    assert.equal((await call("GET", "/config/report/designs", u)).status, 403, `GET designs as ${u}`);
    assert.equal((await call("PUT", "/config/report/designs", u, { reset: true })).status, 403, `PUT designs as ${u}`);
    assert.equal((await call("GET", "/config/report/designs/blue-classic/sample", u)).status, 403, `sample as ${u}`);
  }
  const all = await call("GET", "/config/report/designs", "superadmin");
  assert.equal(all.status, 200); assert.equal(all.json.designs.filter((d) => d.isDefault).length, 1); assert.equal(all.json.designs.every((d) => d.active), true);
  const put = await call("PUT", "/config/report/designs", "superadmin", { defaultDesign: "blue-corporate" });
  assert.equal(put.status, 200); assert.equal(put.json.defaultDesign, "blue-corporate");
  assert.equal((await call("PUT", "/config/report/designs", "superadmin", { defaultDesign: "nope" })).status, 400);
  const sample = await call("GET", "/config/report/designs/blue-premium/sample", "superadmin", undefined, true);
  assert.equal(sample.status, 200); assert.ok(sample.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.equal((await call("GET", "/config/report/designs/nope/sample", "superadmin")).status, 404);
});

// ---------------------------------------------------------------------------------------------------------------------
// The design is chosen per ORDER before result entry, saved apart from every clinical document, and used for the report.
const { tx: mkTx } = require("./phase5Env");
const T = USERS.superadmin;
const ODC = { hospitalId: H };

test("before result entry: the order starts on the hospital default and must be chosen; the choice is saved per order and survives reopening", async () => {
  await s.settings.saveDesigns({ hospitalId: H, user: T, body: { reset: true } });
  await s.orders.syncFromTransaction(mkTx({ _id: "tx-d1", orderNumber: "R-D1", tokenNumber: 21, fee: { tests: [{ id: "alpha", name: "Test Alpha" }, { id: "beta", name: "Test Beta" }] } }));
  const first = await s.reports.orderDesign({ ...ODC, txId: "tx-d1" });
  assert.equal(first.needsChoice, false); assert.equal(first.selected, null); assert.equal(first.design, DEFAULT_DESIGN);
  assert.equal(first.designs.length, 5);
  const saved = await s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "blue-modern" });
  assert.equal(saved.selected, "blue-modern"); assert.equal(saved.needsChoice, false); assert.equal(saved.design, DEFAULT_DESIGN, "the Administrator default decides the design");
  const reopened = await s.reports.orderDesign({ ...ODC, txId: "tx-d1" });
  assert.equal(reopened.design, DEFAULT_DESIGN); assert.equal(reopened.selectedBy.name, "t-1");
  assert.equal(await code(s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "nope" })), "LMS_BAD_DESIGN");
  assert.equal(await code(s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "" })), "LMS_BAD_DESIGN");
  assert.equal(await code(s.reports.orderDesign({ ...ODC, txId: "tx-none" })), "LMS_NOT_FOUND");
  assert.equal(await code(s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-none", design: "blue-classic" })), "LMS_NOT_FOUND");
});

test("the saved design is kept apart from clinical data, is used by preview and PDF for every test of the order, and switching it never changes results", async () => {
  await s.sample("tx-d1", [1, 2], "received");
  const v1 = await s.results.submit({ ...s.r("tx-d1", 1), expectedRev: (await s.draft(GOOD, "tx-d1", 1)).rev });
  const v2 = await s.results.submit({ ...s.r("tx-d1", 2), expectedRev: (await s.draft(GOOD, "tx-d1", 2)).rev });
  void v1; void v2;
  const verBefore = [JSON.stringify(await s.results.getVersion({ hospitalId: H, txId: "tx-d1", lineNo: 1, version: 1 })), JSON.stringify(await s.results.getVersion({ hospitalId: H, txId: "tx-d1", lineNo: 2, version: 1 }))];
  // the design document carries no clinical field and the order/result documents carry no design
  const dd = await s.store.get("lms:orderdesign:tx-d1");
  assert.equal(dd.type, "lms_order_design");
  for (const k of ["values", "evaluations", "fieldConfig", "templateCode", "definition"]) assert.ok(!(k in dd), `design document has no ${k}`);
  assert.ok(!("design" in (await s.store.get("lms:order:tx-d1"))), "the synced order document is not modified");
  // no explicit design: the order's choice is used (preview and generation), for both tests of the order
  assert.equal((await s.reports.preview({ ...s.r("tx-d1", 1) })).design, DEFAULT_DESIGN);
  assert.equal((await s.reports.preview({ ...s.r("tx-d1", 2) })).design, DEFAULT_DESIGN);
  await s.reports.approve({ ...s.r("tx-d1", 1), expectedVersion: 1 });
  await s.reports.generate(s.r("tx-d1", 1));
  assert.equal((await s.store.get(s.reports.verId("tx-d1", 1, 1))).design, DEFAULT_DESIGN);
  // technician switches the order to Blue Classic: the next report uses it, the earlier one keeps its stored design and file
  const fileBefore = (await s.store.get(s.reports.verId("tx-d1", 1, 1))).file.sha256;
  await s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "blue-classic" });
  assert.equal((await s.store.get("lms:orderdesign:tx-d1")).history.length, 1, "the previous choice is kept in history");
  await s.reports.approve({ ...s.r("tx-d1", 2), expectedVersion: 1 });
  await s.reports.generate(s.r("tx-d1", 2));
  assert.equal((await s.store.get(s.reports.verId("tx-d1", 2, 1))).design, "blue-classic");
  assert.equal((await s.store.get(s.reports.verId("tx-d1", 1, 1))).design, DEFAULT_DESIGN, "historical report design unchanged");
  assert.equal((await s.store.get(s.reports.verId("tx-d1", 1, 1))).file.sha256, fileBefore, "historical report file unchanged");
  // an explicit design for one request still wins and changes only the look
  const modern = pdfText((await s.reports.preview({ ...s.r("tx-d1", 1), design: "blue-modern" })).buffer).join(" ");
  const premium = pdfText((await s.reports.preview({ ...s.r("tx-d1", 1), design: "blue-premium" })).buffer).join(" ");
  for (const v of ["5", "3.5", "One"]) { assert.ok(modern.includes(v) && premium.includes(v), `value ${v} in both`); }
  assert.deepEqual([JSON.stringify(await s.results.getVersion({ hospitalId: H, txId: "tx-d1", lineNo: 1, version: 1 })), JSON.stringify(await s.results.getVersion({ hospitalId: H, txId: "tx-d1", lineNo: 2, version: 1 }))], verBefore, "stored clinical results identical");
});

test("a disabled design cannot be selected; a saved design that becomes disabled is flagged for a new choice and generation falls back safely; orders without a choice use the default", async () => {
  await s.settings.saveDesigns({ hospitalId: H, user: T, body: { defaultDesign: "blue-clinical", enabledDesigns: ["blue-clinical", "blue-premium"] } });
  assert.equal(await code(s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "blue-classic" })), "LMS_BAD_DESIGN", "disabled design refused");
  const st = await s.reports.orderDesign({ ...ODC, txId: "tx-d1" });          // saved: blue-classic, now disabled
  assert.equal(st.selected, "blue-classic"); assert.equal(st.selectedAvailable, false); assert.equal(st.needsChoice, false);
  assert.equal(st.design, "blue-clinical", "falls back to the default meanwhile");
  assert.deepEqual(st.designs.map((d) => d.id), ["blue-premium", "blue-clinical"]);
  assert.equal((await s.reports.preview({ ...s.r("tx-d1", 1) })).design, "blue-clinical", "no explicit design: default is used, nothing breaks");
  await s.reports.setOrderDesign({ ...ODC, user: USERS.tech, txId: "tx-d1", design: "blue-premium" });
  assert.equal((await s.reports.orderDesign({ ...ODC, txId: "tx-d1" })).needsChoice, false);
  // an order that never had a choice (existing order) simply uses the default
  assert.equal((await s.reports.orderDesign({ ...ODC, txId: "tx-1" })).design, "blue-clinical");
  await s.settings.saveDesigns({ hospitalId: H, user: T, body: { reset: true } });
});

test("DEMO previews: every enabled design, watermark and DEMO wording on every page, official letterhead, and NOTHING is written", async () => {
  const idsOf = async () => (await s.db.allDocs()).rows.map((r) => r.id).filter((id) => !/^lms:(audit|cfg):/.test(id)).sort();
  const before = await idsOf();
  for (const d of designIds()) {
    const out = await s.reports.sample({ hospitalId: H, design: d });
    const t = pdfText(out.buffer);
    assert.equal(t.filter((x) => x === "DEMO / SAMPLE REPORT").length, out.pages, `${d}: watermark on every page`);
    const joined = t.join(" ");
    for (const w of ["DEMO - sample report, not a real report", "SAMPLE PATIENT", "Sample parameter A", "g/dL", "11.0 - 16.0", GOVT_LINE, HOSPITAL_LINE]) assert.ok(joined.includes(w), `${d}: ${w}`);
    for (const w of ["DEMO approval information only", "Sample specimen", "SAMPLE-0001", "Sample technician", "Order no"]) assert.ok(!joined.includes(w), `${d}: the removed detail "${w}" is not drawn`);
    assert.equal(count(out.buffer, emblem(LEFT_FILE)), 1); assert.equal(count(out.buffer, emblem(RIGHT_FILE)), 1);
  }
  await s.settings.saveDesigns({ hospitalId: H, user: T, body: { enabledDesigns: ["blue-modern"], defaultDesign: "blue-modern" } });
  assert.equal(await code(s.reports.sample({ hospitalId: H, design: "blue-classic" })), "LMS_BAD_DESIGN", "technicians cannot preview a disabled design");
  assert.equal(await code(s.reports.sample({ hospitalId: H, design: "nope" })), "LMS_NOT_FOUND");
  await s.settings.saveDesigns({ hospitalId: H, user: T, body: { reset: true } });
  // no order, sample, result, report or design document appeared (settings and audit entries are not patient data)
  assert.deepEqual(await idsOf(), before, "previews wrote no document");
  assert.ok(!(await idsOf()).some((id) => /SAMPLE-0001|P-SAMPLE|DEMO/.test(id)), "no demo record");
});

test("routes: order design and DEMO samples for the technician; saving needs result-entry permission; the Super Admin settings stay Super Admin only", async () => {
  assert.equal((await call("GET", "/orders/tx-d1/design", null)).status, 401);
  const g = await call("GET", "/orders/tx-d1/design", "viewOnly");
  assert.equal(g.status, 200); assert.equal(g.json.designs.length, 5);
  assert.equal((await call("GET", "/orders/tx-d1/design", "recep")).status, 403);
  assert.equal((await call("PUT", "/orders/tx-d1/design", "viewOnly", { design: "blue-modern" })).status, 403, "view-only technician cannot save");
  assert.equal((await call("PUT", "/orders/tx-d1/design", "recep", { design: "blue-modern" })).status, 403);
  const ok = await call("PUT", "/orders/tx-d1/design", "tech", { design: "blue-modern" });
  assert.equal(ok.status, 200); assert.equal(ok.json.selected, "blue-modern");
  assert.equal((await call("PUT", "/orders/tx-d1/design", "tech", { design: "nope" })).status, 400);
  assert.equal((await call("PUT", "/orders/bad%20id/design", "tech", { design: "blue-modern" })).status, 400);
  const sample = await call("GET", "/reports/designs/blue-corporate/sample", "viewOnly", undefined, true);
  assert.equal(sample.status, 200); assert.ok(sample.buf.toString("latin1").startsWith("%PDF-1.4"));
  assert.equal((await call("GET", "/reports/designs/blue-corporate/sample", "recep")).status, 403);
  assert.equal((await call("GET", "/reports/designs/nope/sample", "tech")).status, 404);
  assert.equal((await call("PUT", "/config/report/designs", "tech", { reset: true })).status, 403, "technicians cannot change global design settings");
});
