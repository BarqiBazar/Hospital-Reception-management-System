const expenseDesignDoc = {
    _id: "_design/expenses",
    views: {
      byAdminOrStaff: {
        map: function (doc) {
          if (!doc._deleted) {
            if (doc.admin) {
              emit(doc.admin, doc);
            } else if (doc.createdBy) {
              emit(doc.createdBy, doc);
            }
          }
        }.toString(),
      },
      byUserIdAndId: {
        map: function (doc) {
          if (!doc._deleted) {
            if (doc.admin) {
              emit([doc.admin, doc._id], doc);
            } else if (doc.createdBy) {
              emit([doc.createdBy, doc._id], doc);
            }
          }
        }.toString(),
      },
      byDateRange: {
        map: function (doc) {
          if (!doc._deleted && doc.createdAt) {
            const date = new Date(doc.createdAt).toISOString().split("T")[0];
            if (doc.admin) {
              emit([doc.admin, date], doc.amount);
            } else if (doc.createdBy) {
              emit([doc.createdBy, date], doc.amount);
            }
          }
        }.toString(),
        reduce: "_sum"
      }
    },
  };
  module.exports = {
    expenseDesignDoc,
  };
  