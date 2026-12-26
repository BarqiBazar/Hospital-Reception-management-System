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
  },
};

module.exports = { pharmacyDesignDoc };
