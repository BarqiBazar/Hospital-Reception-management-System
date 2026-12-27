/**
 * @module DesignDocs/Pharmacy
 * One database (`dbPharmacy`), several document `type`s (category, product, distributor, stock —
 * more added in later phases), exactly like the Ambulance module's single-db/multi-type shape.
 */
const pharmacyDesignDoc = {
  _id: "_design/pharmacy",
  views: {
    byAdminAndType: {
      map: function (doc) {
        if (!doc._deleted && doc.type) {
          var owner = doc.admin || doc.createdBy;
          if (owner) emit([owner, doc.type], doc);
        }
      }.toString(),
    },
    byAdminTypeAndId: {
      map: function (doc) {
        if (!doc._deleted && doc.type) {
          var owner = doc.admin || doc.createdBy;
          if (owner) emit([owner, doc.type, doc._id], doc);
        }
      }.toString(),
    },
    // Lets a report/list query a date WINDOW straight from CouchDB (startkey/endkey/skip/limit)
    // instead of fetching every doc of a type and filtering in memory — the fix for unbounded growth
    // of `dispense` (one per patient visit, forever). `dispensedDate` covers dispense records;
    // `createdAt` (sliced to YYYY-MM-DD) covers everything else (e.g. stock batches, for "stock in"
    // reporting), so the same view serves both.
    byAdminTypeAndDate: {
      map: function (doc) {
        if (!doc._deleted && doc.type) {
          var owner = doc.admin || doc.createdBy;
          var date = doc.dispensedDate || (doc.createdAt ? ("" + doc.createdAt).slice(0, 10) : null);
          if (owner && date) emit([owner, doc.type, date, doc._id], doc);
        }
      }.toString(),
      // Lets a total-count query (countByTypeInRange) ask CouchDB/PouchDB's own B-tree for the count
      // of a key range instead of returning and counting every matching row itself — the same win
      // `dbPatients.info().doc_count` gives the single-type Patients db, here for one type among
      // several sharing this db. Listing (listByTypeInRange) always passes reduce:false explicitly,
      // so this never changes what a normal paged/listed query gets back.
      reduce: "_count",
    },
    // One stock batch's full audit trail (stockhistory docs), newest first, without scanning every
    // stockhistory entry this admin has ever written — the same startkey/endkey range trick as
    // byAdminTypeAndDate, keyed on stock_id instead of a date.
    byAdminTypeAndStockId: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "stockhistory" && doc.stock_id) {
          var owner = doc.admin || doc.createdBy;
          if (owner) emit([owner, doc.type, doc.stock_id, doc.createdAt || "", doc._id], doc);
        }
      }.toString(),
    },
    // Every dispense still carrying a balance (private-hospital "partial"/"unpaid" sales), regardless
    // of how long ago it was made — a khata list has to reach back further than any reporting window,
    // so it gets its own small index instead of widening the date-range scan in byAdminTypeAndDate.
    byAdminAndOutstanding: {
      map: function (doc) {
        if (!doc._deleted && doc.type === "dispense" && doc.paymentStatus && doc.paymentStatus !== "paid") {
          var owner = doc.admin || doc.createdBy;
          if (owner) emit(owner, doc);
        }
      }.toString(),
    },
  },
};

module.exports = { pharmacyDesignDoc };
