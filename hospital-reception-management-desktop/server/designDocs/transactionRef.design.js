const transactionRefDesignDoc = {
    _id: "_design/transaction_ref",
    views: {
        latestTransactionRef: {
            map: function (doc) {
                if (doc._id === 'id_counter' && !doc._deleted) {
                    emit(doc._id, doc.last_transaction_ref);
                }
            }.toString(),
        },
    },
};

module.exports = {
    transactionRefDesignDoc,
};