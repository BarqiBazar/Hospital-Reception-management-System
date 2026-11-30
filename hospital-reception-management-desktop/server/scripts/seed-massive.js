/**
 * Massive demo seed → LOCAL PouchDB (paper-slip model). Adds a large, realistic dataset:
 *   - ~350 patients (THQ-KH-AAA-#### IDs, patient types, AJK locations)
 *   - a handful of extra receptionists (by desk type)
 *   - ~2500 fee transactions over the last 45 days: General OPD (fixed fee) + Emergency (free),
 *     assigned to receptionists, some handed-over/received.
 *   - daily expenses. No doctor / lab-test / procedure / visit-category catalogs.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):  node scripts/seed-massive.js
 * It ADDS to existing data (idempotency is not guaranteed — run once for a clean demo).
 */
require("dotenv").config();
process.env.COUCH_DB_URI = ""; // force local-only (no sync side effects during a big write)
const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const db = require("../db/config");
const { PATIENT_ID_PREFIX, formatPatientId } = require("../utils/patientId");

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
    const expenseCats = await allDocs(db.dbExpenseCategories);
    const settings = (await allDocs(db.dbSettings))[0] || {};
    const opdFee = Number(settings.opdFee ?? 20);
    const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
    const emergencyOpd = opds.find((o) => o.kind === "emergency") || opds[0];
    const owned = { createdBy: adminId, createdAt: nowIso };

    // Paper-slip model: no doctor / lab-test / procedure / visit-category catalogs.

    // ---- extra RECEPTIONISTS (so reports have variety) + collect all reception users
    const newReceptionists = [];
    for (let i = 1; i <= 4; i++) {
      const gender = chance(0.5) ? "male" : "female";
      const homeOpd = rand(opds); // pick ONCE so id + name match (previously rand() was called twice)
      newReceptionists.push({
        _id: uuid(), adminId, name: `${fullName(gender)}`, cnic: `1234${i}-${randInt(1000000, 9999999)}-${randInt(1, 9)}`,
        contactNumber: phone(), username: `reception${i + 1}`, password: await bcrypt.hash("Reception@123", 10),
        staffRole: "receptionist",
        opdType: homeOpd.kind === "emergency" ? "emergency" : "general", // paper-slip desk type
        lastLogin: nowIso, createdAt: nowIso,
        permissions: { feecollection: { create: true, view: true }, labcollection: { create: true, view: true }, healthcard: { create: true, view: true }, patients: { create: true, view: true, edit: true }, appointments: { create: true, view: true }, dashboard: { view: true }, settings: { view: true } },
      });
    }
    await db.dbStaff.bulkDocs(newReceptionists);
    const existingReception = (await allDocs(db.dbStaff)).filter((s) => s.staffRole === "receptionist");
    const receptionists = existingReception.map((s) => ({ _id: s._id, name: s.name, role: "staff", adminId }));

    // ---- PATIENTS
    const patientCounter = await db.dbPatientsId.get(`series_counter:${PATIENT_ID_PREFIX}`).catch(() => ({ _id: `series_counter:${PATIENT_ID_PREFIX}`, last_seq: 0 }));
    let pid = patientCounter.last_seq || 0;
    const patients = [];
    for (let i = 0; i < 350; i++) {
      pid += 1;
      const gender = chance(0.5) ? "male" : "female";
      const name = fullName(gender);
      // Government Employee carries the service card; Health Card is the other card programme.
      const ptype = rand(["Civil", "Civil", "Civil", "Government Employee", "Government Employee", "Health Card"]);
      const needsCard = ptype === "Health Card" || ptype === "Government Employee";
      patients.push({
        _id: uuid(), patient_id: formatPatientId(pid), name,
        fatherHusbandName: `${rand(FIRST_M)} ${rand(LAST)}`, gender, age: randInt(1, 85), phone: phone(),
        location: { district: rand(DISTRICTS), tehsil: "", unionCouncil: "", village: "" },
        patientType: ptype, cardNumber: needsCard ? `${ptype === "Health Card" ? "HC" : "SC"}-${randInt(1000000, 9999999)}` : "", ...owned,
      });
    }
    await db.dbPatients.bulkDocs(patients);
    await db.dbPatientsId.put({ ...patientCounter, last_seq: pid });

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

        // Paper-slip model: ~75% General OPD (fixed fee), ~25% Emergency (free).
        const patient = chance(0.9) ? rand(patients) : null;
        const rec = rand(receptionists);
        const isEmergency = Math.random() < 0.25;
        const opd = isEmergency ? emergencyOpd : generalOpd;
        const fee = isEmergency ? 0 : opdFee;

        const dayKey = `${created.getFullYear()}-${created.getMonth()}-${created.getDate()}:${opd._id}`;
        dayTokens[dayKey] = (dayTokens[dayKey] || 0) + 1;
        const token = dayTokens[dayKey];
        const isPast = dback > 0;

        txns.push({
          _id: uuid(), orderNumber: `T-${ref}-${year}`, receiptNumber: `T-${ref}-${year}`, tokenNumber: token,
          patient_id: patient?._id || "walk-in", patient_name: patient?.name || "Walk-in",
          patient_phone: patient?.phone || "", patient_ref: patient?.patient_id || "",
          patient_father: patient?.fatherHusbandName || "", patient_age: patient?.age ?? null, patient_gender: patient?.gender || "",
          patient_type: patient?.patientType || "", patient_card: patient?.cardNumber || "", patient_district: patient?.location?.district || "",
          category: { id: null, name: isEmergency ? "Emergency OPD" : "General OPD", code: isEmergency ? "emergency" : "general", billingType: "flat" },
          opd: { id: opd._id, name: opd.name }, doctor: null,
          fee: { base: fee, tests: [], discount: 0, total: fee }, subTotal: fee, discount: 0, grandTotal: fee,
          paidAmount: fee, paymentMethod: "cash", paymentStatus: "paid", status: "paid", queueStatus: "waiting",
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

    // ---- EXPENSES across the period (varied categories/amounts) so reports/reconciliation have costs.
    const EXP_DESCS = ["Electricity bill", "Sui gas bill", "Water tanker supply", "Surgical supplies restock",
      "Gloves & syringes", "Sanitation & cleaning supplies", "Generator servicing", "Equipment repair",
      "Receipt & OPD slip printing", "Office stationery", "Ambulance fuel (diesel)", "Vehicle maintenance",
      "Staff refreshments", "Ward consumables", "Miscellaneous expense"];
    const expenses = [];
    if (expenseCats.length) {
      for (let dback = DAYS_BACK; dback >= 0; dback--) {
        const perDay = randInt(0, 2);
        for (let k = 0; k < perDay; k++) {
          const created = new Date();
          created.setDate(created.getDate() - dback);
          created.setHours(randInt(9, 17), randInt(0, 59), 0, 0);
          const cat = rand(expenseCats);
          expenses.push({
            _id: uuid(), description: rand(EXP_DESCS), amount: randInt(2, 90) * 1000,
            selectedCategory: cat.name, createdBy: adminId, createdAt: created.toISOString(),
          });
        }
      }
      for (let i = 0; i < expenses.length; i += 500) await db.dbExpenses.bulkDocs(expenses.slice(i, i + 500));
    }

    console.log(`MASSIVE SEED OK — ${newReceptionists.length} receptionists, ${patients.length} patients, ${txns.length} transactions (General + Emergency), ${expenses.length} expenses over ${DAYS_BACK} days.`);
    process.exit(0);
  } catch (err) {
    console.error("MASSIVE SEED FAILED:", err.message);
    console.error(err);
    process.exit(1);
  }
})();
