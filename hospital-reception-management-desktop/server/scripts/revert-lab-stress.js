/**
 * Reverts exactly what scripts/seed-lab-stress.js (and the manual stress-test session around it) added to
 * the LOCAL env, and nothing else:
 *   - the last 11,050 patients (50 + 1,000 + 10,000 across three seeding runs)
 *   - the last 21,013 lab transactions/orders (50 + 963 + 20,000 across the same three runs)
 *   - every LM order/sample/event document tied to those transactions
 *   - the "labtech_stress" test staff account
 *   - the local/production environment override (restored to "no override", as it was before)
 *
 * Counters (patient series, transaction ref) are rolled back to their pre-session values so the next
 * real patient/transaction continues the ORIGINAL sequence instead of leaving a gap.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):  node scripts/revert-lab-stress.js [--dry-run]
 */
require("dotenv").config();
process.env.COUCH_DB_URI = "";
process.env.COUCH_DB_URI_PROD = "";

const fs = require("fs");
const db = require("../db/config");
const { parsePatientSeq } = require("../utils/patientId");
const envConfig = require("../utils/envConfig");

const PATIENTS_ADDED = 50 + 1000 + 10000;     // 11,050 — the three seeding runs, in order
const TXNS_ADDED = 50 + 963 + 20000;          // 21,013

const DRY_RUN = process.argv.includes("--dry-run");

const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);

const refOf = (orderNumber) => { const m = /^T-(\d+)-\d{4}$/.exec(String(orderNumber || "")); return m ? Number(m[1]) : null; };

(async () => {
  try {
    console.log(`\n=== REVERT LAB STRESS TEST DATA (LOCAL env)${DRY_RUN ? " — DRY RUN" : ""} ===`);

    // 1) Patients: cut back the last PATIENTS_ADDED by series sequence.
    const patientCounter = await db.dbPatientsId.get(`series_counter:THQ-KH`);
    const lastSeq = patientCounter.last_seq || 0;
    const cutoffSeq = lastSeq - PATIENTS_ADDED;
    console.log(`  patient series: last_seq=${lastSeq}, cutoff=${cutoffSeq} (removing seq > cutoff)`);

    const patients = await allDocs(db.dbPatients);
    const patientsToDelete = patients.filter((p) => { const seq = parsePatientSeq(p.patient_id); return seq !== null && seq > cutoffSeq; });
    console.log(`  patients matched for deletion: ${patientsToDelete.length} (expected ~${PATIENTS_ADDED})`);

    // 2) Transactions: cut back the last TXNS_ADDED by receipt ref number.
    const refCounter = await db.dbTransactionsRef.get("id_counter");
    const lastRef = refCounter.last_transaction_ref || 0;
    const cutoffRef = lastRef - TXNS_ADDED;
    console.log(`  transaction ref: last_ref=${lastRef}, cutoff=${cutoffRef} (removing ref > cutoff)`);

    const txns = await allDocs(db.dbTransactions);
    const txnsToDelete = txns.filter((t) => { const ref = refOf(t.orderNumber); return ref !== null && ref > cutoffRef; });
    console.log(`  transactions matched for deletion: ${txnsToDelete.length} (expected ~${TXNS_ADDED})`);
    const deletedTxIds = new Set(txnsToDelete.map((t) => t._id));
    const deletedOrderIds = new Set([...deletedTxIds].map((id) => `lms:order:${id}`));

    // 3) LM side: orders for those transactions, their samples, and the order.created/etc event log.
    const lmDocs = await allDocs(db.dbLabTests);
    const ordersToDelete = lmDocs.filter((d) => d.type === "lms_order" && deletedOrderIds.has(d._id));
    const samplesToDelete = lmDocs.filter((d) => d.type === "lms_sample" && deletedOrderIds.has(d.orderId));
    const eventsToDelete = lmDocs.filter((d) => d.type === "lms_event" && deletedOrderIds.has(d.orderId));
    // The one audit-trail entry from manually registering a sample during the test (sample.register by
    // the test technician) — matched by actor, not swept broadly (the LM audit trail is append-only by design).
    const auditToDelete = lmDocs.filter((d) => d.type === "lms_audit" && d.actor && d.actor.name === "Lab Technician (Stress Test)");
    console.log(`  LM orders: ${ordersToDelete.length}, samples: ${samplesToDelete.length}, events: ${eventsToDelete.length}, audit entries: ${auditToDelete.length}`);

    // 4) The test staff account.
    const staff = await allDocs(db.dbStaff);
    const testStaff = staff.filter((s) => s.username === "labtech_stress");
    console.log(`  test staff accounts: ${testStaff.length}`);

    if (DRY_RUN) {
      console.log("\n[DRY RUN] Nothing deleted. Re-run without --dry-run to apply.\n");
      process.exit(0);
    }

    const del = (doc) => ({ ...doc, _deleted: true });
    const flushDel = async (pouch, docs, label) => {
      if (!docs.length) return;
      for (let i = 0; i < docs.length; i += 2000) {
        const batch = docs.slice(i, i + 2000).map(del);
        await pouch.bulkDocs(batch);
      }
      console.log(`  deleted ${docs.length} ${label}`);
    };

    await flushDel(db.dbPatients, patientsToDelete, "patients");
    await flushDel(db.dbTransactions, txnsToDelete, "transactions");
    await flushDel(db.dbLabTests, [...ordersToDelete, ...samplesToDelete, ...eventsToDelete, ...auditToDelete], "LM documents (orders/samples/events/audit)");
    await flushDel(db.dbStaff, testStaff, "test staff account(s)");

    // 5) Roll the counters back so the next real patient/transaction continues the original sequence.
    await db.dbPatientsId.put({ ...patientCounter, last_seq: cutoffSeq });
    await db.dbTransactionsRef.put({ ...refCounter, last_transaction_ref: cutoffRef });
    console.log(`  counters rolled back: patients -> ${cutoffSeq}, transactions -> ${cutoffRef}`);

    // 6) Environment override: it did not exist before this session — remove it.
    if (fs.existsSync(envConfig.FILE)) {
      fs.unlinkSync(envConfig.FILE);
      console.log(`  removed environment override (${envConfig.FILE}) — back to whatever .env/HMS_ENV says`);
    }

    console.log("\n=== REVERT OK — stress-test data removed, pre-existing local data untouched. ===\n");
    process.exit(0);
  } catch (e) {
    console.error("REVERT FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
  }
})();
