/**
 * @module LMS/Database/Exclusions
 * Helpers the existing HMS system tools use to keep LMS documents OUT of HMS's own backup, restore, cloud
 * push and "reset" tools. LMS has its own backup (lms/backup) with integrity check and restore test, and its
 * own safe restore that never overwrites newer data. This file has no database access and no dependencies.
 */
const LMS_ID_PREFIX = "lms:";

const isLmsDocId = (id) => typeof id === "string" && id.startsWith(LMS_ID_PREFIX);

/** Array filter for backup/restore document lists: drops LMS documents. */
const withoutLmsDocs = (docs) => (Array.isArray(docs) ? docs.filter((d) => !(d && isLmsDocId(d._id))) : docs);

/**
 * Options for `localDb.replicate.to(target, options)` in the cloud push: a function filter (PouchDB supports
 * these when the source is a local database) that stops every LMS document leaving the Server PC.
 */
const cloudPushOptions = (extra = {}) => ({ ...extra, filter: (doc) => !isLmsDocId(doc && doc._id) });

module.exports = { LMS_ID_PREFIX, isLmsDocId, withoutLmsDocs, cloudPushOptions };
