const patientDesignDoc = {
    _id: "_design/patients",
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
            if (doc.admin) {
              emit([doc.admin, doc._id], doc);
            } else if (doc.createdBy) {
              emit([doc.createdBy, doc._id], doc);
            }
          }
        }.toString(),
      },
      byUserIdAndPhoneNumber: {
        map: function (doc) {
          if (!doc._deleted) {
            if (doc.admin) {
              emit([doc.admin, doc.phone], doc);
            } else if (doc.createdBy) {
              emit([doc.createdBy, doc.phone], doc);
            }
          }
        }.toString(),
      },
      // Ordered by patient_id for DB-side paginated listing. Both shapes are fixed width, so string order is
      // number order, and "P-######" sorts before the newer "THQ-KH-AAA-0001" series: string order is also
      // registration order. Value is null → use include_docs on the page query (no doc duplication).
      byPatientRef: {
        map: function (doc) {
          if (!doc._deleted && doc.patient_id) {
            var owner = doc.admin || doc.createdBy;
            if (owner) emit([owner, doc.patient_id], null);
          }
        }.toString(),
      },
      // [owner, number] for new-series IDs. A bare typed number may end several IDs (AAA-0005, AAB-0005),
      // so scan and search ask for all of them here.
      byIdNumber: {
        map: function (doc) {
          if (doc._deleted) return;
          var owner = doc.admin || doc.createdBy;
          var series = /^THQ-KH-[A-Z]{3}-(\d{4})$/.exec("" + (doc.patient_id || ""));
          if (owner && series) emit([owner, parseInt(series[1], 10)], null);
        }.toString(),
      },
      // Registration-date windowing: [owner, createdAt] → null. Backs the patient list's date filters
      // ("today", "this week", a custom range) DB-side, so a date-filtered list reads only its window
      // instead of the whole patient table.
      byCreatedAt: {
        map: function (doc) {
          if (!doc._deleted && doc.patient_id && doc.createdAt) {
            var owner = doc.admin || doc.createdBy;
            if (owner) emit([owner, doc.createdAt], null);
          }
        }.toString(),
      },
      // Exact phone lookup on DIGITS ONLY, so "0300-1234567" and "03001234567" resolve to the same key.
      // Used by the "same phone?" check at registration — one indexed hit instead of scanning every
      // patient (that scan was the reason "Register / Update & Print" appeared to hang).
      byPhoneDigits: {
        map: function (doc) {
          if (doc._deleted) return;
          var owner = doc.admin || doc.createdBy;
          if (!owner || !doc.phone) return;
          var d = ("" + doc.phone).replace(/\D/g, "");
          if (d) emit([owner, d], null);
        }.toString(),
      },
      // Search tokens → [owner, token]. Every searchable value is emitted whole AND word-by-word, so a
      // patient is reachable by any single word of their name, their ID (with or without the "P-000"
      // padding), phone digits, CNIC digits or card number. Queried as a PREFIX range
      // ([owner, q] … [owner, q + "￿"]), which is an indexed seek — not a full-table scan.
      search: {
        map: function (doc) {
          if (doc._deleted) return;
          var owner = doc.admin || doc.createdBy;
          if (!owner) return;
          var seen = {};
          var push = function (raw) {
            if (raw === undefined || raw === null) return;
            var s = ("" + raw).toLowerCase().trim();
            // "_" prefix keeps Object.prototype names (constructor, __proto__) out of the way.
            if (!s || seen["_" + s]) return;
            seen["_" + s] = 1;
            emit([owner, s], null);
          };
          var words = function (raw) {
            if (!raw) return;
            var s = ("" + raw).toLowerCase();
            push(s);
            var parts = s.split(/[^a-z0-9]+/);
            for (var i = 0; i < parts.length; i++) push(parts[i]);
          };
          words(doc.name);
          words(doc.fatherHusbandName);
          // words() also emits the punctuated form whole, so "P-000123", "0300-1234567" and
          // "99999-9999999-9" are all reachable exactly as they are printed on the ticket / CNIC.
          // A new-series ID never indexes its fixed "THQ-KH" prefix: it would match every patient.
          // (The server drops the prefix from typed text before searching.)
          var series = /^thq-kh-([a-z]{3})-(\d{4})$/.exec(("" + (doc.patient_id || "")).toLowerCase());
          if (series) {
            push(series[1] + "-" + series[2]);
            push(series[1] + series[2]);
            push(series[2]);
            push("" + parseInt(series[2], 10));
          } else {
            words(doc.patient_id);
            // Bare number too: typing "123" finds P-000123.
            if (doc.patient_id) push(("" + doc.patient_id).replace(/^p-0*/i, ""));
          }
          words(doc.phone);
          if (doc.phone) push(("" + doc.phone).replace(/\D/g, ""));
          words(doc.cnic);
          if (doc.cnic) push(("" + doc.cnic).replace(/\D/g, ""));
          words(doc.cardNumber);
        }.toString(),
      },
    },
  };
  module.exports = {
    patientDesignDoc,
  };
  