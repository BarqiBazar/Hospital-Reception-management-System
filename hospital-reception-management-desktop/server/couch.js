require('dotenv').config();
const COUCH_DB_URI = process.env.COUCH_DB_URI;
const nano = require('nano')(COUCH_DB_URI);
// HRMS databases are namespaced with this prefix so a shared CouchDB can host HRMS
// alongside the clinic app without collision. Must match DB_PREFIX in db/config.js.
const DB_PREFIX = 'hrms_';
// List of databases to create (base names; the prefix is applied below)
const baseDatabases = [
    'staff',
    'admin',
    'appointments',
    // Inventory-surface DBs (categories/distributors/procedures/disease) removed in Phase 1.
    // products/stock/stockHistory/refund/refundRef remain as plumbing for the not-yet-rewritten
    // transaction/appointment/reports controllers; they are removed when those are rewritten (Phase 4/5).
    'products',
    'stock',
    'stock_history',
    'patients',
    'patients_id',
    'transactions',
    'transactions_ref',
    'settings',
    'expenses',
    'expensecategories',
    'refund',
    'refund_ref',
    'doctor',
    // Government-hospital configuration DBs (Phase 3): departments, billing categories, lab test catalog.
    'opds',
    'visitcategories',
    'labtests',
    // Laboratory shared configuration (tests, categories, result templates; no patient data).
    'labconfig',
    // Laboratory report PDFs (attachments), mirrored from lms-files.
    'labfiles',
    // Location hierarchy reference data (Phase 4): District -> Tehsil -> Union Council -> Village.
    'locations',
    // Saved daily cash closings (accountant day-end reconciliation).
    'closings',
];

// Apply the HRMS namespace prefix to every database name.
const databases = baseDatabases.map((name) => `${DB_PREFIX}${name}`);

// Function to create databases
async function createDatabases() {
    try {
        const existingDbs = await nano.db.list();
        for (const db of databases) {
            if (!existingDbs.includes(db)) {
                await nano.db.create(db);
                console.log(`Database '${db}' created.`);
            } else {
                console.log(`Database '${db}' already exists.`);
            }
        }
        console.log('All databases are set up.');
    } catch (error) {
        console.error('Error creating databases:', error.message);
    }
}

// Run the function
createDatabases();