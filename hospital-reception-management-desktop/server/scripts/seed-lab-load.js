/**
 * LABORATORY LOAD seed → ISOLATED LOCAL env. Adds N complete laboratory visits (default 1,000,000 = "10 lakh") on top of
 * whatever patients already exist. Every visit is written straight to the databases (bulkDocs), because going through the
 * services (recovery journals, audit, locks, one PDF each) would take days. Per visit:
 *
 *   patient (repeat visitors)  →  HMS lab transaction (paid)  →  LM order  →  sample(s) (collected → received → processing → completed)
 *   →  result head + immutable version 1 (submitted)  →  report head + report version (approved / generated / published / viewed / confirmed)
 *
 * Realistic mix: ~72% published, ~8% viewed, ~6% confirmed, ~4% generated, ~3% approved, ~3% result submitted (awaiting approval),
 * ~2% sample only (result not entered), ~2% order only (no sample yet). Dates are spread over DAYS days.
 *
 * The report PDF of every generated/published report points to ONE shared PDF per test (marked LOAD-TEST DATA), written once
 * to the private file folder: 10 lakh real PDFs would be ~20 GB. Everything else (lists, counts, filters, search, tokens, QR
 * links) is real data. Deterministic ids: a re-run skips batches that already exist, so it can be stopped and resumed.
 *
 * FORCES the "local" environment (separate folder, no CouchDB sync). Run with the apps STOPPED:
 *     ELECTRON_RUN_AS_NODE=1 <electron.exe> scripts/seed-lab-load.js
 *     ORDERS=1000000 PATIENTS=250000 DAYS=365 BATCH=1500 ...
 */
require("dotenv").config();
const envConfig = require("../utils/envConfig");
try { envConfig.setOverride("local"); } catch (e) { /* ignore */ }
process.env.HMS_ENV = "local";
process.env.COUCH_DB_URI = "";
process.env.COUCH_DB_URI_PROD = "";

const crypto = require("crypto");
const path = require("path");
const bcrypt = require("bcryptjs");
const db = require("../db/config");
const { formatPatientId, PATIENT_ID_PREFIX } = require("../utils/patientId");
const bootstrap = require("../utils/bootstrap");
const { buildOrder } = require("../lm/orders/orderService");
const { fieldsOf } = require("../lm/config/templates");
const { createFileStore } = require("../lm/files/fileStore");
const { buildReportPdf } = require("../lm/reports/reportPdf");
const { appDataBase } = require("../utils/paths");

const ORDERS = parseInt(process.env.ORDERS || "1000000", 10);
const PATIENTS = parseInt(process.env.PATIENTS || String(Math.max(1000, Math.round(ORDERS / 4))), 10);
const DAYS = parseInt(process.env.DAYS || "365", 10);
const BATCH = parseInt(process.env.BATCH || "1500", 10);
const TAG = "labseed";

// ---- deterministic randomness (so a re-run produces the same ids and a resumed batch is a no-op) ----
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const pick = (r, a) => a[Math.floor(r() * a.length)];
const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));

const FIRST_M = ["Muhammad", "Ahmed", "Ali", "Hassan", "Hussain", "Bilal", "Usman", "Imran", "Kashif", "Fahad", "Zohaib", "Waqas", "Adnan", "Saad", "Umar", "Danish", "Tariq", "Naveed", "Shahid", "Asif"];
const FIRST_F = ["Ayesha", "Fatima", "Zainab", "Maryam", "Hina", "Sadia", "Nadia", "Rabia", "Amna", "Sana", "Iqra", "Noor", "Aliya", "Saba", "Bushra", "Mahnoor", "Kiran", "Sidra", "Faiza", "Nimra"];
const LAST = ["Khan", "Malik", "Chaudhry", "Shah", "Butt", "Awan", "Qureshi", "Sheikh", "Bhatti", "Raja", "Abbasi", "Mughal", "Satti", "Kayani", "Gilani", "Dar", "Mir", "Lone", "Bhat"];
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Kotli", "Mirpur", "Bhimber", "Neelum", "Hattian Bala"];
const PTYPES = ["Civil", "Civil", "Civil", "Government Employee", "Government Employee", "Health Card"];

const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);
const iso = (d) => d.toISOString();
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

