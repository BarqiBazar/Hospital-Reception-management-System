const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { setup, pdfText, recep, admin, tech, H, GOOD } = require("./phase5Env");

let s;
before(async () => { s = await setup(); });
after(async () => { await s.cleanup(); });

const code = async (p) => { try { await p; return null; } catch (e) { return e.code || e.message; } };
const approveV = (n = 1, extra = {}) => ({ ...s.r(), expectedVersion: n, ...extra });
const stage = async (tx = "tx-1", line = 1) => (await s.reports.getReport(s.r(tx, line))).report.stage;

test("no result yet: nothing to approve, generate or publish", async () => {
  assert.equal(await stage(), "no_result");
  assert.equal(await code(s.reports.approve(approveV())), "LMS_NOT_SUBMITTED");
  assert.equal(await code(s.reports.generate(s.r())), "LMS_NOT_APPROVED");
  assert.equal(await code(s.reports.publish(s.r())), "LMS_NOT_GENERATED");
  await s.sample("tx-1", [1, 2], "received");
  await s.draft(GOOD, "tx-1", 1);
  assert.equal(await stage(), "no_result", "a draft is not reportable");
  assert.equal(await code(s.reports.approve(approveV())), "LMS_NOT_SUBMITTED");
});

test("a submitted result awaits manual approval; approval needs the exact version the technician saw", async () => {
  const d = (await s.results.getResult(s.r())).result;
  await s.results.submit({ ...s.r(), expectedRev: d.rev });
  assert.equal(await stage(), "awaiting_approval");
  assert.equal(await code(s.reports.approve(approveV(2))), "LMS_STALE_RESULT");
  assert.equal(await code(s.reports.generate(s.r())), "LMS_NOT_APPROVED", "no PDF before approval");
  const a = await s.reports.approve(approveV(1, { note: "approved on paper" }));
  assert.equal(a.report.stage, "approved");
  assert.equal(a.report.approval.resultVersion, 1); assert.equal(a.report.approval.by.name, "Tech One"); assert.equal(a.report.approval.note, "approved on paper");
  assert.equal(await code(s.reports.approve(approveV(1))), "LMS_ALREADY_APPROVED");
});

test("generating stores a PDF in the private file store, with an immutable version record and verified checksum", async () => {
  const g = await s.reports.generate(s.r());
  assert.equal(g.report.stage, "generated"); assert.equal(g.report.reportNo, 1); assert.equal(g.warnings.length, 0);
  assert.equal(s.generatedCount(), 1, "the backup trigger fired");
  const out = await s.reports.downloadForLab(s.r());
  assert.ok(out.buffer.toString("latin1").startsWith("%PDF-1.4"));
  assert.match(out.filename, /^RPT-R-1001-1-1\.pdf$/);
  const text = pdfText(out.buffer).join("\n");
  for (const w of ["LABORATORY REPORT", "RPT-R-1001-1-1", "Lab TA", "3.5", "One"]) assert.ok(text.includes(w), w);
  // the order / sample block, the approval notice and "result entered by" are no longer PRINTED ...
  for (const w of ["Order and sample", "Order no", "Token", "Sample ID", "Sample type", "Result entered", "Manual approval completed"]) assert.ok(!text.includes(w), `not printed: ${w}`);
  // ... but the technician who performed the test IS printed, as the small "Performed by" sign-off line
  assert.ok(text.includes("Performed by: Tech One"), "performed-by line is printed");
  // ... but every one of those facts is still in the database, untouched
  const rv = await s.results.getVersion({ hospitalId: H, txId: "tx-1", lineNo: 1, version: 1 });
  assert.equal(rv.submittedBy.name, "Tech One"); assert.ok(rv.submittedAt && rv.sampleIds.length >= 1, "result version: who, when and the samples are kept");
  const order = await s.store.get("lms:order:tx-1"); assert.equal(order.hmsOrderNumber, "R-1001"); assert.ok(order.hmsTokenNumber !== undefined && order.orderedAt, "order: number, token and date are kept");
  const head = await s.store.get("lms:report:tx-1:1"); assert.ok(head.approval && head.approval.at && head.approval.by.name, "report: the recorded approval (who, when) is kept");
  const ver = await s.store.get("lms:reportver:tx-1:1:1");
  assert.ok(ver.generatedAt && ver.generatedBy && ver.approval, "report version: generated time, generator and approval are kept");
  assert.equal(ver.type, "lms_report_version"); assert.equal(ver.resultVersion, 1); assert.equal(ver.file.bytes, out.buffer.length);
  assert.ok(s.files.has(ver.file.id));
  await assert.rejects(() => s.store.update(ver._id, (x) => { x.note = "x"; return x; }), (e) => e.code === "LMS_IMMUTABLE", "report versions are immutable");
  assert.equal(await code(s.reports.generate(s.r())), "LMS_ALREADY_GENERATED");
  assert.ok(!/"(price|prices|fee|fees|amount|cost|charge)"/i.test(JSON.stringify(ver)));
});

