const visitCategoryDesignDoc = {
  _id: "_design/visitcategories",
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
  },
};

module.exports = {
  visitCategoryDesignDoc,
};
