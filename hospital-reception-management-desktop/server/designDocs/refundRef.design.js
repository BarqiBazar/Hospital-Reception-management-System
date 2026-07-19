// _design/refund_ref  — for sequential human-friendly refund numbers
const refundRefDesignDoc = {
    _id: "_design/refund_ref",
    views: {
        latestRefundRef: {
            map: function (doc) {
                if (doc._id === 'id_counter' && !doc._deleted) {
                    emit(doc._id, doc.last_refund_ref);
                }
            }.toString(),
        },
    },
};
module.exports = {
    refundRefDesignDoc
};
