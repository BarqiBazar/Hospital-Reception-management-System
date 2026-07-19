const patientIdDesignDoc = {
    _id: "_design/patient_id",
    views: {
      latestPatientId: {
        map: function (doc) {
          if (doc._id === 'id_counter' && !doc._deleted) {
            emit(doc._id, doc.last_patient_id);
          }
        }.toString(),
      },
    },
  };
  
  module.exports = {
    patientIdDesignDoc,
  };
  