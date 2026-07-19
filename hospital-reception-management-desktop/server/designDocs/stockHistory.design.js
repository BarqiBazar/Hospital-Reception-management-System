const stockHistoryDesignDoc = {
    _id: "_design/stockHistory",
    views: {
        // Get all stock history for admin or staff
        byAdminOrStaff: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history') {
                    if (doc.admin) {
                        emit(doc.admin, doc);
                    } else if (doc.createdBy) {
                        emit(doc.createdBy, doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by user/admin ID and history ID
        byUserIdAndId: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history') {
                    if (doc.admin && doc._id) {
                        emit([doc.admin, doc._id], doc);
                    } else if (doc.createdBy && doc._id) {
                        emit([doc.createdBy, doc._id], doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by stock_id (to see all changes for a specific stock item)
        byStockId: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history' && doc.stock_id) {
                    var key = doc.admin || doc.createdBy;
                    if (key) {
                        emit([key, doc.stock_id], doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by user/admin and stock_id
        byUserIdAndStockId: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history' && doc.stock_id) {
                    if (doc.admin) {
                        emit([doc.admin, doc.stock_id], doc);
                    } else if (doc.createdBy) {
                        emit([doc.createdBy, doc.stock_id], doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by date range
        byDateRange: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history' && doc.createdAt) {
                    var key = doc.admin || doc.createdBy;
                    if (key) {
                        emit([key, doc.createdAt], doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by action type (CREATE, UPDATE, DELETE, etc.)
        byActionType: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history' && doc.action) {
                    var key = doc.admin || doc.createdBy;
                    if (key) {
                        emit([key, doc.action], doc);
                    }
                }
            }.toString(),
        },

        // Get stock history by product name (for search)
        byProductName: {
            map: function (doc) {
                if (!doc._deleted && doc.type === 'stock_history' && doc.stock_snapshot && doc.stock_snapshot.product && doc.stock_snapshot.product.name) {
                    var key = doc.admin || doc.createdBy;
                    if (key) {
                        emit([key, doc.stock_snapshot.product.name.toLowerCase()], doc);
                    }
                }
            }.toString(),
        }
    },
};

module.exports = {
    stockHistoryDesignDoc,
};