const person = (i) => {
  const r = rng(i * 7919 + 13);
  const gender = r() < 0.5 ? "male" : "female";
  return {
    gender, name: `${gender === "female" ? pick(r, FIRST_F) : pick(r, FIRST_M)} ${pick(r, LAST)}`, father: `${pick(r, FIRST_M)} ${pick(r, LAST)}`,
    age: int(r, 1, 85), phone: `03${int(r, 0, 4)}${int(r, 0, 9)}-${int(r, 1000000, 9999999)}`, district: pick(r, DISTRICTS), ptype: pick(r, PTYPES), card: int(r, 1000000, 9999999),
  };
};

/** A plausible value for one template field (this is test data; no clinical meaning). */
const valueFor = (r, f, cfg) => {
  const opts = (cfg && cfg.options) || f.options || [];
  switch (f.type) {
    case "dropdown": return opts.length ? String(pick(r, opts)) : "Normal";
    case "multiselect": return opts.length ? [String(pick(r, opts))] : [];
    case "posneg": return r() < 0.8 ? "negative" : "positive";
    case "percentage": return String(int(r, 5, 70));
    case "numeric": return String(int(r, 1, 300));
    case "decimal": return (int(r, 10, 2000) / 10).toFixed(1);
    default: return "Within the expected range";
  }
};

