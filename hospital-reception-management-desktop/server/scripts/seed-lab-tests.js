/**
 * Non-destructive: set the Laboratory OPD tests + prices on the existing settings (no data wiped).
 * Run with the desktop app STOPPED:  node scripts/seed-lab-tests.js
 */
require("dotenv").config();
process.env.COUCH_DB_URI = "";

const LAB_TESTS = [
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
];

(async () => {
  try {
    const { dbSettings } = require("../db/config");
    const rows = (await dbSettings.allDocs({ include_docs: true })).rows.map((r) => r.doc).filter((d) => d && !`${d._id}`.startsWith("_design"));
    if (!rows.length) throw new Error("No settings doc found — run scripts/seed-local.js first.");
    const doc = rows[0];
    doc.labTests = LAB_TESTS;
    doc.updatedAt = new Date().toISOString();
    await dbSettings.put(doc);
    console.log(`Lab tests seeded (${LAB_TESTS.length}):`, LAB_TESTS.map((t) => `${t.name}=${t.price}`).join(", "));
    process.exit(0);
  } catch (err) {
    console.error("SEED LAB TESTS FAILED:", err.message);
    process.exit(1);
  }
})();