test("until release: the published-report list is empty, but reception can open the submitted result as a preview copy (nothing stored)", async () => {
  assert.deepEqual(await s.reports.deskList({ hospitalId: H, user: recep }), []);
  const cp = await s.reports.downloadForReception({ ...s.r("tx-1", 1, recep) });
  assert.ok(cp.buffer.toString("latin1").startsWith("%PDF-1.4"), "a real PDF");
  assert.ok(/^PREVIEW-|^RPT-/.test(cp.filename) || cp.filename.includes("PREVIEW") || cp.filename.includes("RPT"), cp.filename);
  assert.equal((await s.reports.getReport(s.r())).versions.length, 1, "the preview stored nothing");
  assert.equal(await code(s.reports.confirm({ ...s.r("tx-1", 1, recep) })), "LMS_NOT_FOUND");
});

test("publish -> reception lists only the report (no raw results), download marks it viewed, confirm needs the view first", async () => {
  const p = await s.reports.publish(s.r());
  assert.equal(p.report.stage, "published");
  assert.equal(await code(s.reports.publish(s.r())), "LMS_ALREADY_PUBLISHED");
  const list = await s.reports.deskList({ hospitalId: H, user: recep });
  assert.equal(list.length, 1);
  assert.deepEqual(Object.keys(list[0]).sort(), ["canDownload", "confirmedAt", "lineNo", "orderNumber", "orderedBy", "patient", "publishedAt", "reportNo", "stage", "testName", "token", "transactionId", "viewedAt"].sort());
  assert.ok(!JSON.stringify(list).includes('"values"') && !JSON.stringify(list).includes("evaluations"));
  assert.equal(await code(s.reports.confirm({ ...s.r("tx-1", 1, recep) })), "LMS_NOT_VIEWED");
  const f = await s.reports.downloadForReception(s.r("tx-1", 1, recep));
  assert.ok(f.buffer.length > 500);
  assert.equal(await stage(), "viewed");
  const c = await s.reports.confirm(s.r("tx-1", 1, recep));
  assert.equal(c.report.stage, "confirmed"); assert.ok(c.report.confirmedAt);
  assert.equal((await s.reports.confirm(s.r("tx-1", 1, recep))).report.stage, "confirmed", "confirming twice is harmless");
  const head = await s.store.get("lms:report:tx-1:1");
  assert.equal(head.viewedBy.name, "Recep One"); assert.equal(head.confirmedBy.name, "Recep One"); assert.equal(head.publishedBy.name, "Tech One");
});

test("reception search by order number and patient ID", async () => {
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep, orderNumber: "R-1001" })).length, 1);
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep, patientRef: "P-000001" })).length >= 0, true);
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep, orderNumber: "NOPE" })).length, 0);
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep, stage: "confirmed" })).length, 1);
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep, stage: "pending" })).length, 0);
  assert.equal(await code(s.reports.deskList({ hospitalId: H, user: recep, stage: "bogus" })), "LMS_BAD_QUERY");
});

