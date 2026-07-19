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
async function buildSeed(hash, uuid, nowIso) {
  const out = [];
  const add = (base, doc) => out.push({ base, doc });

  // ---- SUPER ADMIN (IT / Logicexer) — top account; owns the data scope; manages users,
  // permissions, system config and hospital identity. role stays "admin" (backend scoping) + a flag.
  const adminId = uuid();
  add("admin", {
    _id: adminId,
    name: "Super Admin (IT)",
    email: "admin@hospital.test",
    password: await hash("Admin@123"),
    role: "admin",
    isSuperAdmin: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  const owned = { createdBy: adminId, createdAt: nowIso }; // super-admin-owned entity stamp

  // ---- OPDs / departments
  const opdGeneral = { _id: uuid(), name: "General OPD", kind: "general", status: "active", ...owned };
  const opdEmergency = { _id: uuid(), name: "Emergency OPD", kind: "emergency", status: "active", ...owned };
  const opdLab = { _id: uuid(), name: "Laboratory", kind: "laboratory", status: "active", ...owned };
  const opdAccounts = { _id: uuid(), name: "Accountant Office", kind: "other", status: "active", ...owned };
  for (const o of [opdGeneral, opdEmergency, opdLab, opdAccounts]) add("opds", o);

  // ---- Visit categories (flat fees + lab + health card)
  const cats = [
    { _id: uuid(), name: "General OPD", code: "general", billingType: "flat", fee: 20, status: "active", ...owned },
    { _id: uuid(), name: "Emergency OPD", code: "emergency", billingType: "flat", fee: 100, status: "active", ...owned },
    { _id: uuid(), name: "Laboratory", code: "laboratory", billingType: "lab", fee: 0, status: "active", ...owned },
    { _id: uuid(), name: "Health Card", code: "health_card", billingType: "program", fee: 0, status: "active", ...owned },
  ];
  for (const c of cats) add("visitcategories", c);

  // ---- Lab tests
  const tests = [
    { name: "CBC", price: 400 }, { name: "LFT", price: 800 }, { name: "RBS (Sugar)", price: 200 },
    { name: "Urine R/E", price: 150 }, { name: "X-Ray Chest", price: 500 },
  ].map((t) => ({ _id: uuid(), name: t.name, price: t.price, status: "active", ...owned }));
  for (const t of tests) add("labtests", t);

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

  // ---- Doctors (assignment data) with weekly schedules
  const sched = (days, startTime, endTime) => days.map((day) => ({ day, startTime, endTime, slotLength: 15 }));
  const doctors = [
    { name: "Dr. Ahmed Khan", specialization: "Medicine", doctorFee: 0, schedule: sched(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], "09:00", "17:00"), opd: { id: opdGeneral._id, name: "General OPD" } },
    { name: "Dr. Sara Bibi", specialization: "Gynaecology", doctorFee: 200, schedule: sched(["Monday", "Wednesday", "Friday"], "10:00", "14:00"), opd: { id: opdGeneral._id, name: "General OPD" } },
  ].map((d) => ({
    _id: uuid(), name: d.name, specialization: d.specialization, doctorFee: d.doctorFee || 0,
    status: "active", schedule: d.schedule || [], opd: d.opd, role: "Doctor", ...owned,
  }));
  for (const d of doctors) add("doctor", d);

  // ---- Patients + counter
  const loc = { district: "Bagh", tehsil: "Bagh", unionCouncil: "Bagh", village: "Chamiati" };
  const patient1 = { _id: uuid(), patient_id: "P-01", name: "Imran Ali", fatherHusbandName: "Ali Khan", gender: "male", age: 34, phone: "0300-1234567", location: loc, ...owned };
  const patient2 = { _id: uuid(), patient_id: "P-02", name: "Ayesha Noor", fatherHusbandName: "Noor Muhammad", gender: "female", age: 27, phone: "0301-7654321", location: loc, ...owned };
  add("patients", patient1);
  add("patients", patient2);
  add("patients_id", { _id: "id_counter", last_patient_id: 2 });

  // ---- Staff: Medical Superintendent (hospital ops) + receptionist + accountant.
  // The MS runs the hospital but does NOT manage users/system/identity (that's the Super Admin).
  add("staff", {
    _id: uuid(), adminId, name: "Medical Superintendent", cnic: "12345-0000000-1", contactNumber: "0300-0000000",
    username: "ms", password: await hash("Ms@12345"),
    staffRole: "admin", department: null,
    salary: 120000, lastLogin: "N/A", createdAt: nowIso,
    permissions: {
      opds: { create: true, view: true, edit: true, delete: true },
      visitcategories: { create: true, view: true, edit: true, delete: true },
      labtests: { create: true, view: true, edit: true, delete: true },
      locations: { create: true, view: true, edit: true, delete: true },
      doctors: { create: true, view: true, edit: true, delete: true },
      patients: { create: true, view: true, edit: true, delete: true },
      appointments: { create: true, view: true, delete: true },
      expenses: { create: true, view: true, edit: true, delete: true },
      expensecategories: { create: true, view: true, edit: true, delete: true },
      transactions: { create: false, view: true },
      financialreports: { create: true, view: true },
      reconciliation: { create: true, view: true },
      staff: { create: true, view: true, edit: true, delete: true },
      dashboard: { view: true },
      settings: { view: false },
    },
  });

  const recId = uuid();
  add("staff", {
    _id: recId, adminId, name: "Reception One", cnic: "12345-1234567-1", contactNumber: "0311-1111111",
    username: "reception", password: await hash("Reception@123"),
    staffRole: "receptionist", department: { id: opdGeneral._id, name: "General OPD" },
    defaultCategory: { id: cats[0]._id, name: cats[0].name, code: cats[0].code, billingType: cats[0].billingType },
    salary: 40000, lastLogin: "N/A", createdAt: nowIso,
    permissions: {
      feecollection: { create: true, view: true },
      labcollection: { create: true, view: true },
      healthcard: { create: true, view: true },
      transactions: { create: false, view: true },
      patients: { create: true, view: true, edit: true, delete: false },
      appointments: { create: true, view: true, delete: false },
      dashboard: { view: true },
      settings: { view: true },
    },
  });
  const acctId = uuid();
  add("staff", {
    _id: acctId, adminId, name: "Accountant One", cnic: "12345-7654321-9", contactNumber: "0322-2222222",
    username: "accountant", password: await hash("Accounts@123"),
    staffRole: "accountant", department: null,
    salary: 55000, lastLogin: "N/A", createdAt: nowIso,
    permissions: {
      transactions: { create: false, view: true },
      reconciliation: { create: true, view: true },
      financialreports: { create: true, view: true },
      salesummary: { create: true, view: true },
      dashboard: { view: true },
      settings: { view: true },
    },
  });

  // ---- Hospital branding (settings)
  add("settings", {
    _id: uuid(), createdBy: adminId,
    clinicName: "District Headquarter Hospital, Bagh",
    clinicLocation: "Bagh, Azad Jammu & Kashmir",
    clinicContactNumber: "05823-920001",
    clinicSecondContactNumber: "",
    logo: "",
    receiptFooter: "Government of AJK — Health Department",
    hospitalFee: 20,
    appointmentGap: 5, appointmentStartTime: "09:00", appointmentEndTime: "16:00",
    createdAt: nowIso,
  });

  // ---- Sample fee transactions (so dashboard + reconciliation have data)
  const recUser = { _id: recId, name: "Reception One", role: "staff", adminId };
  const mkTxn = (n, cat, opd, feeObj, method, patient) => ({
    _id: uuid(), orderNumber: `T-${n}-2026`, receiptNumber: `T-${n}-2026`, tokenNumber: n,
    patient_id: patient?._id || "walk-in",
    patient_name: patient?.name || "Walk-in", patient_phone: patient?.phone || "", patient_ref: patient?.patient_id || "",
    category: { id: cat._id, name: cat.name, code: cat.code, billingType: cat.billingType },
    opd: opd ? { id: opd._id, name: opd.name } : null, doctor: null,
    fee: feeObj, subTotal: feeObj.base + (feeObj.tests || []).reduce((s, t) => s + t.price, 0),
    discount: feeObj.discount, grandTotal: feeObj.total,
    paidAmount: method === "health_card" ? 0 : feeObj.total,
    paymentMethod: method, paymentStatus: method === "health_card" ? "health_card" : "paid",
    status: "paid", adminId, createdBy: recId, createdByUser: recUser, createdAt: nowIso, updatedAt: nowIso,
  });
  add("transactions", mkTxn(1, cats[0], opdGeneral, { base: 20, tests: [], discount: 0, total: 20 }, "cash", patient1));
  add("transactions", mkTxn(2, cats[1], opdEmergency, { base: 100, tests: [], discount: 0, total: 100 }, "cash", patient2));
  add("transactions", mkTxn(3, cats[2], opdLab, { base: 0, tests: [{ name: "CBC", price: 400 }, { name: "LFT", price: 800 }], discount: 0, total: 1200 }, "cash", patient1));
  add("transactions", mkTxn(4, cats[3], opdGeneral, { base: 0, tests: [], discount: 0, total: 0 }, "health_card", patient2));
  add("transactions_ref", { _id: "id_counter", last_transaction_ref: 4 });

  return { records: out, locCount };
}

module.exports = { buildSeed };
