const transactionDesignDoc = {
  _id: "_design/transactions",
  views: {
    byAdminOrStaff: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId) {
          emit(doc.adminId, doc);
        }
      }.toString(),
    },
    byUserIdAndId: {
      map: function (doc) {
        if (!doc._deleted) {
          const adminKey = doc.admin || doc.adminId;
          const creatorKey = doc.createdBy;
          const id = doc._id;

          // Allow lookup by admin OR creator
          if (adminKey) emit([adminKey, id], doc);
          if (creatorKey) emit([creatorKey, id], doc);
        }
      }.toString(),
    },
    byUserIdAndPendingStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.status === "pending") {
          if (doc.admin) {
            emit(doc.admin, doc);
          } else if (doc.createdBy) {
            emit(doc.createdBy, doc);
          }
        }
      }.toString(),
    },
    byUserIdAndOrderNumberAndPendingStatus: {
      map: function (doc) {
        if (!doc._deleted && doc.status === "pending") {
          if (doc.admin) {
            emit([doc.admin, doc.orderNumber], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.orderNumber], doc);
          }
        }
      }.toString(),
    },
    byUserIdAndRefNo: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.admin) {
            emit([doc.admin, doc.refNo], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.refNo], doc);
          }
        }
      }.toString(),
    },
    byCustomer: {
      map: function (doc) {
        if (!doc._deleted && doc.customer) {
          if (doc.admin) {
            emit([doc.admin, doc.customer, doc._id], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, doc.customer, doc._id], doc);
          }
        }
      }.toString(),
    },
    byDateRange: {
      map: function (doc) {
        if (!doc._deleted && doc.createdAt) {
          const date = new Date(doc.createdAt).toISOString().split("T")[0];
          if (doc.admin) {
            emit([doc.admin, date], doc);
          } else if (doc.createdBy) {
            emit([doc.createdBy, date], doc);
          }
        }
      }.toString(),
    },
    // Scale-friendly ledger + queue view. Keyed by [adminId, createdAt] so a single PAGE can be
    // fetched DB-side (range + skip/limit, descending) and the total via the "_count" reduce —
    // instead of loading EVERY transaction into memory to sort/slice. The value is the full doc so
    // the ledger table, view dialog, receipt reprint and queue all keep working unchanged.
    listByDate: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.createdAt) {
          emit([doc.adminId, doc.createdAt], doc);
        }
      }.toString(),
      reduce: "_count",
    },
    // Patient visit history, DB-side. Keyed by [adminId, patient_ref, createdAt] so one patient's
    // whole history is a small key range instead of scanning every transaction.
    byPatient: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.patient_ref) {
          emit([doc.adminId, doc.patient_ref, doc.createdAt], doc);
        }
      }.toString(),
    },
    // ONE light index covering every non-date way the ledger is narrowed, so each of those reads a
    // small key range instead of the whole table. Keyed [adminId, facet, createdAt] with a null value
    // (use include_docs on the page) — the facet prefix picks the sub-index:
    //
    //   "c:<userId>"      one staff member's own collections  — a receptionist's DEFAULT list, which
    //                     previously fell out of the fast path and loaded all 250k rows (~39s)
    //   "s:<status>"      the paid / void / deleted / refund tabs
    //   "h:1" | "h:0"     handed over vs pending (accountant reconciliation)
    //   "r:<ref>"         receipt no., order no. and token no. — exact-ish lookup for ledger search
    //
    // createdAt is the last key part, so any facet can be paged newest-first DB-side and can also be
    // bounded to a date window.
    facets: {
      map: function (doc) {
        if (doc._deleted || !doc.adminId || !doc.createdAt) return;
        var owner = doc.adminId;
        var at = doc.createdAt;
        var creator = doc.createdBy || (doc.createdByUser && doc.createdByUser._id);
        if (creator) emit([owner, "c:" + creator, at], null);
        emit([owner, "s:" + ((doc.status || "").toLowerCase() || "paid"), at], null);
        emit([owner, "h:" + (doc.handedOver ? "1" : "0"), at], null);
        var seen = {};
        var ref = function (raw) {
          if (raw === undefined || raw === null || raw === "") return;
          var s = ("" + raw).toLowerCase().trim();
          if (!s || seen["_" + s]) return;
          seen["_" + s] = 1;
          emit([owner, "r:" + s, at], null);
        };
        ref(doc.receiptNumber);
        ref(doc.orderNumber);
        ref(doc.tokenNumber);
      }.toString(),
      // Deliberately NO reduce: a `_count` reduce is re-traversed by the leveldb adapter on every call
      // (28s over 250k rows here). The controller counts with a bounded keys-only scan instead.
    },
    // Patient-category-scoped by date. Keyed [adminId, patient_type, createdAt] so "every Health Card
    // visit this month" is a key range, not a scan.
    //
    // Deliberately its OWN view rather than another `facets` prefix: adding a prefix there would force
    // a full rebuild of the index every ledger page already depends on. A new view builds once, lazily,
    // and only this filter waits for it.
    //
    // Emits null (use include_docs on the page) to keep the index small, same as `facets`.
    // "Service Card" was folded into "Government Employee", so a legacy row is emitted under BOTH names
    // — otherwise filtering on Government Employee would silently miss every pre-merge visit.
    byPatientTypeDate: {
      map: function (doc) {
        if (doc._deleted || !doc.adminId || !doc.createdAt) return;
        var t = (doc.patient_type || "").toLowerCase().trim();
        if (!t) return;
        emit([doc.adminId, t, doc.createdAt], null);
        if (t === "service card") emit([doc.adminId, "government employee", doc.createdAt], null);
      }.toString(),
    },
    // Category-scoped by date. Keyed [adminId, category.code, createdAt] so a report for ONE category
    // (e.g. Emergency) reads only that category's key-range for the window — never all transactions.
    byCategoryDate: {
      map: function (doc) {
        if (!doc._deleted && doc.adminId && doc.createdAt && doc.category && doc.category.code) {
          emit([doc.adminId, doc.category.code, doc.createdAt], doc);
        }
      }.toString(),
    },
  },
};

module.exports = {
  transactionDesignDoc,
};
