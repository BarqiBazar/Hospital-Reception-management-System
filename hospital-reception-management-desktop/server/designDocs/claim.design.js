// Card-scheme claim views.
//
// The accountant works this ledger by STATUS ("what is still unsubmitted?", "who is owed a refund?"),
// so that is the primary index; `byDate` backs the date-ranged lists and reports, `byPatient` answers
// "what does this patient have outstanding?" at the desk, `byBatch` reopens one submission, and
// `byTransaction` is what makes claim creation idempotent and lets a voided visit find its claim.
const claimDesignDoc = {
  _id: "_design/claims",
  views: {
    byStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId) {
          emit([doc.adminId, doc.status || "pending", doc.createdAt || ""], null);
        }
      }.toString(),
    },
    byDate: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId) {
          emit([doc.adminId, doc.visitDate || (doc.createdAt || "").slice(0, 10)], null);
        }
      }.toString(),
    },
    byPatient: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId && doc.patient && doc.patient.patient_id) {
          emit([doc.adminId, doc.patient.patient_id, doc.createdAt || ""], null);
        }
      }.toString(),
    },
    // Refunds by the day the CASH LEFT THE DRAWER — not the day of the visit, which can be months
    // earlier. This is what makes a refund reconcilable against the day it was actually paid out.
    refundsByDate: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId && doc.status === "refunded" && doc.refund && doc.refund.paidAt) {
          emit([doc.adminId, String(doc.refund.paidAt).slice(0, 10)], Number(doc.refund.amount) || 0);
        }
      }.toString(),
    },
    byBatch: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId && doc.batch && doc.batch.ref) {
          emit([doc.adminId, doc.batch.ref, doc.createdAt || ""], null);
        }
      }.toString(),
    },
    byTransaction: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId && doc.transactionId) {
          emit([doc.adminId, doc.transactionId], null);
        }
      }.toString(),
    },
    // Outstanding money by status, for the summary tiles — a reduce, so the tiles never scan.
    totalsByStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "claim" && doc.adminId && doc.status !== "voided") {
          emit([doc.adminId, doc.status || "pending"], Number(doc.amount) || 0);
        }
      }.toString(),
      reduce: "_sum",
    },
  },
};

module.exports = { claimDesignDoc };
