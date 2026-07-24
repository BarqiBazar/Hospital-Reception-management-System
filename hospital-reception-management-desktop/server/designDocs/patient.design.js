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
      // Ordered by patient_id (zero-padded P-######, so string order == numeric order) for DB-side
      // paginated listing. Value is null → use include_docs on the page query (no doc duplication).
      byPatientRef: {
        map: function (doc) {
          if (!doc._deleted && doc.patient_id) {
            var owner = doc.admin || doc.createdBy;
            if (owner) emit([owner, doc.patient_id], null);
          }
        }.toString(),
      },
    },
  };
  module.exports = {
    patientDesignDoc,
  };
  