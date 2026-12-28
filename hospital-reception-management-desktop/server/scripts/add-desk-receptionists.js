/**
 * Non-destructive: ensure one receptionist per OPD desk exists,
 * without wiping any data. Safe to re-run — existing usernames are skipped.
 *
 * Run with the desktop app STOPPED:  node scripts/add-desk-receptionists.js
 */
const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");

const RECEPTIONISTS = [
  { username: "reception", name: "Reception General", opdType: "general", cnic: "12345-1234567-1", contact: "0311-1111111" },
  { username: "reception_emergency", name: "Reception Emergency", opdType: "emergency", cnic: "12345-1234567-2", contact: "0311-2222222" },
  { username: "reception_specialist", name: "Reception Specialist", opdType: "specialist", cnic: "12345-1234567-3", contact: "0311-3333333" },
  { username: "reception_laboratory", name: "Reception Laboratory", opdType: "laboratory", cnic: "", contact: "" },
];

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

async function addDeskReceptionists(dbAdmin, dbStaff, {
  resetLaboratoryPassword = false,
  log = console.log,
} = {}) {
  const admins = (await dbAdmin.allDocs({ include_docs: true })).rows
    .map((r) => r.doc)
    .filter((d) => d && !`${d._id}`.startsWith("_design"));
  const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
  if (!superAdmin) throw new Error("No admin found — run scripts/seed-local.js first.");

  const existing = (await dbStaff.allDocs({ include_docs: true })).rows
    .map((r) => r.doc)
    .filter(Boolean);
  const byName = new Set(existing.map((s) => s.username));
  const nowIso = new Date().toISOString();
  let added = 0;
  let reset = false;

  for (const r of RECEPTIONISTS) {
    if (byName.has(r.username)) {
      if (r.username === "reception_laboratory" && resetLaboratoryPassword) {
        const lab = existing.find((s) => s.username === r.username);
        lab.password = await bcrypt.hash("Reception@123", 10);
        lab.updatedAt = nowIso;
        await dbStaff.put(lab);
        reset = true;
        log(`  ~ ${r.username} password reset`);
        continue;
      }
      log(`  = ${r.username} already exists (${r.opdType})`);
      continue;
    }
    await dbStaff.put({
      _id: uuid(), adminId: superAdmin._id, name: r.name, cnic: r.cnic, contactNumber: r.contact,
      username: r.username, password: await bcrypt.hash("Reception@123", 10),
      staffRole: "receptionist", opdType: r.opdType, lastLogin: "N/A", createdAt: nowIso,
      permissions: recPerms,
    });
    byName.add(r.username);
    added += 1;
    log(`  + ${r.username} created (${r.opdType})`);
  }
  log(`Done. ${added} added${reset ? ", laboratory password reset" : ""}. Other existing accounts were left unchanged.`);
  return { added, reset };
}

if (require.main === module) (async () => {
  try {
    require("dotenv").config();
    process.env.COUCH_DB_URI_PROD = "";
    process.env.COUCH_DB_URI = ""; // local-only; keep the selected local data environment
    const { dbAdmin, dbStaff } = require("../db/config");
    await addDeskReceptionists(dbAdmin, dbStaff, {
      resetLaboratoryPassword: process.argv.includes("--reset-laboratory-password"),
    });
    process.exit(0);
  } catch (err) {
    console.error("ADD RECEPTIONISTS FAILED:", err.message);
    process.exit(1);
  }
})();

module.exports = { addDeskReceptionists };
