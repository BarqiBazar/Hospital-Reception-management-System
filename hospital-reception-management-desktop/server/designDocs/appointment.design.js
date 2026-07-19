const appointmentDesignDoc = {
  _id: "_design/appointments",
  views: {
    byDate: {
      map: function (doc) {
        if (!doc._deleted && doc.appointmentDate && doc.appointmentStatus === "booked") {
          const appointmentDate = doc.appointmentDate.split("T")[0]; // Extract YYYY-MM-DD
          if (doc.admin) {
            emit([doc.admin, appointmentDate], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, appointmentDate], doc);
          }
        }
      }.toString(),
    },    
    byGapAndStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.appointmentGapSetting && doc.appointmentStatus === "booked") {
          if (doc.admin) {
            emit([doc.admin, doc.appointmentGapSetting, doc.appointmentStatus], null);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.appointmentGapSetting, doc.appointmentStatus], null);
          }
        }
      }.toString(),
    },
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
    byUserIdAndPatientId: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.admin && doc.appointmentStatus === "completed") {
            emit([doc.admin, doc.patient_id], doc);
          } else if (doc.createdBy && doc.appointmentStatus === "completed") {
            emit([doc.createdBy, doc.patient_id], doc);
          }
        }
      }.toString(),
    },
  },
};

module.exports = { appointmentDesignDoc };