// _design/collections — money received AFTER billing (see utils/balance), indexed by the date it was received.
//
// A separate design document: adding it never rebuilds the transaction indexes. Voided and deleted visits are left out of
// the index itself, so cancelling a visit removes every payment of it from the reports.
const collectionsDesignDoc = {
  _id: "_design/collections",
  views: {
    byDate: {
      map: function (doc) {
        if (doc._deleted || !doc.category || !doc.collections || !doc.collections.length) return;
        var status = (doc.status || "").toLowerCase();
        if (status === "void" || status === "delete") return;
        var owner = doc.adminId || doc.admin;
        if (!owner) return;
        var tests = (doc.fee && doc.fee.tests) || [];
        var names = [];
        for (var t = 0; t < tests.length; t++) names.push((tests[t] && tests[t].name) || "");
        for (var i = 0; i < doc.collections.length; i++) {
          var c = doc.collections[i];
          if (!c || !c.receivedAt) continue;
          emit([owner, c.receivedAt], {
            id: c.id, transactionId: doc._id, receiptNumber: doc.receiptNumber || doc.orderNumber || "",
            amount: c.amount, method: c.method, receivedAt: c.receivedAt, receivedBy: c.receivedBy || null,
            category: doc.category, opd: doc.opd || null, doctor: doc.doctor || null,
            visitAt: doc.createdAt || null, patient_name: doc.patient_name || "", patient_ref: doc.patient_ref || "",
            patient_phone: doc.patient_phone || "", testNames: names,
          });
        }
      }.toString(),
    },
  },
};

module.exports = { collectionsDesignDoc };