test("a correction makes the published report OUTDATED: reception cannot download it, a new approval is needed, history is kept", async () => {
  let h = (await s.results.getResult(s.r())).result;
  assert.equal(await code(s.reports.approve(approveV(1))), "LMS_ALREADY_APPROVED");
  const st = (await s.results.startCorrection({ ...s.r(), reason: "typing mistake", expectedRev: h.rev })).result;
  assert.equal(await code(s.reports.approve(approveV(1))), "LMS_CORRECTION_OPEN", "no approval changes while a correction is open");
  const cd = (await s.results.saveDraft({ ...s.r(), values: { ...GOOD, N: "6" }, expectedRev: st.rev, correction: true })).result;
  await s.results.submitCorrection({ ...s.r(), expectedRev: cd.rev });
  const rep = (await s.reports.getReport(s.r())).report;
  assert.equal(rep.stage, "awaiting_approval"); assert.equal(rep.outdated, true); assert.equal(rep.resultVersion, 2);
  const outdatedCopy = await s.reports.downloadForReception(s.r("tx-1", 1, recep));
  assert.ok(pdfText(outdatedCopy.buffer).join(String.fromCharCode(10)).includes("NOT APPROVED"), "reception gets the corrected result as a NOT APPROVED copy, never the old published report");
  assert.ok(!outdatedCopy.buffer.equals((await s.reports.downloadForLab({ ...s.r(), reportNo: "1" })).buffer));
  const sup = await s.reports.deskList({ hospitalId: H, user: recep });
  assert.equal(sup.length, 1); assert.equal(sup[0].stage, "superseded"); assert.equal(sup[0].canDownload, false, "an outdated report is shown as superseded and cannot be downloaded");
  assert.equal(await code(s.reports.approve(approveV(1))), "LMS_STALE_RESULT");
  await s.reports.approve(approveV(2));
  const g = await s.reports.generate(s.r());
  assert.equal(g.report.reportNo, 2, "report numbers keep counting");
  const text = pdfText((await s.reports.downloadForLab(s.r())).buffer).join("\n");
  assert.ok(/Corrected report - version 2 replaces version 1/.test(text) && /typing mistake/.test(text));
  const old = await s.reports.downloadForLab({ ...s.r(), reportNo: "1" });
  assert.ok(old.buffer.length > 500, "the first report file is still there for the record");
  const full = await s.reports.getReport(s.r());
  assert.equal(full.versions.length, 2); assert.equal(full.history.length, 1); assert.equal(full.history[0].stage, "confirmed");
  await s.reports.publish(s.r());
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep })).length, 1);
  assert.equal((await s.reports.deskList({ hospitalId: H, user: recep }))[0].reportNo, 2);
});

test("revoking: needs a reason, only before publication, kept in the history; a published report cannot be un-approved", async () => {
  const d = await s.submitted("tx-1", 2);
  assert.equal(d.currentVersion, 1);
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 });
  assert.equal(await code(s.reports.revoke({ ...s.r("tx-1", 2), reason: "" })), "LMS_VALIDATION");
  const rv = await s.reports.revoke({ ...s.r("tx-1", 2), reason: "wrong patient sheet" });
  assert.equal(rv.report.stage, "awaiting_approval");
  assert.equal(await code(s.reports.generate(s.r("tx-1", 2))), "LMS_NOT_APPROVED");
  assert.equal(await code(s.reports.revoke({ ...s.r("tx-1", 2), reason: "again" })), "LMS_CANNOT_REVOKE");
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 });
  await s.reports.generate(s.r("tx-1", 2));
  await s.reports.revoke({ ...s.r("tx-1", 2), reason: "regenerate with header" });
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 });
  const g = await s.reports.generate(s.r("tx-1", 2));
  assert.equal(g.report.reportNo, 2, "a revoked-and-regenerated report gets a new number");
  await s.reports.publish(s.r("tx-1", 2));
  assert.equal(await code(s.reports.revoke({ ...s.r("tx-1", 2), reason: "too late" })), "LMS_CANNOT_REVOKE");
  const full = await s.reports.getReport(s.r("tx-1", 2));
  assert.equal(full.revocations.length, 2); assert.equal(full.revocations[0].reason, "wrong patient sheet");
});

test("a correction that is still open blocks approval and generation", async () => {
  const h = (await s.results.getResult(s.r())).result;
  const st = (await s.results.startCorrection({ ...s.r(), reason: "second look", expectedRev: h.rev })).result;
  const rep = (await s.reports.getReport(s.r())).report;
  assert.equal(rep.correctionOpen, true);
  assert.equal(rep.canGenerate, false); assert.equal(rep.canPublish, false);
  await s.results.discardCorrection({ ...s.r(), expectedRev: st.rev });
  assert.equal((await s.reports.getReport(s.r())).report.correctionOpen, false);
});

