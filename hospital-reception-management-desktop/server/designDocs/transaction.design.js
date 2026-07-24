const transactionDesignDoc = {
  _id: "_design/transactions",
  views: {
    byAdminOrStaff: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId) {
          emit(doc.adminId, doc);
        }
      }.toString(),
    },
    byUserIdAndId: {
      map: function (doc) {
        if (!doc._deleted) {
          const adminKey = doc.admin || doc.adminId;
          const creatorKey = doc.createdBy;
          const id = doc._id;

          // Allow lookup by admin OR creator
          if (adminKey) emit([adminKey, id], doc);
          if (creatorKey) emit([creatorKey, id], doc);
        }
      }.toString(),
    },
    byUserIdAndPendingStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.status === "pending") {
          if (doc.admin) {
            emit(doc.admin, doc);
          } else if (doc.createdBy) {
            emit(doc.createdBy, doc);
          }
        }
      }.toString(),
    },
    byUserIdAndOrderNumberAndPendingStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.status === "pending") {
          if (doc.admin) {
            emit([doc.admin, doc.orderNumber], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.orderNumber], doc);
          }
        }
      }.toString(),
    },
    byUserIdAndRefNo: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.admin) {
            emit([doc.admin, doc.refNo], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.refNo], doc);
          }
        }
      }.toString(),
    },
    byCustomer: {
      map: function (doc) {
        if (!doc._deleted && doc.customer) {
          if (doc.admin) {
            emit([doc.admin, doc.customer, doc._id], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.customer, doc._id], doc);
          }
        }
      }.toString(),
    },
    byDateRange: {
      map: function (doc) {
        if (!doc._deleted && doc.createdAt) {
          const date = new Date(doc.createdAt).toISOString().split("T")[0];
          if (doc.admin) {
            emit([doc.admin, date], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, date], doc);
          }
        }
      }.toString(),
    },
    // Scale-friendly ledger + queue view. Keyed by [adminId, createdAt] so a single PAGE can be
    // fetched DB-side (range + skip/limit, descending) and the total via the "_count" reduce —
    // instead of loading EVERY transaction into memory to sort/slice. The value is the full doc so
    // the ledger table, view dialog, receipt reprint and queue all keep working unchanged.
    listByDate: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.createdAt) {
          emit([doc.adminId, doc.createdAt], doc);
        }
      }.toString(),
      reduce: "_count",
    },
    // Patient visit history, DB-side. Keyed by [adminId, patient_ref, createdAt] so one patient's
    // whole history is a small key range instead of scanning every transaction.
    byPatient: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.patient_ref) {
          emit([doc.adminId, doc.patient_ref, doc.createdAt], doc);
        }
      }.toString(),
    },
    // Category-scoped by date. Keyed [adminId, category.code, createdAt] so a report for ONE category
    // (e.g. Emergency) reads only that category's key-range for the window — never all transactions.
    byCategoryDate: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.createdAt && doc.category && doc.category.code) {
          emit([doc.adminId, doc.category.code, doc.createdAt], doc);
        }
      }.toString(),
    },
  },
};

module.exports = {
  transactionDesignDoc,
};
