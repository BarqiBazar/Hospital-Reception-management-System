const locationDesignDoc = {
  _id: "_design/locations",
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
    // Cascade lookup: children of a given parent within a level.
    // Key = [ownerKey, type, parentId]; parentId is "" for top-level (districts).
    byAdminTypeParent: {
      map: function (doc) {
        if (!doc._deleted && doc.type) {
          var owner = doc.admin || doc.createdBy;
          if (owner) {
            emit([owner, doc.type, doc.parentId || ""], doc);
          }
        }
      }.toString(),
    },
  },
};

module.exports = {
  locationDesignDoc,
};
