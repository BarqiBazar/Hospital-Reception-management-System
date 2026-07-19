const settingsDesignDoc = {
  _id: "_design/settings",
  views: {
    byUserId: {
      map: function (doc) {
        if (!doc._deleted && doc.createdBy) {
          emit(doc.createdBy, doc);
        }
      }.toString(),
    },
  },
};

module.exports = { settingsDesignDoc };
