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

  // ---- OPDs / departments (paper-slip model: three desk types). No lab/procedure/visit-category/doctor
  // catalogs — General OPD is a fixed fee, Specialist is a typed doctor + specialty fee, Emergency is free.
  const opdGeneral = { _id: uuid(), name: "General OPD", kind: "general", status: "active", ...owned };
  const opdEmergency = { _id: uuid(), name: "Emergency OPD", kind: "emergency", status: "active", ...owned };
  const opdSpecialist = { _id: uuid(), name: "Specialist OPD", kind: "other", status: "active", ...owned };
  for (const o of [opdGeneral, opdEmergency, opdSpecialist]) add("opds", o);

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
  const patient1 = { _id: uuid(), patient_id: "P-000001", name: "Imran Ali", fatherHusbandName: "Ali Khan", gender: "male", age: 34, phone: "0300-1234567", location: loc, patientType: "Civil", cardNumber: "", ...owned };
  const patient2 = { _id: uuid(), patient_id: "P-000002", name: "Ayesha Noor", fatherHusbandName: "Noor Muhammad", gender: "female", age: 27, phone: "0301-7654321", location: loc, patientType: "Health Card", cardNumber: "HC-4471902", ...owned };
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
    staffRole: "receptionist",
    // Paper-slip model: a receptionist works ONE desk type.
    opdType: "general",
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

  // One receptionist per desk type (paper-slip model). Same permissions; only the OPD desk differs.
  const recPerms = {
    feecollection: { create: true, view: true },
    labcollection: { create: true, view: true },
    healthcard: { create: true, view: true },
    transactions: { create: false, view: true },
    patients: { create: true, view: true, edit: true, delete: false },
    appointments: { create: true, view: true, delete: false },
    dashboard: { view: true },
    settings: { view: true },
  };
  add("staff", {
    _id: uuid(), adminId, name: "Reception Emergency", cnic: "12345-1234567-2", contactNumber: "0311-2222222",
    username: "reception_emergency", password: await hash("Reception@123"),
    staffRole: "receptionist", opdType: "emergency", salary: 40000, lastLogin: "N/A", createdAt: nowIso, permissions: recPerms,
  });
  add("staff", {
    _id: uuid(), adminId, name: "Reception Specialist", cnic: "12345-1234567-3", contactNumber: "0311-3333333",
    username: "reception_specialist", password: await hash("Reception@123"),
    staffRole: "receptionist", opdType: "specialist", salary: 40000, lastLogin: "N/A", createdAt: nowIso, permissions: recPerms,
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

  // ---- Hospital settings + fixed fees / types (paper-slip model)
  add("settings", {
    _id: uuid(), createdBy: adminId,
    clinicName: "District Headquarter Hospital, Bagh",
    clinicLocation: "Bagh, Azad Jammu & Kashmir",
    clinicContactNumber: "05823-920001",
    clinicSecondContactNumber: "",
    logo: "",
    receiptFooter: "Government of AJK - Health Department",
    hospitalFee: 20,
    // Fixed General OPD fee; Emergency is free. Specialist OPD fee is per specialty type.
    opdFee: 20,
    // Specialist OPD types (higher, per-specialty fee — auto-selected at the specialist desk).
    specialtyTypes: [
      { name: "Medical Specialist", fee: 300 },
      { name: "Surgical Specialist", fee: 500 },
      { name: "Gynecologist", fee: 400 },
      { name: "ENT", fee: 300 },
      { name: "Psychiatry", fee: 350 },
    ],
    patientTypes: [
      { name: "Civil", requiresCard: false },
      { name: "Government Employee", requiresCard: false },
      { name: "Health Card", requiresCard: true },
      { name: "Service Card", requiresCard: true },
      { name: "Free", requiresCard: false },
    ],
    appointmentGap: 5, appointmentStartTime: "09:00", appointmentEndTime: "16:00",
    createdAt: nowIso,
  });

  // ---- Expense categories (the view emits doc.admin || doc.createdBy; seeding createdBy=adminId
  // scopes them to this hospital for both admin and staff queries).
  const expenseCats = [
    "Utilities (Electricity/Gas/Water)", "Medical & Surgical Supplies", "Cleaning & Sanitation",
    "Maintenance & Repairs", "Stationery & Printing", "Fuel & Transport", "Staff Welfare", "Miscellaneous",
  ].map((name) => ({ _id: uuid(), name, ...owned }));
  for (const c of expenseCats) add("expensecategories", c);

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
  const recUser = { _id: recId, name: "Reception One", role: "staff", adminId };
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
