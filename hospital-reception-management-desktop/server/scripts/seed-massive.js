/**
 * Massive demo seed → LOCAL PouchDB. Adds a large, realistic dataset for testing every screen:
 *   - ~28 doctors with specialisations + weekly schedules + fees
 *   - ~350 patients (AJK locations)
 *   - a handful of extra receptionists
 *   - ~2800 fee transactions spread over the last 45 days (OPD / Emergency / Lab / Health Card),
 *     assigned to doctors + receptionists, varied payment methods, some handed-over/received.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):  node scripts/seed-massive.js
 * It ADDS to existing data (idempotency is not guaranteed — run once for a clean demo).
 */
require("dotenv").config();
process.env.COUCH_DB_URI = ""; // force local-only (no sync side effects during a big write)
const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const db = require("../db/config");

const rand = (a) => a[Math.floor(Math.random() * a.length)];
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const chance = (p) => Math.random() < p;
const nowIso = new Date().toISOString();

const FIRST_M = ["Muhammad", "Ahmed", "Ali", "Hassan", "Hussain", "Bilal", "Usman", "Imran", "Kashif", "Fahad", "Zohaib", "Waqas", "Adnan", "Saad", "Umar", "Danish", "Tariq", "Naveed", "Shahid", "Asif"];
const FIRST_F = ["Ayesha", "Fatima", "Zainab", "Maryam", "Hina", "Sadia", "Nadia", "Rabia", "Amna", "Sana", "Iqra", "Noor", "Aliya", "Saba", "Bushra", "Mahnoor", "Kiran", "Sidra", "Faiza", "Nimra"];
const LAST = ["Khan", "Malik", "Chaudhry", "Shah", "Butt", "Awan", "Qureshi", "Sheikh", "Bhatti", "Raja", "Abbasi", "Mughal", "Satti", "Kayani", "Gilani", "Dar", "Mir", "Lone", "Bhat"];
const SPECIALIZATIONS = ["General Physician", "Medicine", "Surgery", "Gynaecology", "Paediatrics", "Cardiology", "Orthopaedics", "Dermatology", "ENT", "Ophthalmology", "Neurology", "Psychiatry", "Urology", "Dentistry", "Gastroenterology"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Kotli", "Mirpur", "Bhimber", "Neelum", "Hattian Bala"];

const fullName = (gender) => `${gender === "female" ? rand(FIRST_F) : rand(FIRST_M)} ${rand(LAST)}`;
const phone = () => `03${randInt(0, 4)}${randInt(0, 9)}-${randInt(1000000, 9999999)}`;

const makeSchedule = () => {
  const days = DAYS.filter(() => chance(0.7)); // ~70% of weekdays worked
  if (!days.length) days.push("Monday", "Wednesday");
  const start = rand(["08:00", "09:00", "10:00"]);
  const end = rand(["13:00", "14:00", "16:00", "17:00"]);
  return days.map((day) => ({ day, startTime: start, endTime: end, slotLength: rand([10, 15, 20]) }));
};

const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);

