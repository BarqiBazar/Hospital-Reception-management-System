/**
 * Helpers for the LMS tests. They use a REAL PouchDB (LevelDB) in a throw-away folder under the OS temp
 * directory, never an HMS database, so revisions, 409 conflicts, views and allDocs behave as in production.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const PouchDB = require("pouchdb");
const { lmsDesignDoc } = require("../../designDocs/lms.design");

const tempPath = (label) => path.join(os.tmpdir(), `lms-test-${label}-${crypto.randomUUID()}`);

/** A temporary labtests-like database with the LMS design document. Call cleanup() when done. */
const makeTempDb = async (label = "db", { withDesign = true } = {}) => {
  const dir = tempPath(label);
  const db = new PouchDB(dir);
  if (withDesign) await db.put({ ...lmsDesignDoc });
  const cleanup = async () => {
    try { await db.destroy(); } catch (e) { /* ignore */ }
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { db, dir, cleanup };
};

const makeTempDir = (label = "dir") => {
  const dir = tempPath(label);
  fs.mkdirSync(dir, { recursive: true });
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
};

/** An HMS laboratory transaction as createTransaction stores it (only the fields LMS reads). */
const labTx = (over = {}) => ({
  _id: "tx-1", orderNumber: "R-1001", receiptNumber: "R-1001", tokenNumber: 7,
  patient_id: "p-civil", patient_ref: "P-000001", patient_name: "Civil Person", patient_father: "Father", patient_age: 34, patient_gender: "male",
  category: { code: "laboratory", name: "Laboratory" }, opd: { id: "lab-desk" },
  fee: { base: 0, tests: [{ id: "cbc", name: "CBC", price: 400 }, { id: "x-ray-chest", name: "X-Ray Chest", price: 600 }], total: 1000 },
  grandTotal: 1000, status: "paid", adminId: "admin-1", createdBy: "staff-1", createdAt: "2026-11-12T08:00:00.000Z",
  ...over,
});

module.exports = { makeTempDb, makeTempDir, labTx };
