const stockDesignDoc = {
    _id: "_design/stock",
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
                    if (doc.admin && doc._id) {
                        emit([doc.admin, doc._id], doc);
                    } else if (doc.createdBy && doc._id) {
                        emit([doc.createdBy, doc._id], doc);
                    }
                }
            }.toString(),
        },

        byUserIdAndProductId: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc.product_id) {
                        emit([doc.admin, doc.product_id], doc);
                    } else if (doc.createdBy && doc.product_id) {
                        emit([doc.createdBy, doc.product_id], doc);
                    }
                }
            }.toString(),
        },

        byUserIdAndBatchNumber: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc.batchNumber) {
                        emit([doc.admin, doc.batchNumber], null);
                    } else if (doc.createdBy && doc.batchNumber) {
                        emit([doc.createdBy, doc.batchNumber], null);
                    }
                }
            }.toString(),
        },

        byUserIdAndBarcode: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc.barcode) {
                        emit([doc.admin, doc.barcode], null);
                    } else if (doc.createdBy && doc.barcode) {
                        emit([doc.createdBy, doc.barcode], null);
                    }
                }
            }.toString(),
        },

        byUserIdAndQrCode: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc.qrCode) {
                        emit([doc.admin, doc.qrCode], null);
                    } else if (doc.createdBy && doc.qrCode) {
                        emit([doc.createdBy, doc.qrCode], null);
                    }
                }
            }.toString(),
        },

        byUserIdAndDistributorId: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc.distributor_id) {
                        emit([doc.admin, doc.distributor_id], doc);
                    } else if (doc.createdBy && doc.distributor_id) {
                        emit([doc.createdBy, doc.distributor_id], doc);
                    }
                }
            }.toString(),
        },

        byUserIdStockIdAndBatch: {
            map: function (doc) {
                if (!doc._deleted) {
                    if (doc.admin && doc._id && doc.batchNumber) {
                        emit([doc.admin, doc._id, doc.batchNumber], doc);
                    } else if (doc.createdBy && doc._id && doc.batchNumber) {
                        emit([doc.createdBy, doc._id, doc.batchNumber], doc);
                    }
                }
            }.toString(),
        },

        lowStockByUserIdAndDistributorId: {
            map: function (doc) {
                if (!doc._deleted && doc.totalStock > 0 && doc.totalStock <= doc.stockWarning) {
                    if (doc.admin && doc.distributor_id) {
                        emit([doc.admin, doc.distributor_id], doc);
                    } else if (doc.createdBy && doc.distributor_id) {
                        emit([doc.createdBy, doc.distributor_id], doc);
                    }
                }
            }.toString(),
        },

        lowStockByUserId: {
            map: function (doc) {
                if (!doc._deleted && doc.totalStock > 0 && doc.totalStock <= doc.stockWarning) {
                    if (doc.admin && doc.distributor_id) {
                        emit(doc.admin, doc);
                    } else if (doc.createdBy && doc.distributor_id) {
                        emit(doc.createdBy, doc);
                    }
                }
            }.toString(),
        },

        outOfStockProducts: {
            map: function (doc) {
                if (!doc._deleted && doc.totalStock == 0 && doc.product_id) {
                    if (doc.admin) {
                        emit([doc.admin, doc.product_id], null);
                    } else if (doc.createdBy) {
                        emit([doc.createdBy, doc.product_id], null);
                    }
                }
            }.toString(),
            reduce: "_count",
        },

        byUserIdAndExpiryDate: {
            map: function (doc) {
                if (!doc._deleted && doc.totalStock > 0) {
                    if (doc.admin && doc.expiryDate) {
                        emit([doc.admin, doc.expiryDate], doc);
                    } else if (doc.createdBy && doc.expiryDate) {
                        emit([doc.createdBy, doc.expiryDate], doc);
                    }
                }
            }.toString(),
        },
    },
};

module.exports = {
    stockDesignDoc,
};
