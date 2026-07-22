/**
 * Non-destructive: ensure one receptionist per OPD desk exists (General / Emergency / Specialist),
 * without wiping any data. Safe to re-run — existing usernames are skipped.
 *
 * Run with the desktop app STOPPED:  node scripts/add-desk-receptionists.js
 */
require("dotenv").config();
process.env.COUCH_DB_URI = ""; // local-only
const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");

const RECEPTIONISTS = [
  { username: "reception", name: "Reception General", opdType: "general", cnic: "12345-1234567-1", contact: "0311-1111111" },
  { username: "reception_emergency", name: "Reception Emergency", opdType: "emergency", cnic: "12345-1234567-2", contact: "0311-2222222" },
  { username: "reception_specialist", name: "Reception Specialist", opdType: "specialist", cnic: "12345-1234567-3", contact: "0311-3333333" },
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

(async () => {
  try {
    const { dbAdmin, dbStaff } = require("../db/config");
    const admins = (await dbAdmin.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter((d) => d && !`${d._id}`.startsWith("_design"));
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    if (!superAdmin) throw new Error("No admin found — run scripts/seed-local.js first.");
    const adminId = superAdmin._id;

    const existing = (await dbStaff.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter(Boolean);
    const byName = new Set(existing.map((s) => s.username));
    const nowIso = new Date().toISOString();

    let added = 0;
    for (const r of RECEPTIONISTS) {
      if (byName.has(r.username)) { console.log(`  = ${r.username} already exists (${r.opdType})`); continue; }
      await dbStaff.put({
        _id: uuid(), adminId, name: r.name, cnic: r.cnic, contactNumber: r.contact,
        username: r.username, password: await bcrypt.hash("Reception@123", 10),
        staffRole: "receptionist", opdType: r.opdType, salary: 40000, lastLogin: "N/A", createdAt: nowIso,
        permissions: recPerms,
      });
      added += 1;
      console.log(`  + ${r.username} created (${r.opdType})`);
    }
    console.log(`Done. ${added} added. Password for all: Reception@123`);
    process.exit(0);
  } catch (err) {
    console.error("ADD RECEPTIONISTS FAILED:", err.message);
    process.exit(1);
  }
})();