(async () => {
  try {
    // ---- reference existing base data
    const admins = await allDocs(db.dbAdmin);
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    if (!superAdmin) throw new Error("No admin found — run scripts/seed-local.js first.");
    const adminId = superAdmin._id;

    const opds = (await allDocs(db.dbOpds)).filter((o) => o.status !== "inactive");
    const cats = await allDocs(db.dbVisitCategories);
    const labTests = (await allDocs(db.dbLabTests)).filter((t) => t.status !== "inactive");
    const generalCat = cats.find((c) => c.code === "general") || cats[0];
    const emergencyCat = cats.find((c) => c.code === "emergency");
    const labCat = cats.find((c) => c.code === "laboratory");
    const hcCat = cats.find((c) => c.code === "health_card");
    const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
    const owned = { createdBy: adminId, createdAt: nowIso };

    // ---- DOCTORS (with schedules)
    const doctors = [];
    for (let i = 0; i < 28; i++) {
      const gender = chance(0.5) ? "male" : "female";
      doctors.push({
        _id: uuid(), name: `Dr. ${fullName(gender)}`, specialization: rand(SPECIALIZATIONS),
        doctorFee: rand([0, 0, 100, 200, 300, 500]), status: "active",
        schedule: makeSchedule(), opd: { id: rand(opds)._id, name: null }, role: "Doctor", ...owned,
      });
    }
    // fill opd names
    doctors.forEach((d) => { const o = opds.find((x) => x._id === d.opd.id); d.opd.name = o ? o.name : "General OPD"; });
    await db.dbDoctors.bulkDocs(doctors);

    // ---- extra RECEPTIONISTS (so reports have variety) + collect all reception users
    const newReceptionists = [];
    for (let i = 1; i <= 4; i++) {
      const gender = chance(0.5) ? "male" : "female";
      newReceptionists.push({
        _id: uuid(), adminId, name: `${fullName(gender)}`, cnic: `1234${i}-${randInt(1000000, 9999999)}-${randInt(1, 9)}`,
        contactNumber: phone(), username: `reception${i + 1}`, password: await bcrypt.hash("Reception@123", 10),
        staffRole: "receptionist", department: { id: rand(opds)._id, name: rand(opds).name },
        salary: randInt(30000, 50000), lastLogin: nowIso, createdAt: nowIso,
        permissions: { feecollection: { create: true, view: true }, labcollection: { create: true, view: true }, healthcard: { create: true, view: true }, patients: { create: true, view: true, edit: true }, appointments: { create: true, view: true }, dashboard: { view: true }, settings: { view: true } },
      });
    }
    await db.dbStaff.bulkDocs(newReceptionists);
    const existingReception = (await allDocs(db.dbStaff)).filter((s) => s.staffRole === "receptionist");
    const receptionists = existingReception.map((s) => ({ _id: s._id, name: s.name, role: "staff", adminId }));

    // ---- PATIENTS
    const patientCounter = await db.dbPatientsId.get("id_counter").catch(() => ({ _id: "id_counter", last_patient_id: 0 }));
    let pid = patientCounter.last_patient_id || 0;
    const patients = [];
    for (let i = 0; i < 350; i++) {
      pid += 1;
      const gender = chance(0.5) ? "male" : "female";
      const name = fullName(gender);
      patients.push({
        _id: uuid(), patient_id: `P-${String(pid).padStart(3, "0")}`, name,
        fatherHusbandName: `${rand(FIRST_M)} ${rand(LAST)}`, gender, age: randInt(1, 85), phone: phone(),
        location: { district: rand(DISTRICTS), tehsil: "", unionCouncil: "", village: "" }, ...owned,
      });
    }
    await db.dbPatients.bulkDocs(patients);
    await db.dbPatientsId.put({ ...patientCounter, last_patient_id: pid });

    // ---- TRANSACTIONS across the last 45 days
    const refCounter = await db.dbTransactions && await db.dbTransactionsRef.get("id_counter").catch(() => ({ _id: "id_counter", last_transaction_ref: 0 }));
    let ref = refCounter.last_transaction_ref || 0;
    const dayTokens = {}; // `${dayKey}:${opdId}` -> running token
    const txns = [];
    const DAYS_BACK = 45;
    const PER_DAY = () => randInt(35, 75);

    for (let dback = DAYS_BACK; dback >= 0; dback--) {
      const dayCount = PER_DAY();
      for (let k = 0; k < dayCount; k++) {
        ref += 1;
        const created = new Date();
        created.setDate(created.getDate() - dback);
        created.setHours(randInt(9, 16), randInt(0, 59), randInt(0, 59), 0);
        const year = created.getFullYear();

        // choose a type
        const roll = Math.random();
        let category, opd, doctor = null, feeObj, method, paymentStatus;
        const patient = chance(0.85) ? rand(patients) : null;
        const rec = rand(receptionists);
        opd = rand(opds);

        if (roll < 0.5 && generalCat) {
          category = generalCat; feeObj = { base: generalCat.fee || 20, tests: [], discount: chance(0.1) ? 5 : 0, total: 0 };
          feeObj.total = Math.max(0, feeObj.base - feeObj.discount);
          const doc = rand(doctors); doctor = { id: doc._id, name: doc.name, specialization: doc.specialization };
          method = chance(0.8) ? "cash" : rand(["bank_transfer", "digital_wallet"]); paymentStatus = "paid";
        } else if (roll < 0.68 && emergencyCat) {
          category = emergencyCat; feeObj = { base: emergencyCat.fee || 100, tests: [], discount: 0, total: emergencyCat.fee || 100 };
          const doc = rand(doctors); doctor = { id: doc._id, name: doc.name, specialization: doc.specialization };
          method = chance(0.85) ? "cash" : rand(["bank_transfer", "digital_wallet"]); paymentStatus = "paid";
        } else if (roll < 0.9 && labCat) {
          const chosen = labTests.length ? Array.from({ length: randInt(1, 3) }, () => rand(labTests)) : [];
          const tests = chosen.map((t) => ({ name: t.name, price: Number(t.price) || 0 }));
          const sum = tests.reduce((s, t) => s + t.price, 0);
          category = labCat; feeObj = { base: 0, tests, discount: chance(0.1) ? 20 : 0, total: 0 };
          feeObj.total = Math.max(0, sum - feeObj.discount);
          method = chance(0.75) ? "cash" : rand(["bank_transfer", "digital_wallet"]); paymentStatus = "paid";
        } else if (hcCat) {
          category = hcCat; feeObj = { base: 0, tests: [], discount: 0, total: 0 };
          method = "health_card"; paymentStatus = "health_card";
        } else {
          category = generalCat; feeObj = { base: 20, tests: [], discount: 0, total: 20 }; method = "cash"; paymentStatus = "paid";
        }

        const dayKey = `${created.getFullYear()}-${created.getMonth()}-${created.getDate()}:${opd._id}`;
        dayTokens[dayKey] = (dayTokens[dayKey] || 0) + 1;
        const token = dayTokens[dayKey];
        const subTotal = feeObj.base + (feeObj.tests || []).reduce((s, t) => s + t.price, 0);
        const isPast = dback > 0;

        txns.push({
          _id: uuid(), orderNumber: `T-${ref}-${year}`, receiptNumber: `T-${ref}-${year}`, tokenNumber: token,
          patient_id: patient?._id || "walk-in", patient_name: patient?.name || "Walk-in",
          patient_phone: patient?.phone || "", patient_ref: patient?.patient_id || "",
          category: { id: category._id, name: category.name, code: category.code, billingType: category.billingType },
          opd: { id: opd._id, name: opd.name }, doctor,
          fee: feeObj, subTotal, discount: feeObj.discount || 0, grandTotal: feeObj.total,
          paidAmount: method === "health_card" ? 0 : feeObj.total,
          paymentMethod: method, paymentStatus, status: "paid",
          // most past collections were handed over; some of today's aren't yet
          handedOver: isPast ? true : chance(0.6),
          handedOverAt: isPast ? created.toISOString() : (chance(0.6) ? created.toISOString() : undefined),
          handedOverBy: isPast ? { id: rec._id, name: rec.name } : undefined,
          adminId, createdBy: rec._id, createdByUser: rec, createdAt: created.toISOString(), updatedAt: created.toISOString(),
        });
      }
    }
    // bulk insert in chunks
    for (let i = 0; i < txns.length; i += 500) await db.dbTransactions.bulkDocs(txns.slice(i, i + 500));
    await db.dbTransactionsRef.put({ ...refCounter, last_transaction_ref: ref });

    console.log(`MASSIVE SEED OK — ${doctors.length} doctors, ${newReceptionists.length} receptionists, ${patients.length} patients, ${txns.length} transactions over ${DAYS_BACK} days.`);
    process.exit(0);
  } catch (err) {
    console.error("MASSIVE SEED FAILED:", err.message);
    console.error(err);
    process.exit(1);
  }
})();
