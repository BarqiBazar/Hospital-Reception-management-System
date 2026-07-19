/**
 * One-time script to denormalize patient objects into appointments.
 * It will copy the full patient document to each appointment (under the `patient` field).
 * Safe to run multiple times.
 */

const path = require("path");
const os = require("os");
const pouchDB = require("pouchdb");
const fs = require("fs");

// --- Use the same appDataPath logic as your backend ---
let appDataPath;
if (process.platform === "win32") {
    appDataPath = path.join(process.env.APPDATA, "clinic-management-system", "server", "databases");
} else {
    const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    appDataPath = path.join(xdgDataHome, "clinic-management-system", "server", "databases");
}

// Paths to your DBs
const appointmentsPath = path.join(appDataPath, "appointments");
const patientsPath = path.join(appDataPath, "patients");

if (!fs.existsSync(appointmentsPath) || !fs.existsSync(patientsPath)) {
    console.error("Appointments or Patients database not found! Please check the paths.");
    process.exit(1);
}

const dbAppointments = new pouchDB(appointmentsPath);
const dbPatients = new pouchDB(patientsPath);

async function denormalizePatientInAppointments() {
    try {
        let skip = 0;
        const BATCH_SIZE = 500;
        let hasMore = true;
        let totalUpdated = 0, totalSkipped = 0, totalFailed = 0;

        while (hasMore) {
            const batch = await dbAppointments.allDocs({
                include_docs: true,
                skip,
                limit: BATCH_SIZE,
            });

            if (batch.rows.length === 0) break;
            skip += batch.rows.length;

            // Gather all unique patient_ids in this batch
            const patientIds = [
                ...new Set(batch.rows.map(row => row.doc.patient_id).filter(Boolean))
            ];

            // Bulk-fetch all patient docs in this batch
            const patientsMap = {};
            if (patientIds.length > 0) {
                const patientBatch = await dbPatients.allDocs({
                    keys: patientIds,
                    include_docs: true,
                });
                for (const row of patientBatch.rows) {
                    if (row.doc) {
                        patientsMap[row.doc._id] = row.doc;
                    }
                }
            }

            // Prepare appointment docs for update
            const appointmentsToUpdate = [];
            for (const row of batch.rows) {
                const appt = row.doc;
                if (!appt || appt._deleted || !appt.patient_id) {
                    totalSkipped++;
                    continue;
                }
                const patientDoc = patientsMap[appt.patient_id];
                if (!patientDoc) {
                    console.warn(`Patient not found for appointment ${appt._id}, skipping.`);
                    totalSkipped++;
                    continue;
                }
                // Only update if missing or different (compare patient._id or full object)
                if (
                    !appt.patient ||
                    appt.patient._id !== patientDoc._id ||
                    JSON.stringify(appt.patient) !== JSON.stringify(patientDoc)
                ) {
                    appt.patient = { ...patientDoc };
                    appointmentsToUpdate.push(appt);
                } else {
                    totalSkipped++;
                }
            }

            // Bulk update this batch
            if (appointmentsToUpdate.length > 0) {
                try {
                    const updateResult = await dbAppointments.bulkDocs(appointmentsToUpdate);
                    const errors = updateResult.filter(res => res.error);
                    totalUpdated += (appointmentsToUpdate.length - errors.length);
                    totalFailed += errors.length;
                    if (errors.length > 0) {
                        errors.forEach(err =>
                            console.error(`Failed to update appointment ${err.id}: ${err.reason}`)
                        );
                    }
                } catch (err) {
                    totalFailed += appointmentsToUpdate.length;
                    console.error("Bulk update failed:", err);
                }
            }
            hasMore = batch.rows.length === BATCH_SIZE;
        }

        console.log("---------- SUMMARY ----------");
        console.log(`Updated: ${totalUpdated}`);
        console.log(`Skipped (up-to-date or missing patient): ${totalSkipped}`);
        console.log(`Failed: ${totalFailed}`);
        console.log("---------- DONE ----------");
    } catch (err) {
        console.error("Major error during patient denormalization:", err);
    }
}

// Run the script
denormalizePatientInAppointments();
