// _design/refunds
const refundDesignDoc = {
    _id: "_design/refunds",
    views: {
        // list by admin/staff partition
        byAdminOrStaff: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'refund') {
                    if (doc.adminId) emit(doc.adminId, doc);
                    else if (doc.admin) emit(doc.admin, doc);
                    else if (doc.createdBy) emit(doc.createdBy, doc);
                }
            }.toString(),
        },

        // list by admin/staff and date (ISO day granularity or full ISO for range scans)
        byAdminAndDate: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'refund' && doc.createdAt) {
                    var key = doc.adminId || doc.admin || doc.createdBy;
                    if (key) {
                        // emit full ISO to support precise range
                        emit([key, doc.createdAt], null);
                    }
                }
            }.toString(),
        },

        // all refunds issued against a specific transaction
        byAdminAndTransaction: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'refund' && doc.transactionId) {
                    var key = doc.adminId || doc.admin || doc.createdBy;
                    if (key) emit([key, doc.transactionId], doc);
                }
            }.toString(),
        },

        // single refund lookup
        byAdminAndRefundId: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'refund' && doc.refundId) {
                    var key = doc.adminId || doc.admin || doc.createdBy;
                    if (key) emit([key, doc.refundId], doc);
                }
            }.toString(),
        },
    },
};

module.exports = { refundDesignDoc };
