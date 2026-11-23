/**
 * Base (production) account + setup builder — the minimum a fresh hospital install needs to run:
 * accounts (Super Admin, MS, Accountant, the four reception desks), hospital settings + fees, OPD desks,
 * and expense categories. NO demo patients / transactions / locations.
 *
 * Used by:
 *   - utils/bootstrap.js  → auto-seeds this set on first boot when the accounts DB is empty (any machine),
 *   - scripts/build-seed.js → layers the demo dataset (patients, transactions, locations…) on top of this.
 *
 * IDs are DETERMINISTIC (e.g. "superadmin", "staff-ms") so seeding is idempotent: re-running, or two
 * machines seeding the same empty CouchDB, converge on the same documents instead of creating duplicates.
 *
 * @param {(pw: string) => Promise<string>} hash - async password hasher (bcryptjs.hash bound to 10 rounds)
 * @param {() => string} uuid - id generator (kept in the signature for parity with build-seed; base ids are fixed)
 * @param {string} nowIso - fixed ISO timestamp for the whole run
 * @returns {Promise<{ records: Array<{base:string, doc:object}>, ctx: object }>}
 */
async function buildBase(hash, uuid, nowIso) {
  const records = [];
  const add = (base, doc) => records.push({ base, doc });

  // The starter passwords, one per role. These are the credentials the release notes document and the
  // ones already in the field, so they are kept exactly as they are — a login that is written down in
  // a hospital and works is worth more than a tidier scheme that does not.
  const PW = {
    admin: "Admin@123",
    ms: "Ms@12345",
    accountant: "Accounts@123",
    reception: "Reception@123",
  };

  // ---- SUPER ADMIN (IT / DoonKhav) — top account; owns the data scope; manages users, permissions,
  // system config and hospital identity. role stays "admin" (backend scoping) + isSuperAdmin flag.
  const adminId = "superadmin";
  add("admin", {
    _id: adminId,
    name: "Super Admin (IT)",
    email: "admin@hospital.test",
    password: await hash(PW.admin),
    role: "admin",
    isSuperAdmin: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  const owned = { createdBy: adminId, createdAt: nowIso }; // super-admin-owned entity stamp

  // ---- OPD desks (paper-slip model). General = fixed fee, Emergency = free, Specialist = per-specialty
  // fee, Laboratory = sum of selected test prices.
  const opdGeneral = { _id: "opd-general", name: "General OPD", kind: "general", status: "active", ...owned };
  const opdEmergency = { _id: "opd-emergency", name: "Emergency OPD", kind: "emergency", status: "active", ...owned };
  const opdSpecialist = { _id: "opd-specialist", name: "Specialist OPD", kind: "other", status: "active", ...owned };
  const opdLaboratory = { _id: "opd-laboratory", name: "Laboratory", kind: "laboratory", status: "active", ...owned };
  for (const o of [opdGeneral, opdEmergency, opdSpecialist, opdLaboratory]) add("opds", o);

  // ---- Medical Superintendent (hospital ops). Runs the hospital but does NOT manage users/system/identity
  // (that is the Super Admin). Full operational permissions.
  add("staff", {
    // No CNIC or phone: those belong to a real person and are filled in by the hospital in User
    // Management. Seeding invented ones puts fake identity data into a live medical system.
    _id: "staff-ms", adminId, name: "Medical Superintendent", cnic: "", contactNumber: "",
    username: "ms", password: await hash(PW.ms),
    staffRole: "admin", department: null,
    lastLogin: "N/A", createdAt: nowIso,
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

  // ---- Reception desks — one receptionist per OPD desk type (paper-slip model). Same permissions;
  // only opdType (which desk they work) differs.
  const recPerms = {
    feecollection: { create: true, view: true },
    labcollection: { create: true, view: true },
    labreports: { view: true },          // laboratory reports: view / download / print only (never edit results)
    healthcard: { create: true, view: true },
    transactions: { create: false, view: true },
    patients: { create: true, view: true, edit: true, delete: false },
    appointments: { create: true, view: true, delete: false },
    dashboard: { view: true },
    settings: { view: true },
  };
  const RECEPTIONS = [
    { id: "staff-reception-general", username: "reception_general", name: "Reception General", opdType: "general" },
    { id: "staff-reception-emergency", username: "reception_emergency", name: "Reception Emergency", opdType: "emergency" },
    { id: "staff-reception-specialist", username: "reception_specialist", name: "Reception Specialist", opdType: "specialist" },
    { id: "staff-reception-laboratory", username: "reception_laboratory", name: "Reception Laboratory", opdType: "laboratory" },
  ];
  for (const r of RECEPTIONS) {
    add("staff", {
      _id: r.id, adminId, name: r.name, cnic: "", contactNumber: "",
      username: r.username, password: await hash(PW.reception),
      staffRole: "receptionist", opdType: r.opdType,
      lastLogin: "N/A", createdAt: nowIso, permissions: recPerms,
    });
  }

  // ---- Accountant — day-end reconciliation + financial reports.
  add("staff", {
    _id: "staff-accountant", adminId, name: "Accountant", cnic: "", contactNumber: "",
    username: "accountant", password: await hash(PW.accountant),
    staffRole: "accountant", department: null,
    lastLogin: "N/A", createdAt: nowIso,
    permissions: {
      transactions: { create: false, view: true },
      reconciliation: { create: true, view: true },
      financialreports: { create: true, view: true },
      salesummary: { create: true, view: true },
      dashboard: { view: true },
      settings: { view: true },
      // Chasing what the card schemes owe, and refunding patients whose card was not active, is the
      // accountant's day-to-day work — not the Super Admin's.
      healthcard: { create: true, view: true },
      // Arrivals by hour/desk. Read-only management view; deliberately its own key so this does not
      // require "staff.view", which would also open user management.
      patientflow: { view: true },
    },
  });

  // ---- Hospital settings + fixed fees / types (paper-slip model). Admin edits these after install.
  add("settings", {
    _id: "settings-main", createdBy: adminId,
    clinicName: "District Headquarter Hospital",
    // Location and phone numbers are hospital-specific and are set on first run (Settings). They are
    // deliberately NOT invented here — a slip printed with someone else's district or phone number is
    // worse than one printed with neither.
    clinicLocation: "",
    clinicContactNumber: "",
    clinicSecondContactNumber: "",
    logo: "",
    // Heads every printed slip, between the two government emblems.
    receiptHeaderLine: "Government of AJK - Health Department",
    slipLogos: true,
    receiptFooter: "",
    hospitalFee: 20,
    opdFee: 20,
    // Default specialist OPD types + fees (editable in Hospital Setup). Auto-selected at the specialist desk.
    specialtyTypes: [
      { name: "Medical Specialist", fee: 300 },
      { name: "Surgical Specialist", fee: 500 },
      { name: "Gynecologist / Obstetrics", fee: 400 },
      { name: "Child Specialist (Pediatrics)", fee: 300 },
      { name: "Cardiology (Heart)", fee: 600 },
      { name: "Orthopedic (Bones)", fee: 500 },
      { name: "ENT (Ear/Nose/Throat)", fee: 300 },
      { name: "Eye Specialist (Ophthalmology)", fee: 400 },
      { name: "Skin Specialist (Dermatology)", fee: 350 },
      { name: "Psychiatry", fee: 350 },
      { name: "Dental", fee: 300 },
    ],
    // Patient categories + their per-service billing (see server/utils/patientBilling.js). Card
    // programmes are program-paid, so the patient pays nothing at the desk.
    patientTypes: require("../utils/patientBilling").DEFAULT_PATIENT_TYPES,
    // Default laboratory tests + prices (editable in Hospital Setup → Laboratory Tests & Prices).
    labTests: [
      { name: "CBC (Complete Blood Count)", price: 400 },
      { name: "Blood Sugar (Random)", price: 150 },
      { name: "Blood Sugar (Fasting)", price: 150 },
      { name: "Urine R/E", price: 200 },
      { name: "Liver Function Test (LFT)", price: 800 },
      { name: "Renal Function Test (RFT)", price: 800 },
      { name: "Lipid Profile", price: 900 },
      { name: "HbA1c", price: 700 },
      { name: "Thyroid Profile (T3/T4/TSH)", price: 1200 },
      { name: "Dengue NS1", price: 600 },
      { name: "Malaria ICT", price: 300 },
      { name: "Typhoid (Widal)", price: 350 },
      { name: "Hepatitis B (HBsAg)", price: 500 },
      { name: "Hepatitis C (Anti-HCV)", price: 500 },
      { name: "Pregnancy Test", price: 250 },
      { name: "X-Ray Chest", price: 600 },
    ],
    appointmentGap: 5, appointmentStartTime: "09:00", appointmentEndTime: "16:00",
    createdAt: nowIso,
  });

  // ---- Expense categories (config the accountant/MS use immediately; not demo data).
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const expenseCats = [
    "Utilities (Electricity/Gas/Water)", "Medical & Surgical Supplies", "Cleaning & Sanitation",
    "Maintenance & Repairs", "Stationery & Printing", "Fuel & Transport", "Staff Welfare", "Miscellaneous",
  ].map((name) => ({ _id: `expcat-${slug(name)}`, name, ...owned }));
  for (const c of expenseCats) add("expensecategories", c);

  const ctx = {
    adminId, nowIso,
    opds: { general: opdGeneral, emergency: opdEmergency, specialist: opdSpecialist, laboratory: opdLaboratory },
    expenseCats,
    recGeneralId: "staff-reception-general",
  };
  return { records, ctx };
}

module.exports = { buildBase };