(async () => {
  const t0 = Date.now();
  try {
    console.log(`\n=== LAB LOAD SEED (LOCAL env) — ${ORDERS.toLocaleString()} lab visits, ${PATIENTS.toLocaleString()} patients, ${DAYS} days ===`);
    await bootstrap.seedBaseAccountsIfEmpty();
    await bootstrap.ensureOpdDesks();
    const { setupDesignDocs } = require("../utils/setupDesignDocs");
    await setupDesignDocs();

    const admins = await allDocs(db.dbAdmin);
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    const hospitalId = superAdmin._id;
    const staff = await allDocs(db.dbStaff);
    let desk = staff.filter((s) => s.staffRole === "receptionist" && s.opdType === "laboratory");
    if (!desk.length) desk = staff.filter((s) => s.staffRole === "receptionist");
    if (!desk.length) throw new Error("No receptionist account found.");
    const slim = (u) => ({ _id: u._id, name: u.name, username: u.username, staffRole: "receptionist" });
    const opds = (await allDocs(db.dbOpds)).filter((o) => o.status !== "inactive");
    const labOpd = opds.find((o) => o.kind === "laboratory") || opds[0];
    const technician = { _id: superAdmin._id, name: superAdmin.name || "Laboratory Technician", username: superAdmin.username || "admin" };
    const tech = { id: technician._id, name: technician.name };

    // ---- laboratory catalogue (active tests with a complete configuration) ----
    const cfgDocs = (await db.dbLabConfig.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter(Boolean);
    const byId = new Map(cfgDocs.map((d) => [d._id, d]));
    const stypes = new Map(cfgDocs.filter((d) => d.type === "lms_sample_type").map((d) => [d.code, d]));
    const catalogue = [];
    for (const t of cfgDocs.filter((d) => d.type === "lms_test" && d.active && d.hmsTestId && d.hospitalId === hospitalId)) {
      const tv = byId.get(`lms:testver:${t.code}:${t.currentVersion || t.version || 1}`) || byId.get(`lms:testver:${t.code}:1`);
      if (!tv || !tv.templateCode) continue;
      const tp = byId.get(`lms:tplver:${tv.templateCode}:${tv.templateVersion}`);
      if (!tp) continue;
      const sType = (tv.sampleRequirements[0] || {}).sampleTypeCode;
      if (!sType) continue;
      catalogue.push({ code: t.code, hmsTestId: t.hmsTestId, name: tv.hmsTestName || tv.name, version: tv.version, tplCode: tv.templateCode, tplVersion: tv.templateVersion, fields: fieldsOf(tp.definition), fieldConfig: tv.fieldConfig || {}, sampleTypeCode: sType, sampleTypeName: (stypes.get(sType) || {}).name || sType, price: 0 });
    }
    if (!catalogue.length) throw new Error("No active laboratory tests are configured. Run: scripts/seed-lm-starter.js (and link tests to Hospital Setup).");
    console.log(`  catalogue: ${catalogue.length} active tests`);

    // ---- shared demo PDF, one per test ----
    const files = createFileStore({ dir: path.join(appDataBase, "lms-files") });
    const settingsDoc = (await db.dbSettings.allDocs({ include_docs: true })).rows.map((r) => r.doc).find((d) => d && !d._id.startsWith("_")) || {};
    const lm = require("../lm").getServices();
    let reportSettings = { hospitalName: settingsDoc.clinicName || "Hospital", labName: "Laboratory" };
    try { if (lm && lm.reportSettings && lm.reportSettings.get) reportSettings = await lm.reportSettings.get(hospitalId); } catch (e) { /* use the minimal settings */ }
    const nowDate = new Date();
    for (const t of catalogue) {
      const r = rng(1);
      const values = {}; for (const f of t.fields) values[f.code] = valueFor(r, f, t.fieldConfig[f.code]);
      const pdf = buildReportPdf({
        design: undefined, settings: reportSettings, demo: true, watermark: "LOAD-TEST DATA",
        order: { orderNumber: "T-0-LOADTEST", token: 1, deskName: "Laboratory", orderedAt: iso(nowDate), patient: { name: "LOAD-TEST PATIENT (not a real person)", patientRef: `${PATIENT_ID_PREFIX}-TEST-0000`, fatherHusbandName: "-" } },
        basis: { age: 30, gender: "female" }, test: { name: t.name, code: t.code },
        sections: [{ code: "S", title: t.name, fields: t.fields }], fieldConfig: t.fieldConfig,
        version: { version: 1, submittedAt: iso(nowDate), submittedBy: { name: tech.name }, sampleIds: ["L0"], values, evaluations: [] },
        approval: { at: iso(nowDate), by: { name: tech.name } }, reportRef: `RPT-LOADTEST-${t.code}`, generatedAt: iso(nowDate),
        samples: [{ sampleTypeName: t.sampleTypeName, status: "completed", collectedAt: iso(nowDate), receivedAt: iso(nowDate), startedAt: iso(nowDate) }],
      });
      const f = files.put(pdf.buffer);
      t.file = { id: f.id, sha256: f.sha256, bytes: f.bytes }; t.pages = pdf.pages; t.design = pdf.design;
    }
    console.log("  shared demo PDFs written");

    // ---- counters / bases ----
    const refCounter = await db.dbTransactionsRef.get("id_counter").catch(() => ({ _id: "id_counter", last_transaction_ref: 0 }));
    const metaId = `${TAG}_meta`;
    let meta = await db.dbPatientsId.get(metaId).catch(() => null);
    if (!meta) {
      const pc = await db.dbPatientsId.get(`series_counter:${PATIENT_ID_PREFIX}`).catch(() => ({ _id: `series_counter:${PATIENT_ID_PREFIX}`, last_seq: 0 }));
      meta = { _id: metaId, patientBase: pc.last_seq || 0, refBase: refCounter.last_transaction_ref || 0 };
      await db.dbPatientsId.put(meta);
    }
    const seqDoc = await db.dbLabTests.get("lms:seq:sample:all").catch(() => null);
    let sampleBase = 0;
    const sampleMeta = await db.dbLabTests.get(`lms:${TAG}:samplebase`).catch(() => null);
    if (sampleMeta) sampleBase = sampleMeta.n; else { sampleBase = seqDoc ? seqDoc.n : 0; await db.dbLabTests.put({ _id: `lms:${TAG}:samplebase`, type: "lms_event", hospitalId, schemaVersion: 1, n: sampleBase, lmsCreatedAt: iso(nowDate) }); }

    // ---- patients ----
    const have = await db.dbPatients.get(`${TAG}-p-${PATIENTS - 1}`).catch(() => null);
    if (!have) {
      let buf = [];
      for (let i = 0; i < PATIENTS; i++) {
        const p = person(i);
        buf.push({ _id: `${TAG}-p-${i}`, patient_id: formatPatientId(meta.patientBase + i + 1), name: p.name, fatherHusbandName: p.father, gender: p.gender, age: p.age, phone: p.phone,
          location: { district: p.district, tehsil: "", unionCouncil: "", village: "" }, patientType: p.ptype, cardNumber: p.ptype === "Civil" ? "" : `${p.ptype === "Health Card" ? "HC" : "SC"}-${p.card}`, createdBy: hospitalId, createdAt: iso(nowDate) });
        if (buf.length >= 5000) { await db.dbPatients.bulkDocs(buf); buf = []; if (i % 50000 < 5000) console.log(`  patients: ${i + 1}/${PATIENTS}`); }
      }
      if (buf.length) await db.dbPatients.bulkDocs(buf);
      const pcid = `series_counter:${PATIENT_ID_PREFIX}`;
      const pc = await db.dbPatientsId.get(pcid).catch(() => ({ _id: pcid, last_seq: 0 }));
      pc.last_seq = Math.max(pc.last_seq || 0, meta.patientBase + PATIENTS);
      await db.dbPatientsId.put(pc);
    }
    console.log(`  patients ready: ${PATIENTS.toLocaleString()}`);

    // ---- visits ----
    const STAGES = [["published", 0.72], ["viewed", 0.08], ["confirmed", 0.06], ["generated", 0.04], ["approved", 0.03], ["submitted", 0.03], ["sampled", 0.02], ["ordered", 0.02]];
    const stageOf = (x) => { let acc = 0; for (const [s, p] of STAGES) { acc += p; if (x < acc) return s; } return "published"; };
    const span = DAYS * 86400000;
    let lastSample = sampleBase; let done = 0; let skipped = 0;
    const year = (d) => d.getFullYear();

    for (let start = 0; start < ORDERS; start += BATCH) {
      const end = Math.min(ORDERS, start + BATCH);
      // Sample numbers are assigned by position (3 per visit at most reserved) so a skipped batch cannot shift the next one.
      if (await db.dbLabTests.get(`lms:order:${TAG}-${end - 1}`).then(() => true).catch(() => false)) { skipped += end - start; done = end; lastSample = Math.max(lastSample, sampleBase + end * 2); continue; }
      const tx = []; const lab = [];
      for (let n = start; n < end; n++) {
        const r = rng(n * 104729 + 7);
        const created = new Date(nowDate.getTime() - Math.floor((1 - (n / ORDERS)) * 0 + (1 - n / ORDERS) * span) - int(r, 0, 3000) * 1000);
        const stage = stageOf(r());
        const pIdx = int(r, 0, PATIENTS - 1); const p = person(pIdx);
        const rec = desk[n % desk.length];
        const lines = r() < 0.8 ? 1 : 2;
        const picked = []; while (picked.length < lines) { const t = pick(r, catalogue); if (!picked.includes(t)) picked.push(t); }
        const refNo = meta.refBase + n + 1;
        const orderNumber = `T-${refNo}-${year(created)}`;
        const txId = `${TAG}-${n}`;
        const total = picked.length * 0;
        tx.push({
          _id: txId, orderNumber, receiptNumber: orderNumber, tokenNumber: (n % 400) + 1,
          patient_id: `${TAG}-p-${pIdx}`, patient_name: p.name, patient_phone: p.phone, patient_ref: formatPatientId(meta.patientBase + pIdx + 1), patient_father: p.father,
          patient_age: p.age, patient_gender: p.gender, patient_type: p.ptype, patient_card: p.ptype === "Civil" ? "" : `SC-${p.card}`, patient_district: p.district,
          category: { id: null, name: "Laboratory", code: "laboratory", billingType: "tests" }, opd: { id: labOpd._id, name: labOpd.name }, doctor: null,
          fee: { base: 0, tests: picked.map((t) => ({ id: t.hmsTestId, name: t.name, price: t.price })), discount: 0, total }, subTotal: total, discount: 0, grandTotal: total,
          paidAmount: total, paymentMethod: "cash", paymentStatus: "paid", status: "paid", queueStatus: "waiting", handedOver: true, handedOverAt: iso(created), handedOverBy: { id: rec._id, name: rec.name },
          adminId: hospitalId, createdBy: rec._id, createdByUser: slim(rec), createdAt: iso(created), updatedAt: iso(created),
        });
        const t = tx[tx.length - 1];
        const order = buildOrder(t, iso(created));
        order.lmsCreatedAt = order.lmsUpdatedAt = iso(created);
        const sampled = stage !== "ordered";
        const sampleId = `L${sampleBase + n + 1}`;
        const collectedAt = new Date(created.getTime() + int(r, 5, 40) * 60000);
        const receivedAt = new Date(collectedAt.getTime() + int(r, 2, 20) * 60000);
        const startedAt = new Date(receivedAt.getTime() + int(r, 2, 30) * 60000);
        const finishedAt = new Date(startedAt.getTime() + int(r, 20, 240) * 60000);
        const hasResult = !["ordered", "sampled"].includes(stage);
        const sampleDocs = [];
        // One sample per distinct sample type of the order; a sample covers every line that uses that type.
        const types = [...new Set(picked.map((x) => x.sampleTypeCode))];
        const idOfType = {}; types.forEach((tc, k) => { idOfType[tc] = k === 0 ? sampleId : `L${sampleBase + ORDERS * 2 + n * 2 + k}`; });
        if (sampled) {
          for (const tc of types) {
            const covered = picked.map((x, i) => ({ x, lineNo: i + 1 })).filter((o) => o.x.sampleTypeCode === tc);
            const sid = idOfType[tc]; const status = hasResult ? "completed" : "processing";
            const hist = [{ at: iso(collectedAt), by: tech, from: null, to: "collected", note: null }, { at: iso(receivedAt), by: tech, from: "collected", to: "received", note: null }, { at: iso(startedAt), by: tech, from: "received", to: "processing", note: null }];
            if (hasResult) hist.push({ at: iso(finishedAt), by: tech, from: "processing", to: "completed", note: null });
            sampleDocs.push({
              _id: `lms:sample:${sid}`, type: "lms_sample", schemaVersion: 1, hospitalId, lmsCreatedAt: iso(collectedAt), lmsUpdatedAt: iso(hasResult ? finishedAt : startedAt), lmsCreatedBy: tech,
              sampleId: sid, barcode: sid, orderId: order._id, hmsTransactionId: txId, hmsOrderNumber: orderNumber,
              patient: { patientRef: order.patient.patientRef, name: order.patient.name, age: order.patient.age, gender: order.patient.gender },
              sampleTypeCode: tc, sampleTypeName: covered[0].x.sampleTypeName, lineNos: covered.map((o) => o.lineNo), lines: covered.map((o) => ({ lineNo: o.lineNo, name: o.x.name, testCode: o.x.code })),
              status, collectedAt: iso(collectedAt), collectedBy: tech, receivedAt: iso(receivedAt), receivedBy: tech, startedAt: iso(startedAt), startedBy: tech,
              ...(hasResult ? { completedAt: iso(finishedAt), completedBy: tech } : {}), replacesSampleId: null, replacedBySampleIds: [], note: null, history: hist,
            });
          }
        }
        order.tests.forEach((l, i) => { const x = picked[i]; l.lineStatus = sampled ? (hasResult ? "completed" : "processing") : "awaiting_sample"; l.sampleIds = sampled ? [idOfType[x.sampleTypeCode]] : []; l.needsRecollection = false; });
        order.status = sampled ? "in_progress" : "received";
        order.lmsUpdatedAt = iso(sampled ? (hasResult ? finishedAt : startedAt) : created);
        lab.push(order, ...sampleDocs);
        if (!hasResult) continue;

        picked.forEach((x, i) => {
          const lineNo = i + 1; const rr = rng(n * 31 + lineNo);
          const values = {}; for (const f of x.fields) values[f.code] = valueFor(rr, f, x.fieldConfig[f.code]);
          const submittedAt = new Date(finishedAt.getTime() + int(rr, 1, 20) * 60000);
          const common = { orderId: order._id, hmsTransactionId: txId, hmsOrderNumber: orderNumber, lineNo, lineName: x.name, testCode: x.code, testVersion: x.version, templateCode: x.tplCode, templateVersion: x.tplVersion };
          lab.push({ _id: `lms:result:${txId}:${lineNo}`, type: "lms_result", schemaVersion: 1, hospitalId, lmsCreatedAt: iso(submittedAt), lmsUpdatedAt: iso(submittedAt), lmsCreatedBy: tech, ...common,
            status: "submitted", currentVersion: 1, draft: null, correction: null, submittedAt: iso(submittedAt), submittedBy: tech });
          lab.push({ _id: `lms:resultver:${txId}:${lineNo}:1`, type: "lms_result_version", schemaVersion: 1, hospitalId, lmsCreatedAt: iso(submittedAt), lmsUpdatedAt: iso(submittedAt), lmsCreatedBy: tech, ...common,
            version: 1, values, warnings: [], notices: [], evaluations: [], patientBasis: { age: p.age, gender: p.gender }, sampleIds: [idOfType[x.sampleTypeCode]], submittedAt: iso(submittedAt), submittedBy: tech, reason: null, previousVersion: null, changes: null });
          if (stage === "submitted") return;
          const approvedAt = new Date(submittedAt.getTime() + int(rr, 5, 60) * 60000);
          const approval = { resultVersion: 1, at: iso(approvedAt), by: tech, note: "" };
          const head = { _id: `lms:report:${txId}:${lineNo}`, type: "lms_report", schemaVersion: 1, hospitalId, lmsCreatedAt: iso(approvedAt), lmsUpdatedAt: iso(approvedAt), lmsCreatedBy: tech, ...{ orderId: order._id, hmsTransactionId: txId, hmsOrderNumber: orderNumber, lineNo, lineName: x.name },
            status: "approved", resultVersion: 1, approval, currentReport: 0, reportCount: 0, history: [], revocations: [] };
          if (stage !== "approved") {
            const genAt = new Date(approvedAt.getTime() + int(rr, 1, 30) * 60000);
            const reportRef = `RPT-${orderNumber.replace(/[^A-Za-z0-9-]/g, "")}-${lineNo}-1`;
            lab.push({ _id: `lms:reportver:${txId}:${lineNo}:1`, type: "lms_report_version", schemaVersion: 1, hospitalId, lmsCreatedAt: iso(genAt), lmsUpdatedAt: iso(genAt), lmsCreatedBy: tech,
              orderId: order._id, hmsTransactionId: txId, hmsOrderNumber: orderNumber, lineNo, lineName: x.name, reportNo: 1, reportRef, resultVersion: 1, testCode: x.code, testVersion: x.version, templateVersion: x.tplVersion,
              file: x.file, pages: x.pages, unsupportedChars: 0, design: x.design, generatedAt: iso(genAt), generatedBy: tech, approval, header: { hospitalName: reportSettings.hospitalName, labName: reportSettings.labName } });
            Object.assign(head, { status: "generated", currentReport: 1, reportCount: 1, generatedAt: iso(genAt), generatedBy: tech, lmsUpdatedAt: iso(genAt) });
            if (stage !== "generated") {
              const pubAt = new Date(genAt.getTime() + int(rr, 1, 30) * 60000);
              Object.assign(head, { status: "published", publishedAt: iso(pubAt), publishedBy: tech, lmsUpdatedAt: iso(pubAt) });
              if (stage === "viewed" || stage === "confirmed") { const vAt = new Date(pubAt.getTime() + int(rr, 5, 600) * 60000); Object.assign(head, { status: "viewed", viewedAt: iso(vAt), viewedBy: { id: rec._id, name: rec.name }, lmsUpdatedAt: iso(vAt) }); }
              if (stage === "confirmed") { const cAt = new Date(Date.parse(head.viewedAt) + int(rr, 1, 120) * 60000); Object.assign(head, { status: "confirmed", confirmedAt: iso(cAt), confirmedBy: { id: rec._id, name: rec.name }, lmsUpdatedAt: iso(cAt) }); }
            }
          }
          lab.push(head);
        });
      }
      const rt = await db.dbTransactions.bulkDocs(tx);
      const rl = await db.dbLabTests.bulkDocs(lab);
      const bad = [...rt, ...rl].filter((x) => x.error && x.status !== 409);
      if (bad.length) throw new Error(`bulkDocs rejected ${bad.length} docs, e.g. ${JSON.stringify(bad[0])}`);
      done = end; lastSample = sampleBase + end * 2;
      if ((start / BATCH) % 10 === 0 || end === ORDERS) {
        const secs = (Date.now() - t0) / 1000;
        console.log(`  visits: ${end.toLocaleString()}/${ORDERS.toLocaleString()}  (${Math.round(end / secs)}/s, ${(secs / 60).toFixed(1)} min${skipped ? `, ${skipped} skipped` : ""})`);
      }
    }

    // ---- counters so the live app continues after the seeded numbers ----
    refCounter.last_transaction_ref = Math.max(refCounter.last_transaction_ref || 0, meta.refBase + ORDERS);
    await db.dbTransactionsRef.put(refCounter).catch(async () => { const c = await db.dbTransactionsRef.get("id_counter"); c.last_transaction_ref = refCounter.last_transaction_ref; await db.dbTransactionsRef.put(c); });
    const maxSample = sampleBase + ORDERS * 2 + ORDERS * 2;
    const sd = await db.dbLabTests.get("lms:seq:sample:all").catch(() => null);
    const now = iso(new Date());
    if (sd) { sd.n = Math.max(sd.n, maxSample); sd.lmsUpdatedAt = now; await db.dbLabTests.put(sd); }
    else await db.dbLabTests.put({ _id: "lms:seq:sample:all", type: "lms_seq", schemaVersion: 1, hospitalId, lmsCreatedAt: now, lmsUpdatedAt: now, n: maxSample });

    console.log(`\n=== LAB LOAD SEED OK in ${((Date.now() - t0) / 60000).toFixed(1)} min — ${ORDERS.toLocaleString()} lab visits (LOCAL env). Start the apps now. ===\n`);
    process.exit(0);
  } catch (e) {
    console.error("LAB LOAD SEED FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
