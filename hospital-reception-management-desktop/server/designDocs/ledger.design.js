// Per-employee cash ledger views. `byStaff` makes one employee's entries a small indexed key-range
// (instead of scanning the whole ledger); `balanceByStaff` is a reduce for fast per-staff totals.
const ledgerDesignDoc = {
  _id: "_design/ledger",
  views: {
    byStaff: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "ledgerEntry" && doc.adminId && doc.staffId) {
          emit([doc.adminId, doc.staffId, doc.createdAt || doc.date || ""], doc);
        }
      }.toString(),
    },
    balanceByStaff: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "ledgerEntry" && doc.adminId && doc.staffId) {
          emit([doc.adminId, doc.staffId], Number(doc.delta) || 0);
        }
      }.toString(),
      reduce: "_sum",
    },
  },
};

module.exports = { ledgerDesignDoc };
