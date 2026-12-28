/**
 * End-to-end check of the ONLINE report e-mail, against a real (test) CouchDB. Developer tool, not part of the app.
 *
 *   E2E_COUCH=http://user:pass@127.0.0.1:15990 E2E_EMAIL=someone@example.com E2E_PATIENT=Tabarak \
 *   E2E_PREFIX=https://hospital.example.org/r/ [E2E_SAVE_PDF=/path/report.pdf] node scripts/e2e-report-online.js
 *
 * It uses REAL PouchDB (LevelDB) databases in a throw-away folder, the real laboratory services (order -> sample -> result -> approval ->
 * PDF -> publish), the real PDF file store with its labfiles mirror, and the real scheduled-sync scheduler to push to CouchDB
 * (databases hrms_labtests and hrms_labfiles only). Then it pulls into a SECOND empty PouchDB to prove the data really arrived.
 * The online service on the VPS (report-drop/online.js) then sees the released report and e-mails the patient.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const PouchDB = require("pouchdb");
const p4 = require("../test/lm/phase4Env");
const p5 = require("../test/lm/phase5Env");
const { createFileStore } = require("../lm/files/fileStore");
const { createSyncScheduler } = require("../db/syncScheduler");

const COUCH = (process.env.E2E_COUCH || "").replace(/\/+$/, "");
const EMAIL = process.env.E2E_EMAIL;
const PATIENT = process.env.E2E_PATIENT || "Test Patient";
const PREFIX = process.env.E2E_PREFIX;
if (!COUCH || !EMAIL || !PREFIX) { console.error("Set E2E_COUCH, E2E_EMAIL and E2E_PREFIX."); process.exit(2); }
const mask = (u) => u.replace(/\/\/[^@]*@/, "//***@");

const step = (n, t) => console.log(`\n[${n}] ${t}`);
const ok = (t) => console.log(`    OK  ${t}`);
const fail = (t) => { console.error(`    FAIL ${t}`); process.exitCode = 1; };

(async () => {
  const stamp = Date.now();
  const txId = `tx-e2e-${stamp}`;
  step(1, `Register the patient "${PATIENT}" (e-mail on the order) and a laboratory order`);
  const s = await p5.setup({ now: () => new Date(), publicPrefix: () => PREFIX });
  await s.orders.syncFromTransaction(p4.tx({
    _id: txId, orderNumber: `R-E2E-${String(stamp).slice(-6)}`, patient_name: PATIENT, patient_email: EMAIL, patient_age: 28, patient_gender: "female",
    createdAt: new Date().toISOString(), fee: { tests: [{ id: "alpha", name: "Complete Blood Count (CBC)" }] },
  }));
  const order = await s.store.get(`lms:order:${txId}`);
  ok(`order ${order.hmsOrderNumber} for ${order.patient.name}, e-mail kept on the order: ${order.patient.email ? "yes" : "NO"}`);

  step(2, "Laboratory work: sample received -> result submitted -> approved -> PDF generated");
  await s.sample(txId, [1], "received");
  const draft = await s.draft(p5.GOOD, txId, 1);
  await s.results.submit({ ...s.ref(txId, 1), expectedRev: draft.rev });
  await s.reports.approve({ ...s.r(txId, 1), expectedVersion: 1 });
  const gen = await s.reports.generate(s.r(txId, 1));
  ok(`PDF generated: ${gen.file.bytes} bytes, ${gen.file.pages} page(s), report ${gen.file.reportNo}`);
  const head0 = await s.store.get(`lms:report:${txId}:1`);
  const link0 = await s.store.get(`lms:publink:${head0.publicLink.code}`);
  if (link0.released) fail("the link is already released before publishing"); else ok(`link made at generation (QR code): ${head0.publicLink.url}, released=false`);

  step(3, "Publish (released to the patient)");
  const pub = await s.reports.publish(s.r(txId, 1));
  const link = await s.store.get(`lms:publink:${head0.publicLink.code}`);
  if (pub.report.stage === "published" && link.released && link.releasedFileId) ok(`published; link document released=true, file ${link.releasedFileId}, patient e-mail on link: ${link.patient.email ? "yes" : "NO"}`);
  else fail("publish did not release the link");

  step(4, "Local PDF store -> labfiles database (the mirror that replicates)");
  const labfiles = new PouchDB(path.join(os.tmpdir(), `e2e-labfiles-${stamp}`));
  const mirrorStore = createFileStore({ dir: s.dir, mirrorDb: labfiles });
  const mirrored = await mirrorStore.mirrorAll();
  const mdoc = await labfiles.get(`lmsfile:${link.releasedFileId}`, { attachments: false }).catch(() => null);
  if (mdoc && mdoc._attachments && mdoc._attachments["file.pdf"]) ok(`copied ${mirrored.copied}/${mirrored.total}; lmsfile:${link.releasedFileId} has the PDF attachment`); else fail("the PDF is not in the labfiles database");

  step(5, `Scheduled sync round: local PouchDB -> CouchDB ${mask(COUCH)}`);
  const remoteTests = new PouchDB(`${COUCH}/hrms_labtests`, { ajax: { timeout: 60000 } });
  const remoteFiles = new PouchDB(`${COUCH}/hrms_labfiles`, { ajax: { timeout: 60000 } });
  const targets = [{ name: "labtests", local: s.db, remote: remoteTests }, { name: "labfiles", local: labfiles, remote: remoteFiles }];
  const status = {};
  const sched = createSyncScheduler({
    targets: () => targets,
    syncOnce: (t, ctx) => new Promise((resolve, reject) => {
      const h = t.local.sync(t.remote, { retry: false });
      ctx.cancel = () => h.cancel();
      h.on("change", () => ctx.progress()).on("complete", resolve).on("error", reject);
    }),
    tracker: { setStatus: (n, st, e) => { status[n] = { st, e }; }, onChange() {}, setSchedule() {} },
    settings: { mode: "scheduled", intervalMinutes: 60, jitterPercent: 25, retryMinutes: 5, stallMinutes: 2 },
    logError: (...a) => console.error("   ", ...a),
  });
  sched.start({ firstDelayMs: 3_600_000 });          // armed far away: we trigger the round ourselves, as "Sync now"
  const t0 = Date.now();
  const round = await sched.syncNow();
  ok(`round finished in ${Date.now() - t0} ms: ok=${round.ok} failed=${round.failed} documents moved=${round.written}; statuses ${JSON.stringify(Object.fromEntries(Object.entries(status).map(([k, v]) => [k, v.st])))}`);
  if (!round.ok) fail(`sync problem: ${JSON.stringify(status)}`);
  const next = sched.status();
  const minutes = Math.round((next.nextAt - Date.now()) / 60000);
  if (minutes >= 44 && minutes <= 60) ok(`next round armed in ${minutes} min (random 45-60: never later than one hour)`); else fail(`next round in ${minutes} min`);
  sched.stop();

  step(6, "Check CouchDB itself");
  const rLink = await remoteTests.get(`lms:publink:${link.code}`).catch((e) => ({ error: e.message }));
  const rFile = await remoteFiles.get(`lmsfile:${link.releasedFileId}`, { attachments: true }).catch((e) => ({ error: e.message }));
  if (rLink.released === true && rLink.patient && rLink.patient.email === EMAIL.toLowerCase()) ok(`CouchDB has the released link document for ${rLink.patient.name}`); else fail(`link document on CouchDB: ${JSON.stringify(rLink).slice(0, 200)}`);
  const sameBytes = rFile._attachments && rFile._attachments["file.pdf"] && Buffer.from(rFile._attachments["file.pdf"].data, "base64").equals(fs.readFileSync(s.files.absolutePath(link.releasedFileId)));
  if (sameBytes) ok("CouchDB has the PDF and it is byte-identical to the local file"); else fail("the PDF on CouchDB differs or is missing");

  step(7, "Pull test: a brand-new empty PouchDB receives the same documents from CouchDB");
  const fresh = new PouchDB(path.join(os.tmpdir(), `e2e-fresh-${stamp}`));
  await fresh.replicate.from(remoteTests);
  const pulled = await fresh.get(`lms:publink:${link.code}`).catch(() => null);
  if (pulled && pulled.released) ok(`the empty database pulled ${(await fresh.info()).doc_count} documents, including the released link`); else fail("pull did not deliver the link");

  if (process.env.E2E_SAVE_PDF) { fs.copyFileSync(s.files.absolutePath(link.releasedFileId), process.env.E2E_SAVE_PDF); ok(`PDF saved to ${process.env.E2E_SAVE_PDF}`); }

  console.log("\n==== RESULT ====");
  console.log(`link code : ${link.code}`);
  console.log(`link      : ${link.url}`);
  console.log(`report ref: ${link.releasedReportRef}`);
  console.log(`patient   : ${PATIENT} <${EMAIL}>`);
  console.log(process.exitCode ? "SOME CHECKS FAILED" : "ALL LOCAL <-> COUCHDB CHECKS PASSED. Now the VPS service should e-mail the patient.");
  await fresh.destroy(); await labfiles.destroy(); await s.cleanup();
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("E2E crashed:", e && e.stack || e); process.exit(1); });
