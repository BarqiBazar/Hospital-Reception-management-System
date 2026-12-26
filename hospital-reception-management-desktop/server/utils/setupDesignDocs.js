/**
 * @module Utils/SetupDesignDocs
 * @version 1.0.0
 * 
 * @description
 * This module defines a utility function `setupDesignDocs` that initializes and updates
 * design documents for multiple databases. Design documents are used to define views,
 * filters, and other query-related configurations in PouchDB/CouchDB.
 */

const {
  dbStaff,
  dbAppointments,
  dbProducts,
  dbPatients,
  dbPatientsId,
  dbSettings,
  dbTransactionsRef,
  dbTransactions,
  dbExpenses,
  dbExpenseCategories,
  dbAdmin,
  dbStock,
  dbStockHistory,
  dbRefund,
  dbRefundRef,
  dbDoctors,
  dbOpds,
  dbVisitCategories,
  dbLabTests,
  dbLabConfig,
  dbProcedures,
  dbLocations,
  dbLedger,
  dbClaims,
  dbAudit,
  dbAmbulance,
  dbPharmacy,
} = require("../db/config");

const { appointmentDesignDoc } = require("../designDocs/appointment.design");
const { expenseDesignDoc } = require("../designDocs/expense.design");
const { expensecategoryDesignDoc } = require("../designDocs/expensecategory.design");
const { productDesignDoc } = require("../designDocs/product.design");
const { patientDesignDoc } = require("../designDocs/patient.design");
const { patientIdDesignDoc } = require("../designDocs/patientId.design");
const { settingsDesignDoc } = require("../designDocs/settings.design");
const { staffDesignDoc } = require("../designDocs/staff.design");
const { transactionDesignDoc } = require("../designDocs/transaction.design");
const { transactionRefDesignDoc } = require("../designDocs/transactionRef.design");
const { adminDesignDoc } = require("../designDocs/admin.design");
const { stockDesignDoc } = require("../designDocs/stock.design");
const { stockHistoryDesignDoc } = require("../designDocs/stockHistory.design");
const { refundDesignDoc } = require("../designDocs/refund.design");
const { refundRefDesignDoc } = require("../designDocs/refundRef.design");
const { doctorDesignDoc } = require("../designDocs/doctor.design")
const { opdDesignDoc } = require("../designDocs/opd.design");
const { visitCategoryDesignDoc } = require("../designDocs/visitcategory.design");
const { labTestDesignDoc } = require("../designDocs/labtest.design");
const { lmDesignDoc } = require("../designDocs/lm.design");
const { procedureDesignDoc } = require("../designDocs/procedure.design");
const { locationDesignDoc } = require("../designDocs/location.design");
const { ledgerDesignDoc } = require("../designDocs/ledger.design");
const { claimDesignDoc } = require("../designDocs/claim.design");
const { auditDesignDoc } = require("../designDocs/audit.design");
const { collectionsDesignDoc } = require("../designDocs/collections.design");
const { ambulanceDesignDoc } = require("../designDocs/ambulance.design");
const { pharmacyDesignDoc } = require("../designDocs/pharmacy.design");
const { logInfo, logError } = require("./logger");

/**
 * Function to set up or update design documents for databases.
 * Design documents define views and other query-related configurations in CouchDB.
 * This function checks if the design document exists and updates it if there are changes.
 */
async function setupDesignDocs() {
  // List of databases and their corresponding design documents
  const designDocs = [
    { db: dbAdmin, doc: adminDesignDoc },
    { db: dbStaff, doc: staffDesignDoc },
    { db: dbAppointments, doc: appointmentDesignDoc },
    { db: dbProducts, doc: productDesignDoc },
    { db: dbPatients, doc: patientDesignDoc },
    { db: dbPatientsId, doc: patientIdDesignDoc },
    { db: dbSettings, doc: settingsDesignDoc },
    { db: dbTransactions, doc: transactionDesignDoc },
    { db: dbTransactions, doc: collectionsDesignDoc },   // money received after billing (lab balances), by date received
    { db: dbTransactionsRef, doc: transactionRefDesignDoc },
    { db: dbExpenses, doc: expenseDesignDoc },
    { db: dbExpenseCategories, doc: expensecategoryDesignDoc },
    { db: dbStock, doc: stockDesignDoc },
    { db: dbStockHistory, doc: stockHistoryDesignDoc },
    { db: dbRefund, doc: refundDesignDoc },
    { db: dbRefundRef, doc: refundRefDesignDoc },
    { db: dbDoctors, doc: doctorDesignDoc },
    { db: dbOpds, doc: opdDesignDoc },
    { db: dbVisitCategories, doc: visitCategoryDesignDoc },
    { db: dbLabTests, doc: labTestDesignDoc },
    { db: dbLabConfig, doc: lmDesignDoc },   // shared laboratory configuration (replicated): needs the configByType view
    { db: dbLabTests, doc: lmDesignDoc },    // Laboratory module views (additive; documents `lms:*` only)
    { db: dbProcedures, doc: procedureDesignDoc },
    { db: dbLocations, doc: locationDesignDoc },
    { db: dbLedger, doc: ledgerDesignDoc },
    { db: dbClaims, doc: claimDesignDoc },
    { db: dbAudit, doc: auditDesignDoc },
    { db: dbAmbulance, doc: ambulanceDesignDoc },
    { db: dbPharmacy, doc: pharmacyDesignDoc },
  ];

  // Process each database and its corresponding design document
  for (const { db, doc } of designDocs) {
    try {
      const existingDesignDoc = await db?.get(doc?._id); // Fetch the existing design document
      if (JSON.stringify(existingDesignDoc?.views) !== JSON.stringify(doc.views)) {
        // Update if views have changed
        doc._rev = existingDesignDoc?._rev; // Preserve the revision ID
        await db?.put(doc);
        logInfo(`${doc._id} updated.`);
      }
    } catch (err) {
      if (err.status === 404) {
        // Create the design document if it doesn't exist
        await db.put(doc);
        logInfo(`${doc._id} created.`);
      } else {
        // Log and handle errors
        logError(`Error setting up ${doc?._id}:`, err);
        console.error(`Error setting up ${doc?._id}:`, err);
      }
    }
  }
}

module.exports = {
  setupDesignDocs,
};
