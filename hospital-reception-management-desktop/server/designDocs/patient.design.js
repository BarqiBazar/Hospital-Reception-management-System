const patientDesignDoc = {
    _id: "_design/patients",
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
      byUserIdAndPhoneNumber: {
        map: function (doc) {
          if (!doc._deleted) {
            if (doc.admin) {
              emit([doc.admin, doc.phone], doc);
            } else if (doc.createdBy) {
              emit([doc.createdBy, doc.phone], doc);
            }
          }
        }.toString(),
      },
    },
  };
  module.exports = {
    patientDesignDoc,
  };
  