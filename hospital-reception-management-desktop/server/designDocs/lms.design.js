// _design/lms - views over the LMS documents that live in the `labtests` database.
// Every map function first requires the `lms:` id prefix and an `lms_` type, so legacy labtests documents
// (and anything else) are ignored. Added to the labtests database only; HMS views on that database are untouched.
const lmsDesignDoc = {
  _id: "_design/lms",
  views: {
    // Newest-first listing of any LMS document type for one hospital: [hospitalId, type, lmsCreatedAt].
    byTypeAndTime: {
      map: function (doc) {
        if (!doc._deleted && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 &&
            typeof doc.type === "string" && doc.type.indexOf("lms_") === 0 && doc.hospitalId && doc.lmsCreatedAt) {
          emit([doc.hospitalId, doc.type, doc.lmsCreatedAt], null);
        }
      }.toString(),
    },
    // Orders by time, for the worklist: [hospitalId, orderedAt].
    ordersByTime: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId) {
          emit([doc.hospitalId, doc.orderedAt || doc.lmsCreatedAt || ""], null);
        }
      }.toString(),
    },
    // Exact lookup by the HMS order/receipt number: [hospitalId, hmsOrderNumber].
    ordersByOrderNumber: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.hmsOrderNumber) {
          emit([doc.hospitalId, String(doc.hmsOrderNumber)], null);
        }
      }.toString(),
    },
    // Exact lookup by the human patient id (P-######): [hospitalId, patientRef, orderedAt].
    ordersByPatientRef: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.patient && doc.patient.patientRef) {
          emit([doc.hospitalId, String(doc.patient.patientRef), doc.orderedAt || ""], null);
        }
      }.toString(),
    },
    // Append-only LMS audit trail in time order: [hospitalId, at].
    auditByTime: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_audit" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.at) {
          emit([doc.hospitalId, doc.at], null);
        }
      }.toString(),
    },
    // Laboratory configuration documents by type and code: [hospitalId, type, code].
    configByType: {
      map: function (doc) {
        if (!doc._deleted && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.code &&
            (doc.type === "lms_category" || doc.type === "lms_sample_type" || doc.type === "lms_rejection_reason" || doc.type === "lms_template" || doc.type === "lms_test")) {
          emit([doc.hospitalId, doc.type, doc.code], null);
        }
      }.toString(),
    },
    // Samples of one order, oldest first: [hospitalId, orderId, lmsCreatedAt].
    samplesByOrder: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.orderId) {
          emit([doc.hospitalId, doc.orderId, doc.lmsCreatedAt || ""], null);
        }
      }.toString(),
    },
    // Samples by status, newest first when read descending: [hospitalId, status, collectedAt].
    samplesByStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.status) {
          emit([doc.hospitalId, doc.status, doc.collectedAt || ""], null);
        }
      }.toString(),
    },
    // All samples by collection time: [hospitalId, collectedAt].
    samplesByTime: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId) {
          emit([doc.hospitalId, doc.collectedAt || ""], null);
        }
      }.toString(),
    },
    // Samples of one patient (human patient id): [hospitalId, patientRef, collectedAt].
    samplesByPatientRef: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.patient && doc.patient.patientRef) {
          emit([doc.hospitalId, String(doc.patient.patientRef), doc.collectedAt || ""], null);
        }
      }.toString(),
    },
    // Integration log (order sync outcomes, errors): [hospitalId, at].
    eventsByTime: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_event" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.at) {
          emit([doc.hospitalId, doc.at], null);
        }
      }.toString(),
    },
  },
};

module.exports = { lmsDesignDoc };