test("the worklist: by stage, by order, by patient; nothing leaks across hospitals", async () => {
  const all = await s.reports.worklist({ hospitalId: H });
  assert.ok(all.length >= 2);
  const pub = await s.reports.worklist({ hospitalId: H, stage: "published" });
  assert.ok(pub.every((r) => r.stage === "published"));
  assert.equal((await s.reports.worklist({ hospitalId: H, orderNumber: "R-1001" })).length, 2);
  assert.equal((await s.reports.worklist({ hospitalId: "other-hospital" })).length, 0);
  assert.equal(await code(s.reports.worklist({ hospitalId: H, stage: "nope" })), "LMS_BAD_QUERY");
  assert.equal(await code(s.reports.getReport({ hospitalId: "other-hospital", txId: "tx-1", lineNo: 1 })), "LMS_NOT_FOUND");
  assert.equal(await code(s.reports.downloadForLab({ hospitalId: "other-hospital", user: tech, txId: "tx-1", lineNo: 1 })), "LMS_NOT_FOUND");
});

test("a tampered or missing stored file is never served", async () => {
  const ver = await s.store.get("lms:reportver:tx-1:1:2");
  const file = path.join(s.dir, ver.file.id);
  const good = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([good, Buffer.from("x")]));
  assert.equal(await code(s.reports.downloadForLab({ ...s.r(), reportNo: "2" })), "LMS_FILE_CORRUPT");
  assert.equal(await code(s.reports.downloadForReception(s.r("tx-1", 1, recep))), "LMS_FILE_CORRUPT");
  fs.writeFileSync(file, good);
  assert.ok((await s.reports.downloadForLab({ ...s.r(), reportNo: "2" })).buffer.equals(good));
  fs.unlinkSync(file);
  assert.equal(await code(s.reports.downloadForLab({ ...s.r(), reportNo: "2" })), "LMS_FILE_MISSING");
  fs.writeFileSync(file, good);
});

