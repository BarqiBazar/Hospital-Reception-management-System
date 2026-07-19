const productDesignDoc = {
  _id: "_design/products",
  views: {
    byAdminOrStaff: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.adminId) {
            emit(doc.adminId, doc);
          } else if (doc.admin) {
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
          if (doc.adminId && doc._id) {
            emit([doc.adminId, doc._id], doc);
          } else if (doc.admin && doc._id) {
            emit([doc.admin, doc._id], doc);
          } else if (doc.createdBy && doc._id) {
            emit([doc.createdBy, doc._id], doc);
          }
        }
      }.toString(),
    },
    byUserIdAndCategoryId: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.adminId && doc.category_id) {
            emit([doc.adminId, doc.category_id], doc);
          } else if (doc.admin && doc.category_id) {
            emit([doc.admin, doc.category_id], doc);
          } else if (doc.createdBy && doc.category_id) {
            emit([doc.createdBy, doc.category_id], doc);
          }
        }
      }.toString(),
    },
    byUserIdAndNameKey: {
      map: function (doc) {
        if (!doc._deleted) {
          if (doc.adminId && doc.nameKey) {
            emit(doc.adminId, { nameKey: doc.nameKey, productName: doc.name });
          } else if (doc.admin && doc.nameKey) {
            emit(doc.admin, { nameKey: doc.nameKey, productName: doc.name });
          } else if (doc.createdBy && doc.nameKey) {
            emit(doc.createdBy, { nameKey: doc.nameKey, productName: doc.name });
          }
        }
      }.toString(),
    },
    countByCategory: {
      map: function (doc) {
        if (!doc._deleted && doc.category_id) {
          if (doc.adminId) {
            emit(doc.category_id, 1);
          } else if (doc.admin) {
            emit(doc.category_id, 1);
          } else if (doc.createdBy) {
            emit(doc.category_id, 1);
          }
        }
      }.toString(),
      reduce: "_count",
    }
  },
};

module.exports = {
  productDesignDoc,
};
