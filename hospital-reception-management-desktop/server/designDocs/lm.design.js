// _design/lms - views over the LM documents that live in the `labtests` database.
// Every map function first requires the `lms:` id prefix and an `lms_` type, so legacy labtests documents
// (and anything else) are ignored. Added to the labtests database only; HMS views on that database are untouched.
const lmDesignDoc = {
  _id: "_design/lms",
  views: {
    // Newest-first listing of any LM document type for one hospital: [hospitalId, type, lmsCreatedAt].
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
    // Orders of ONE creating HMS account (receptionist / Super Admin), newest first: [hospitalId, orderedBy.accountId, orderedAt].
    // Drives "each receptionist sees the reports of their own orders" without scanning the whole hospital.
    ordersByCreator: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId &&
            doc.orderedBy && doc.orderedBy.accountId) {
          emit([doc.hospitalId, String(doc.orderedBy.accountId), doc.orderedAt || doc.lmsCreatedAt || ""], null);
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
    // Append-only LM audit trail in time order: [hospitalId, at].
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
            (doc.type === "lms_category" || doc.type === "lms_sample_type" || doc.type === "lms_rejection_reason" || doc.type === "lms_technician" || doc.type === "lms_pathologist" || doc.type === "lms_template" || doc.type === "lms_test" || doc.type === "lms_attribute")) {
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
    // Samples by the technician who performed them, for "can this Technician be deleted?": [hospitalId, performedBy.code].
    samplesByTechnician: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.performedBy && doc.performedBy.code) {
          emit([doc.hospitalId, doc.performedBy.code], null);
        }
      }.toString(),
    },
    // Samples by sample type, for "can this Sample type be deleted?": [hospitalId, sampleTypeCode].
    samplesBySampleType: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.sampleTypeCode) {
          emit([doc.hospitalId, doc.sampleTypeCode], null);
        }
      }.toString(),
    },
    // Rejected samples by rejection reason, for "can this Rejection reason be deleted?": [hospitalId, rejection.reasonCode].
    samplesByRejectionReason: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_sample" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.rejection && doc.rejection.reasonCode) {
          emit([doc.hospitalId, doc.rejection.reasonCode], null);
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
    // TOKEN SEARCH: HMS tokens are monthly serials per desk, so a token is only identified by desk + month + number.
    // [hospitalId, deskId, YYYY-MM (UTC creation month), tokenNumber]. Orders created before the desk fields existed
    // fall back to their OPD id, then to "default" (the same fallback HMS uses for its token counter).
    ordersByToken: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId &&
            doc.hmsTokenNumber !== null && doc.hmsTokenNumber !== undefined && typeof doc.orderedAt === "string" && doc.orderedAt.length >= 7) {
          emit([doc.hospitalId, String(doc.deskId || doc.opdId || "default"), doc.orderedAt.slice(0, 7), String(doc.hmsTokenNumber)], null);
        }
      }.toString(),
    },
    // Desks seen on orders, for the token search: [hospitalId, deskId, deskName] with a count (group_level 3).
    ordersByDesk: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_order" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId) {
          emit([doc.hospitalId, String(doc.deskId || doc.opdId || "default"), String(doc.deskName || "")], 1);
        }
      }.toString(),
      reduce: "_count",
    },
    // Result heads of one order: [hospitalId, orderId, lineNo].
    resultsByOrder: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_result" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.orderId) {
          emit([doc.hospitalId, doc.orderId, doc.lineNo], null);
        }
      }.toString(),
    },
    // Result heads by status, for the report worklist: [hospitalId, status, lmsUpdatedAt].
    resultsByStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_result" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.status) {
          emit([doc.hospitalId, doc.status, doc.lmsUpdatedAt || doc.lmsCreatedAt || ""], null);
        }
      }.toString(),
    },
    // Report heads of one order: [hospitalId, orderId, lineNo].
    reportsByOrder: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_report" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.orderId) {
          emit([doc.hospitalId, doc.orderId, doc.lineNo], null);
        }
      }.toString(),
    },
    // Report heads by last change, newest first when read descending: [hospitalId, lmsUpdatedAt].
    reportsByTime: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_report" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId) {
          emit([doc.hospitalId, doc.lmsUpdatedAt || doc.lmsCreatedAt || ""], null);
        }
      }.toString(),
    },
    // Report heads/history that name a Pathologist, for "can this Pathologist be deleted?": [hospitalId, pathologist.code]. Checks both
    // the current approval and any earlier one kept in `history` (a correction's new approval supersedes the old one into history).
    reportsByPathologist: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_report" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId) {
          var seen = {};
          var mark = function (a) { if (a && a.pathologist && a.pathologist.code) seen[a.pathologist.code] = true; };
          mark(doc.approval);
          if (Array.isArray(doc.history)) doc.history.forEach(function (h) { mark(h.approval); });
          Object.keys(seen).forEach(function (code) { emit([doc.hospitalId, code], null); });
        }
      }.toString(),
    },
    // Recovery journal (background failure handling): [hospitalId, status, due time]. `retry_pending` is keyed by its
    // next retry time, every other status by its last change.
    opsByStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "lms_operation" && typeof doc._id === "string" && doc._id.indexOf("lms:") === 0 && doc.hospitalId && doc.status) {
          emit([doc.hospitalId, doc.status, (doc.status === "retry_pending" && doc.nextRetryAt) || doc.lmsUpdatedAt || ""], null);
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

module.exports = { lmDesignDoc };
