/**
 * Non-destructive: set the Specialist OPD types + fees on the existing settings (no data wiped).
 * Run with the desktop app STOPPED:  node scripts/update-specialties.js
 */
require("dotenv").config();
process.env.COUCH_DB_URI = "";

const SPECIALTIES = [
  { name: "Medical Specialist", fee: 300 },
  { name: "Surgical Specialist", fee: 500 },
  { name: "Gynecologist", fee: 400 },
  { name: "ENT", fee: 300 },
  { name: "Psychiatry", fee: 350 },
];

(async () => {
  try {
    const { dbSettings } = require("../db/config");
    const rows = (await dbSettings.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter((d) => d && !`${d._id}`.startsWith("_design"));
    if (!rows.length) throw new Error("No settings doc found — run scripts/seed-local.js first.");
    const doc = rows[0];
    doc.specialtyTypes = SPECIALTIES;
    doc.updatedAt = new Date().toISOString();
    await dbSettings.put(doc);
    console.log("Specialties updated:", SPECIALTIES.map((s) => `${s.name}=${s.fee}`).join(", "));
    process.exit(0);
  } catch (err) {
    console.error("UPDATE SPECIALTIES FAILED:", err.message);
    process.exit(1);
  }
})();
