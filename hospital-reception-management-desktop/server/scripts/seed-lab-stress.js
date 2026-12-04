/**
 * LABORATORY STRESS seed → ISOLATED LOCAL PouchDB env. Generates a heavy laboratory dataset to test the
 * LM module at scale:
 *   - the starter laboratory catalogue (categories, sample types, result templates, DEMO-priced tests) if
 *     Hospital Setup doesn't already have one (idempotent, additive — see scripts/seed-lm-starter.js).
 *   - ~N patients (THQ-KH-AAA-#### IDs, AJK locations).
 *   - ~M "Laboratory" HMS fee transactions (1-4 billed tests each, picked from the real catalogue),
 *     spread over the last DAYS days, assigned to a laboratory-desk receptionist.
 *   - each transaction is pushed through the SAME hook billing uses (`lm.syncOrderSafe`), so it
 *     materializes a real `lms:order:*` document exactly as production would.
 *
 * It FORCES the "local" environment (a separate data folder, NO CouchDB sync), so it never touches the
 * shared VPS. Existing Production data is untouched — switch back via System → Environment → Production.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):
 *     node scripts/seed-lab-stress.js                       (defaults: 20000 orders / 10000 patients / 365 days)
 *     ORDERS=5000 PATIENTS=3000 DAYS=180 node scripts/seed-lab-stress.js
 */
require("dotenv").config();

const envConfig = require("../utils/envConfig");
try { envConfig.setOverride("local"); } catch (e) { /* ignore */ }
process.env.HMS_ENV = "local";
process.env.COUCH_DB_URI = "";
process.env.COUCH_DB_URI_PROD = "";

const { v4: uuid } = require("uuid");
const db = require("../db/config");
const { PATIENT_ID_PREFIX, formatPatientId } = require("../utils/patientId");
const bootstrap = require("../utils/bootstrap");
const { setupDesignDocs } = require("../utils/setupDesignDocs");

const ORDERS_TARGET = parseInt(process.env.ORDERS || "20000", 10);
const PATIENTS = parseInt(process.env.PATIENTS || "10000", 10);
const DAYS_BACK = parseInt(process.env.DAYS || "365", 10);
const BATCH = 1000; // docs per bulkDocs flush

const rand = (a) => a[Math.floor(Math.random() * a.length)];
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const chance = (p) => Math.random() < p;
const nowIso = new Date().toISOString();

const FIRST_M = ["Muhammad", "Ahmed", "Ali", "Hassan", "Hussain", "Bilal", "Usman", "Imran", "Kashif", "Fahad", "Zohaib", "Waqas", "Adnan", "Saad", "Umar", "Danish"];
const FIRST_F = ["Ayesha", "Fatima", "Zainab", "Maryam", "Hina", "Sadia", "Nadia", "Rabia", "Amna", "Sana", "Iqra", "Noor", "Aliya", "Saba", "Bushra", "Mahnoor"];
const LAST = ["Khan", "Malik", "Chaudhry", "Shah", "Butt", "Awan", "Qureshi", "Sheikh", "Bhatti", "Raja", "Abbasi", "Mughal", "Satti", "Kayani", "Gilani", "Dar"];
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Kotli", "Mirpur", "Bhimber", "Neelum", "Hattian Bala"];
const PTYPES = ["Civil", "Civil", "Civil", "Government Employee", "Health Card"];

const fullName = (g) => `${g === "female" ? rand(FIRST_F) : rand(FIRST_M)} ${rand(LAST)}`;
const phone = () => `03${randInt(0, 4)}${randInt(0, 9)}-${randInt(1000000, 9999999)}`;
const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);

