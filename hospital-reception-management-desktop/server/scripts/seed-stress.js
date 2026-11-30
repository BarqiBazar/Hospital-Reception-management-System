/**
 * STRESS seed → ISOLATED LOCAL PouchDB env. Generates a heavy dataset to test the system at scale:
 *   - ~30,000 patients (THQ-KH-AAA-#### IDs, patient types, AJK locations)
 *   - a handful of extra receptionists (desk types)
 *   - ~250,000 fee transactions spread over ~18 months: General OPD (fixed fee) + Emergency (free),
 *     assigned to receptionists, most handed-over. Streamed to disk in batches (low memory).
 *   - daily expenses.
 *
 * It FORCES the "local" environment (a separate data folder, NO CouchDB sync), so it never touches the
 * shared VPS. Your existing Production data is untouched — switch back via System → Environment → Production.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):
 *     node scripts/seed-stress.js            (defaults: 250000 txns / 30000 patients / 540 days)
 *     TX=100000 PATIENTS=15000 DAYS=400 node scripts/seed-stress.js
 */
require("dotenv").config();

// Force the isolated LOCAL environment BEFORE db/config loads (no sync, separate folder).
const envConfig = require("../utils/envConfig");
try { envConfig.setOverride("local"); } catch (e) { /* ignore */ }
process.env.HMS_ENV = "local";
process.env.COUCH_DB_URI = "";
process.env.COUCH_DB_URI_PROD = "";

const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const db = require("../db/config");
const { PATIENT_ID_PREFIX, formatPatientId } = require("../utils/patientId");
const bootstrap = require("../utils/bootstrap");

// ---- knobs (override via env) ----
const TX_TARGET = parseInt(process.env.TX || "250000", 10);
const PATIENTS = parseInt(process.env.PATIENTS || "30000", 10);
const DAYS_BACK = parseInt(process.env.DAYS || "540", 10);
const BATCH = 2000; // docs per bulkDocs flush

const rand = (a) => a[Math.floor(Math.random() * a.length)];
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const chance = (p) => Math.random() < p;
const nowIso = new Date().toISOString();

const FIRST_M = ["Muhammad", "Ahmed", "Ali", "Hassan", "Hussain", "Bilal", "Usman", "Imran", "Kashif", "Fahad", "Zohaib", "Waqas", "Adnan", "Saad", "Umar", "Danish", "Tariq", "Naveed", "Shahid", "Asif"];
const FIRST_F = ["Ayesha", "Fatima", "Zainab", "Maryam", "Hina", "Sadia", "Nadia", "Rabia", "Amna", "Sana", "Iqra", "Noor", "Aliya", "Saba", "Bushra", "Mahnoor", "Kiran", "Sidra", "Faiza", "Nimra"];
const LAST = ["Khan", "Malik", "Chaudhry", "Shah", "Butt", "Awan", "Qureshi", "Sheikh", "Bhatti", "Raja", "Abbasi", "Mughal", "Satti", "Kayani", "Gilani", "Dar", "Mir", "Lone", "Bhat"];
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Kotli", "Mirpur", "Bhimber", "Neelum", "Hattian Bala"];
// Government Employee carries the service card; Health Card is the other card programme.
const PTYPES = ["Civil", "Civil", "Civil", "Government Employee", "Government Employee", "Health Card"];
const EXP_DESCS = ["Electricity bill", "Sui gas bill", "Water tanker supply", "Surgical supplies restock", "Gloves & syringes", "Sanitation & cleaning supplies", "Generator servicing", "Equipment repair", "Receipt & OPD slip printing", "Office stationery", "Ambulance fuel (diesel)", "Vehicle maintenance", "Staff refreshments", "Ward consumables", "Miscellaneous expense"];

const fullName = (g) => `${g === "female" ? rand(FIRST_F) : rand(FIRST_M)} ${rand(LAST)}`;
const phone = () => `03${randInt(0, 4)}${randInt(0, 9)}-${randInt(1000000, 9999999)}`;
const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);

