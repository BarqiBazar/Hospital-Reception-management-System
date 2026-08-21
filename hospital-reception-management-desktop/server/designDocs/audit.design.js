// _design/audit — append-only financial/administrative audit trail
const auditDesignDoc = {
  _id: "_design/audit",
  views: {
    // All audit entries for a tenant, in time order (full ISO key supports precise range scans).
    byAdminAndDate: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "audit" && doc.adminId && doc.at) {
          emit([doc.adminId, doc.at], null);
        }
      }.toString(),
    },
    // Everything that ever happened to one record (e.g. a transaction: created→refunded→voided).
    byTarget: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "audit" && doc.adminId && doc.target && doc.target.id) {
          emit([doc.adminId, doc.target.id, doc.at || ""], null);
        }
      }.toString(),
    },
  },
};

module.exports = { auditDesignDoc };