(async () => {
  const t0 = Date.now();
  try {
    console.log(`\n=== LAB STRESS SEED (LOCAL env) — target: ${ORDERS_TARGET.toLocaleString()} lab orders, ${PATIENTS.toLocaleString()} patients, ${DAYS_BACK} days ===`);

    await setupDesignDocs();
    const r = await bootstrap.seedBaseAccountsIfEmpty();
    console.log(r.seeded ? "  base accounts seeded (fresh local env)" : "  base accounts already present");
    await bootstrap.ensureOpdDesks();

    const admins = await allDocs(db.dbAdmin);
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    if (!superAdmin) throw new Error("No admin found after bootstrap.");
    const adminId = superAdmin._id;

    const opds = (await allDocs(db.dbOpds)).filter((o) => o.status !== "inactive");
    const labOpd = opds.find((o) => o.kind === "laboratory") || opds[0];
    const owned = { createdBy: adminId, createdAt: nowIso };

    const staff = await allDocs(db.dbStaff);
    let receptionists = staff.filter((s) => s.staffRole === "receptionist");
    if (!receptionists.length) receptionists = [{ _id: adminId, name: superAdmin.name || "Super Admin" }];
    const recSlim = (u) => ({ _id: u._id, name: u.name, username: u.username || "", staffRole: u._id === adminId ? "admin" : "receptionist" });

    // ---- laboratory catalogue: load the starter/demo catalogue if Hospital Setup has none yet (idempotent) ----
    const lm = require("../lm").getServices();
    if (!lm) throw new Error("The LM database is not available — is HMS_ENV=local wired up?");
    const settingsOf = async () => {
      const res = await db.dbSettings.query("settings/byUserId", { key: adminId, include_docs: true });
      return res.rows.length ? res.rows[0].doc : null;
    };
    let settingsDoc = await settingsOf();
    if (!settingsDoc || !Array.isArray(settingsDoc.labTests) || settingsDoc.labTests.length < 5) {
      const { seedStarterCatalogue } = require("../lm/seed/seedService");
      const settingsIo = { read: async (h) => settingsOf(h), save: async (doc) => { await db.dbSettings.put(doc); } };
      const report = await seedStarterCatalogue({ hospitalId: adminId, config: lm.config, settings: settingsIo, dryRun: false });
      console.log(`  starter laboratory catalogue seeded: ${JSON.stringify(report)}`);
      settingsDoc = await settingsOf();
    } else {
      console.log(`  laboratory catalogue already present (${settingsDoc.labTests.length} priced tests)`);
    }
    const catalogue = (settingsDoc.labTests || []).filter((t) => t && t.id && t.name);
    if (!catalogue.length) throw new Error("No priced laboratory tests on Hospital Setup after seeding the starter catalogue.");
    console.log(`  catalogue tests available for billing: ${catalogue.length}`);

    // 1) PATIENTS (streamed).
    const patientCounter = await db.dbPatientsId.get(`series_counter:${PATIENT_ID_PREFIX}`).catch(() => ({ _id: `series_counter:${PATIENT_ID_PREFIX}`, last_seq: 0 }));
    let pid = patientCounter.last_seq || 0;
    const patientPool = [];
    let pbuf = [];
    for (let i = 0; i < PATIENTS; i++) {
      pid += 1;
      const gender = chance(0.5) ? "male" : "female";
      const name = fullName(gender);
      const ptype = rand(PTYPES);
      const needsCard = ptype === "Health Card" || ptype === "Government Employee";
      const ref = formatPatientId(pid);
      const doc = {
        _id: uuid(), patient_id: ref, name, fatherHusbandName: `${rand(FIRST_M)} ${rand(LAST)}`,
        gender, age: randInt(1, 85), phone: phone(),
        location: { district: rand(DISTRICTS), tehsil: "", unionCouncil: "", village: "" },
        patientType: ptype, cardNumber: needsCard ? `${ptype === "Health Card" ? "HC" : "SC"}-${randInt(1000000, 9999999)}` : "", ...owned,
      };
      pbuf.push(doc);
      patientPool.push({ _id: doc._id, name, phone: doc.phone, patient_id: ref, fatherHusbandName: doc.fatherHusbandName, age: doc.age, gender, patientType: ptype, cardNumber: doc.cardNumber, district: doc.location.district });
      if (pbuf.length >= BATCH) { await db.dbPatients.bulkDocs(pbuf); pbuf = []; if (i % 5000 < BATCH) console.log(`  patients: ${i + 1}/${PATIENTS}`); }
    }
    if (pbuf.length) await db.dbPatients.bulkDocs(pbuf);
    await db.dbPatientsId.put({ ...patientCounter, last_seq: pid });
    console.log(`  patients done: ${PATIENTS.toLocaleString()}`);

    // 2) LAB TRANSACTIONS + LM ORDERS (one at a time: each tx is synced through the real LM hook right after creation).
    const refCounter = await db.dbTransactionsRef.get("id_counter").catch(() => ({ _id: "id_counter", last_transaction_ref: 0 }));
    let ref = refCounter.last_transaction_ref || 0;
    const dayTokens = {};
    const perDayAvg = Math.max(1, Math.round(ORDERS_TARGET / (DAYS_BACK + 1)));
    let made = 0;
    const syncSummary = { created: 0, duplicate: 0, updated: 0, skipped: 0, error: 0 };

    for (let dback = DAYS_BACK; dback >= 0 && made < ORDERS_TARGET; dback--) {
      const dayCount = Math.min(ORDERS_TARGET - made, randInt(Math.round(perDayAvg * 0.8), Math.round(perDayAvg * 1.2)));
      for (let k = 0; k < dayCount; k++) {
        ref += 1; made += 1;
        const created = new Date();
        created.setDate(created.getDate() - dback);
        created.setHours(randInt(9, 16), randInt(0, 59), randInt(0, 59), 0);
        const year = created.getFullYear();
        const patient = rand(patientPool);
        const rec = rand(receptionists);
        const nTests = randInt(1, 4);
        const picked = new Set();
        while (picked.size < nTests) picked.add(rand(catalogue));
        const tests = [...picked].map((c) => ({ id: c.id, name: c.name, price: c.price }));
        const fee = tests.reduce((s, t) => s + (Number(t.price) || 0), 0);
        const dayKey = `${created.getFullYear()}-${created.getMonth()}-${created.getDate()}:${labOpd._id}`;
        dayTokens[dayKey] = (dayTokens[dayKey] || 0) + 1;
        const isPast = dback > 0;
        const tx = {
          _id: uuid(), orderNumber: `T-${ref}-${year}`, receiptNumber: `T-${ref}-${year}`, tokenNumber: dayTokens[dayKey],
          patient_id: patient._id, patient_name: patient.name,
          patient_phone: patient.phone, patient_ref: patient.patient_id,
          patient_father: patient.fatherHusbandName, patient_age: patient.age, patient_gender: patient.gender,
          patient_type: patient.patientType, patient_card: patient.cardNumber, patient_district: patient.district,
          category: { id: null, name: "Laboratory", code: "laboratory", billingType: "lab" },
          opd: { id: labOpd._id, name: labOpd.name }, doctor: null,
          fee: { base: 0, tests, discount: 0, total: fee }, subTotal: fee, discount: 0, grandTotal: fee,
          paidAmount: fee, paymentMethod: "cash", paymentStatus: "paid", status: "paid", queueStatus: "waiting",
          handedOver: isPast ? true : chance(0.6),
          handedOverAt: isPast ? created.toISOString() : undefined,
          handedOverBy: isPast ? { id: rec._id, name: rec.name } : undefined,
          adminId, createdBy: rec._id, createdByUser: recSlim(rec), createdAt: created.toISOString(), updatedAt: created.toISOString(),
        };
        await db.dbTransactions.put(tx);
        const sync = await lm.orders.syncSafe(tx);
        syncSummary[sync.result] = (syncSummary[sync.result] || 0) + 1;
        if (made % 2000 === 0) console.log(`  lab orders: ${made.toLocaleString()}/${ORDERS_TARGET.toLocaleString()} (sync: ${JSON.stringify(syncSummary)})`);
      }
    }
    await db.dbTransactionsRef.put({ ...refCounter, last_transaction_ref: ref });
    console.log(`  lab transactions + orders done: ${made.toLocaleString()} — sync summary: ${JSON.stringify(syncSummary)}`);

    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n=== LAB STRESS SEED OK in ${secs}s — ${made.toLocaleString()} lab orders, ${PATIENTS.toLocaleString()} patients (LOCAL env). ===`);
    console.log("Start the app (it now boots in LOCAL). Switch back to Production via System → Environment.\n");
    process.exit(0);
  } catch (e) {
    console.error("LAB STRESS SEED FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