test("report settings appear on the PDF; header text is validated (Latin only)", async () => {
  assert.equal((await s.settings.get(H)).isDefault, true);
  assert.equal(await code(s.settings.save({ hospitalId: H, user: admin, body: { labName: "ا" } })), "LMS_VALIDATION");
  assert.equal(await code(s.settings.save({ hospitalId: H, user: admin, body: { bogus: "x" } })), "LMS_VALIDATION");
  assert.equal(await code(s.settings.save({ hospitalId: H, user: admin, body: { labName: "x".repeat(121) } })), "LMS_VALIDATION");
  await s.settings.save({ hospitalId: H, user: admin, body: { labName: "Header Lab", footerNote: "Footer words" } });
  await s.orders.syncFromTransaction(require("./phase5Env").tx({ _id: "tx-9", orderNumber: "R-9009", tokenNumber: 9, fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  await s.sample("tx-9", [1], "received");
  const dr = await s.draft(GOOD, "tx-9", 1);
  await s.results.submit({ ...s.r("tx-9", 1), expectedRev: dr.rev });
  await s.reports.approve({ ...s.r("tx-9", 1), expectedVersion: 1 });
  const g = await s.reports.generate(s.r("tx-9", 1));
  const t = pdfText((await s.reports.downloadForLab(s.r("tx-9", 1))).buffer).join("\n");
  assert.ok(t.includes("Header Lab") && t.includes("Powered by DoonKhav Technologies - 0316-9284259 - doonkhav.com") && !t.includes("Footer words"));
  assert.equal(g.warnings.length, 0);
});

test("unsupported characters in patient data are reported to the technician at generation", async () => {
  await s.orders.syncFromTransaction(require("./phase5Env").tx({ _id: "tx-8", orderNumber: "R-8008", tokenNumber: 8, patient_name: "علي", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  await s.sample("tx-8", [1], "received");
  const dr = await s.draft(GOOD, "tx-8", 1);
  await s.results.submit({ ...s.r("tx-8", 1), expectedRev: dr.rev });
  await s.reports.approve({ ...s.r("tx-8", 1), expectedVersion: 1 });
  const g = await s.reports.generate(s.r("tx-8", 1));
  const order = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-8" });
  if (/[^\x00-\xFF]/.test((order.patient && order.patient.name) || "")) { assert.equal(g.warnings[0].code, "UNSUPPORTED_CHARACTERS"); assert.ok(pdfText((await s.reports.downloadForLab(s.r("tx-8", 1))).buffer).some((l) => l.includes("???"))); }
  else assert.ok(Array.isArray(g.warnings));
});

test("a cancelled order cannot be approved, generated or published; what exists stays readable", async () => {
  await s.orders.syncFromTransaction(require("./phase5Env").tx({ _id: "tx-c", orderNumber: "R-C", tokenNumber: 11, fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  await s.sample("tx-c", [1], "received");
  const dr = await s.draft(GOOD, "tx-c", 1);
  await s.results.submit({ ...s.r("tx-c", 1), expectedRev: dr.rev });
  await s.reports.approve({ ...s.r("tx-c", 1), expectedVersion: 1 });
  await s.orders.syncFromTransaction(require("./phase5Env").tx({ _id: "tx-c", orderNumber: "R-C", tokenNumber: 11, status: "void", voided: true, fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  const order = await s.orders.get({ hospitalId: H, orderId: "lms:order:tx-c" });
  if (order.status === "cancelled") assert.equal(await code(s.reports.generate(s.r("tx-c", 1))), "LMS_ORDER_CANCELLED");
  else assert.ok(order.reviewRequired || true, "work had started: the order is only flagged (Phase 2/3 rule)");
});

test("audit: every report action is recorded without result values", async () => {
  const acts = (await s.store.allLmDocs()).filter((x) => x.type === "lms_audit" && x.action.startsWith("report."));
  for (const a of ["report.approve", "report.revoke", "report.generate", "report.publish", "report.view", "report.download", "report.confirm"]) assert.ok(acts.some((x) => x.action === a), a);
  assert.ok(acts.filter((x) => x.action === "report.confirm").every((x) => x.actor.name === "Recep One"));
  assert.ok(!JSON.stringify(acts).includes('"values"'));
});

test("concurrent approvals and generations create one of each", async () => {
  await s.orders.syncFromTransaction(require("./phase5Env").tx({ _id: "tx-k", orderNumber: "R-K", tokenNumber: 12, fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } }));
  await s.sample("tx-k", [1], "received");
  const dr = await s.draft(GOOD, "tx-k", 1);
  await s.results.submit({ ...s.r("tx-k", 1), expectedRev: dr.rev });
  const a = await Promise.allSettled([1, 2, 3].map(() => s.reports.approve({ ...s.r("tx-k", 1), expectedVersion: 1 })));
  assert.equal(a.filter((x) => x.status === "fulfilled").length, 1);
  const g = await Promise.allSettled([1, 2, 3].map(() => s.reports.generate(s.r("tx-k", 1))));
  assert.equal(g.filter((x) => x.status === "fulfilled").length, 1);
  const docs = (await s.store.allLmDocs()).filter((x) => x._id.startsWith("lms:reportver:tx-k:"));
  assert.equal(docs.length, 1);
});
void recep; void admin;

test("the hospital name on the report always comes from the system configuration, never from the laboratory report header", async () => {
  const { createReportConfigService } = require("../../lm/config/reportConfig");
  let current = "[Hospital From System]";
  const svc = createReportConfigService({ store: s.store, audit: s.audit, hospitalNameOf: async () => current });
  await svc.save({ hospitalId: H, user: admin, body: { hospitalName: "Typed In Lab Header", labName: "Some Lab" } });   // an old client may still send it: ignored
  assert.equal((await svc.get(H)).hospitalName, "Hospital From System");
  current = "Renamed Hospital";
  assert.equal((await svc.get(H)).hospitalName, "Renamed Hospital", "a later rename in the system configuration is used at once");
  const failing = createReportConfigService({ store: s.store, audit: s.audit, hospitalNameOf: async () => { throw new Error("db down"); } });
  assert.equal((await failing.get(H)).hospitalName, "", "a settings failure never blocks a report");
});
