/**
 * Ambulance module — vehicles, drivers and trips (the token) share ONE database (`dbAmbulance`),
 * distinguished by `doc.type`: "vehicle" | "driver" | "trip" | "counter" (the token-number counter,
 * never queried through these views). Mirrors the doctor/opd pattern of a small catalogue fetched
 * whole per admin and filtered/paginated in JS — trip volume for one hospital's fleet is nowhere near
 * the scale that needs a DB-side index per filter.
 */
const ambulanceDesignDoc = {
  _id: "_design/ambulance",
  views: {
    // Every vehicle, driver or trip belonging to one admin: key = [owner, type].
    byAdminAndType: {
      map: function (doc) {
        if (!doc._deleted && doc.type) {
          var owner = doc.admin || doc.createdBy;
          if (owner) emit([owner, doc.type], doc);
        }
      }.toString(),
    },
    // A single vehicle/driver/trip by id, scoped to its admin: key = [owner, type, _id].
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

module.exports = {
  ambulanceDesignDoc,
};
