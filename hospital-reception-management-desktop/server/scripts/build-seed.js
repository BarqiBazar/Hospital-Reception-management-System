/**
 * Shared HRMS demo-seed data builder.
 *
 * Returns the full demo dataset as a flat list of { base, doc } records, where `base` is the
 * un-prefixed database name (e.g. "admin", "patients"). Two seeders consume this:
 *   - scripts/seed-demo.js   → writes to CouchDB (hrms_-prefixed) via nano   (sync/multi-machine)
 *   - scripts/seed-local.js  → writes to the local PouchDB via db/config     (standalone, no Docker)
 * Keeping the data in one place means both paths seed byte-identical accounts and demo records.
 *
 * @param {(pw: string) => Promise<string>} hash - async password hasher (bcryptjs.hash bound to 10 rounds)
 * @param {() => string} uuid - id generator
 * @param {string} nowIso - fixed ISO timestamp for the whole run
 * @returns {Promise<Array<{ base: string, doc: object }>>}
 */
const { buildBase } = require("./build-base");
const { PATIENT_ID_PREFIX, formatPatientId } = require("../utils/patientId");

async function buildSeed(hash, uuid, nowIso) {
  // Start from the base accounts + setup (Super Admin, MS, accountant, the four reception desks,
  // settings, OPD desks, expense categories) — the SAME set a production install auto-seeds — then
  // layer the demo dataset (locations, patients, transactions) on top for training/testing.
  const { records: baseRecords, ctx } = await buildBase(hash, uuid, nowIso);
  const out = [...baseRecords];
  const add = (base, doc) => out.push({ base, doc });

  const adminId = ctx.adminId;
  const owned = { createdBy: adminId, createdAt: nowIso }; // super-admin-owned entity stamp
  const { general: opdGeneral, emergency: opdEmergency } = ctx.opds;

  // ---- Location hierarchy (Azad Jammu & Kashmir). All AJK districts, with Bagh (the deployment
  // district) fully expanded tehsil -> union council -> village. Admin can extend any node.
  const AJK_DISTRICTS = [
    "Muzaffarabad", "Hattian Bala", "Neelum", "Bagh", "Haveli (Forward Kahuta)",
    "Poonch (Rawalakot)", "Sudhanoti (Pallandri)", "Kotli", "Mirpur", "Bhimber",
  ];
  const BAGH_TREE = {
    "Bagh": {
      "Bagh": ["Chamiati", "Rangla", "Malot", "Thub"],
      "Sudhan Gali": ["Sudhan Gali", "Ganga"],
      "Kohala Bagh": ["Kohala", "Panjaal"],
    },
    "Dhirkot": {
      "Dhirkot": ["Dhirkot", "Bakote"],
      "Arja": ["Arja", "Reshian"],
    },
    "Harighel": {
      "Harighel": ["Harighel", "Neel Kot"],
    },
  };
  let locCount = 0;
  for (const dName of AJK_DISTRICTS) {
    const d = { _id: uuid(), name: dName, type: "district", parentId: "", status: "active", ...owned };
    add("locations", d); locCount++;
    if (dName === "Bagh") {
      for (const [tName, ucs] of Object.entries(BAGH_TREE)) {
        const t = { _id: uuid(), name: tName, type: "tehsil", parentId: d._id, status: "active", ...owned };
        add("locations", t); locCount++;
        for (const [ucName, villages] of Object.entries(ucs)) {
          const u = { _id: uuid(), name: ucName, type: "uc", parentId: t._id, status: "active", ...owned };
          add("locations", u); locCount++;
          for (const vName of villages) {
            add("locations", { _id: uuid(), name: vName, type: "village", parentId: u._id, status: "active", ...owned });
            locCount++;
          }
        }
      }
    }
  }

  // ---- Patients + counter
  const loc = { district: "Bagh", tehsil: "Bagh", unionCouncil: "Bagh", village: "Chamiati" };
  const patient1 = { _id: uuid(), patient_id: formatPatientId(1), name: "Imran Ali", fatherHusbandName: "Ali Khan", gender: "male", age: 34, phone: "0300-1234567", location: loc, patientType: "Civil", cardNumber: "", ...owned };
  const patient2 = { _id: uuid(), patient_id: formatPatientId(2), name: "Ayesha Noor", fatherHusbandName: "Noor Muhammad", gender: "female", age: 27, phone: "0301-7654321", location: loc, patientType: "Health Card", cardNumber: "HC-4471902", ...owned };
  add("patients", patient1);
  add("patients", patient2);
  add("patients_id", { _id: `series_counter:${PATIENT_ID_PREFIX}`, last_seq: 2 });

  // Accounts, settings, OPD desks and expense categories all come from buildBase() above. The general
  // receptionist (staff-reception-general) is the acting user on the demo transactions below.
  const recId = ctx.recGeneralId;
  const expenseCats = ctx.expenseCats;

  // ---- Sample expenses (last few days) referencing the category NAME (schema: selectedCategory).
  const catName = (i) => expenseCats[i].name;
  const daysAgoIso = (n) => { const d = new Date(nowIso); d.setDate(d.getDate() - n); return d.toISOString(); };
  const expenses = [
    { description: "WAPDA electricity bill (monthly)", amount: 85000, selectedCategory: catName(0), days: 2 },
    { description: "Surgical gloves, syringes & gauze restock", amount: 42000, selectedCategory: catName(1), days: 5 },
    { description: "Sui gas bill", amount: 18000, selectedCategory: catName(0), days: 2 },
    { description: "Sanitary staff supplies (phenyl, bleach)", amount: 9500, selectedCategory: catName(2), days: 7 },
    { description: "Generator servicing & repair", amount: 15000, selectedCategory: catName(3), days: 10 },
    { description: "OPD slips & receipt book printing", amount: 12000, selectedCategory: catName(4), days: 4 },
    { description: "Ambulance fuel (diesel)", amount: 22000, selectedCategory: catName(5), days: 1 },
    { description: "Water tanker supply", amount: 6000, selectedCategory: catName(0), days: 3 },
    { description: "Office stationery", amount: 4500, selectedCategory: catName(4), days: 6 },
    { description: "Miscellaneous ward expenses", amount: 7800, selectedCategory: catName(7), days: 1 },
  ].map((e) => ({
    _id: uuid(), description: e.description, amount: e.amount, selectedCategory: e.selectedCategory,
    createdBy: adminId, createdAt: daysAgoIso(e.days),
  }));
  for (const e of expenses) add("expenses", e);

  // ---- Sample fee transactions (so dashboard + reconciliation have data). Paper-slip model: General
  // OPD = fixed fee; Emergency = free. Snapshot the patient fields the Out-Door Patient Ticket prints.
  const recUser = { _id: recId, name: "Reception General", role: "staff", adminId };
  const mkTxn = (n, code, catName, opd, fee, patient) => ({
    _id: uuid(), orderNumber: `T-${n}-2026`, receiptNumber: `T-${n}-2026`, tokenNumber: n,
    patient_id: patient?._id || "walk-in",
    patient_name: patient?.name || "Walk-in", patient_phone: patient?.phone || "", patient_ref: patient?.patient_id || "",
    patient_father: patient?.fatherHusbandName || "", patient_age: patient?.age ?? null, patient_gender: patient?.gender || "",
    patient_type: patient?.patientType || "", patient_card: patient?.cardNumber || "", patient_district: patient?.location?.district || "",
    category: { id: null, name: catName, code, billingType: "flat" },
    opd: opd ? { id: opd._id, name: opd.name } : null, doctor: null,
    fee: { base: fee, tests: [], discount: 0, total: fee }, subTotal: fee, discount: 0, grandTotal: fee,
    paidAmount: fee, paymentMethod: "cash", paymentStatus: "paid", status: "paid",
    queueStatus: opd?._id ? "waiting" : null,
    adminId, createdBy: recId, createdByUser: recUser, createdAt: nowIso, updatedAt: nowIso,
  });
  add("transactions", mkTxn(1, "general", "General OPD", opdGeneral, 20, patient1));
  add("transactions", mkTxn(2, "general", "General OPD", opdGeneral, 20, patient2));
  add("transactions", mkTxn(3, "emergency", "Emergency OPD", opdEmergency, 0, patient1)); // Emergency is free
  add("transactions_ref", { _id: "id_counter", last_transaction_ref: 3 });

  return { records: out, locCount };
}

module.exports = { buildSeed };