(async () => {
  const t0 = Date.now();
  try {
    console.log(`\n=== STRESS SEED (LOCAL env) — target: ${TX_TARGET.toLocaleString()} txns, ${PATIENTS.toLocaleString()} patients, ${DAYS_BACK} days ===`);

    // 1) Ensure base data (accounts + OPD desks + settings + expense categories) exist in the local env.
    const r = await bootstrap.seedBaseAccountsIfEmpty();
    console.log(r.seeded ? "  base accounts seeded (fresh local env)" : "  base accounts already present");
    await bootstrap.ensureOpdDesks();

    const admins = await allDocs(db.dbAdmin);
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    if (!superAdmin) throw new Error("No admin found after bootstrap.");
    const adminId = superAdmin._id;

    const opds = (await allDocs(db.dbOpds)).filter((o) => o.status !== "inactive");
    const settings = (await allDocs(db.dbSettings))[0] || {};
    const opdFee = Number(settings.opdFee ?? 20);
    const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
    const emergencyOpd = opds.find((o) => o.kind === "emergency") || opds[0];
    const expenseCats = await allDocs(db.dbExpenseCategories);
    const owned = { createdBy: adminId, createdAt: nowIso };

    // 2) Extra receptionists (variety), plus the base reception accounts.
    const extra = [];
    for (let i = 1; i <= 8; i++) {
      const g = chance(0.5) ? "male" : "female";
      extra.push({
        _id: uuid(), adminId, name: fullName(g), cnic: `9${i}00${i}-${randInt(1000000, 9999999)}-${randInt(1, 9)}`,
        contactNumber: phone(), username: `stress_rec${i}`, password: await bcrypt.hash("Reception@123", 10),
        staffRole: "receptionist", opdType: chance(0.25) ? "emergency" : "general", ...owned,
      });
    }
    await db.dbStaff.bulkDocs(extra);
    const staff = await allDocs(db.dbStaff);
    const receptionists = staff.filter((s) => s.staffRole === "receptionist");
    const recSlim = (u) => ({ _id: u._id, name: u.name, username: u.username, staffRole: "receptionist" });
    console.log(`  receptionists: ${receptionists.length}`);

    // 3) PATIENTS (streamed).
    const patientCounter = await db.dbPatientsId.get(`series_counter:${PATIENT_ID_PREFIX}`).catch(() => ({ _id: `series_counter:${PATIENT_ID_PREFIX}`, last_seq: 0 }));
    let pid = patientCounter.last_seq || 0;
    const patientPool = []; // keep a light pool for txn assignment (id + snapshot fields only)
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
      // Sample ~1 in 3 into the assignment pool to cap memory (~10k snapshots).
      if (i % 3 === 0) patientPool.push({ _id: doc._id, name, phone: doc.phone, patient_id: ref, fatherHusbandName: doc.fatherHusbandName, age: doc.age, gender, patientType: ptype, cardNumber: doc.cardNumber, district: doc.location.district });
      if (pbuf.length >= BATCH) { await db.dbPatients.bulkDocs(pbuf); pbuf = []; if (i % 10000 < BATCH) console.log(`  patients: ${i + 1}/${PATIENTS}`); }
    }
    if (pbuf.length) await db.dbPatients.bulkDocs(pbuf);
    await db.dbPatientsId.put({ ...patientCounter, last_seq: pid });
    console.log(`  patients done: ${PATIENTS.toLocaleString()}`);

    // 4) TRANSACTIONS (streamed in batches).
    const refCounter = await db.dbTransactionsRef.get("id_counter").catch(() => ({ _id: "id_counter", last_transaction_ref: 0 }));
    let ref = refCounter.last_transaction_ref || 0;
    const dayTokens = {};
    const perDayAvg = Math.max(1, Math.round(TX_TARGET / (DAYS_BACK + 1)));
    let made = 0;
    let tbuf = [];
    const flush = async () => { if (tbuf.length) { await db.dbTransactions.bulkDocs(tbuf); tbuf = []; } };

    for (let dback = DAYS_BACK; dback >= 0 && made < TX_TARGET; dback--) {
      const dayCount = Math.min(TX_TARGET - made, randInt(Math.round(perDayAvg * 0.8), Math.round(perDayAvg * 1.2)));
      for (let k = 0; k < dayCount; k++) {
        ref += 1; made += 1;
        const created = new Date();
        created.setDate(created.getDate() - dback);
        created.setHours(randInt(9, 16), randInt(0, 59), randInt(0, 59), 0);
        const year = created.getFullYear();
        const patient = chance(0.9) ? rand(patientPool) : null;
        const rec = rand(receptionists);
        const isEmergency = Math.random() < 0.25;
        const opd = isEmergency ? emergencyOpd : generalOpd;
        const fee = isEmergency ? 0 : opdFee;
        const dayKey = `${created.getFullYear()}-${created.getMonth()}-${created.getDate()}:${opd._id}`;
        dayTokens[dayKey] = (dayTokens[dayKey] || 0) + 1;
        const isPast = dback > 0;
        tbuf.push({
          _id: uuid(), orderNumber: `T-${ref}-${year}`, receiptNumber: `T-${ref}-${year}`, tokenNumber: dayTokens[dayKey],
          patient_id: patient?._id || "walk-in", patient_name: patient?.name || "Walk-in",
          patient_phone: patient?.phone || "", patient_ref: patient?.patient_id || "",
          patient_father: patient?.fatherHusbandName || "", patient_age: patient?.age ?? null, patient_gender: patient?.gender || "",
          patient_type: patient?.patientType || "", patient_card: patient?.cardNumber || "", patient_district: patient?.district || "",
          category: { id: null, name: isEmergency ? "Emergency OPD" : "General OPD", code: isEmergency ? "emergency" : "general", billingType: "flat" },
          opd: { id: opd._id, name: opd.name }, doctor: null,
          fee: { base: fee, tests: [], discount: 0, total: fee }, subTotal: fee, discount: 0, grandTotal: fee,
          paidAmount: fee, paymentMethod: "cash", paymentStatus: "paid", status: "paid", queueStatus: "waiting",
          emergencyLevel: isEmergency ? `P${randInt(1, 5)}` : null,
          outcome: isEmergency && isPast ? rand(["sent_home", "sent_home", "admitted", "referred", "expired", null]) : null,
          handedOver: isPast ? true : chance(0.6),
          handedOverAt: isPast ? created.toISOString() : undefined,
          handedOverBy: isPast ? { id: rec._id, name: rec.name } : undefined,
          adminId, createdBy: rec._id, createdByUser: recSlim(rec), createdAt: created.toISOString(), updatedAt: created.toISOString(),
        });
        if (tbuf.length >= BATCH) { await flush(); if (made % 20000 < BATCH) console.log(`  transactions: ${made.toLocaleString()}/${TX_TARGET.toLocaleString()}`); }
      }
    }
    await flush();
    await db.dbTransactionsRef.put({ ...refCounter, last_transaction_ref: ref });
    console.log(`  transactions done: ${made.toLocaleString()}`);

    // 5) EXPENSES.
    if (expenseCats.length) {
      let ebuf = [];
      for (let dback = DAYS_BACK; dback >= 0; dback--) {
        for (let k = 0, n = randInt(0, 3); k < n; k++) {
          const created = new Date(); created.setDate(created.getDate() - dback); created.setHours(randInt(9, 17), randInt(0, 59), 0, 0);
          ebuf.push({ _id: uuid(), description: rand(EXP_DESCS), amount: randInt(2, 90) * 1000, selectedCategory: rand(expenseCats).name, createdBy: adminId, createdAt: created.toISOString() });
          if (ebuf.length >= BATCH) { await db.dbExpenses.bulkDocs(ebuf); ebuf = []; }
        }
      }
      if (ebuf.length) await db.dbExpenses.bulkDocs(ebuf);
    }

    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n=== STRESS SEED OK in ${secs}s — ${made.toLocaleString()} transactions, ${PATIENTS.toLocaleString()} patients, ${receptionists.length} receptionists (LOCAL env). ===`);
    console.log("Start the app (it now boots in LOCAL). Switch back to Production via System → Environment.\n");
    process.exit(0);
  } catch (e) {
    console.error("STRESS SEED FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
