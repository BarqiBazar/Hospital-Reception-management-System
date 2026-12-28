/**
 * @module LM/Database/Exclusions
 * Helpers the existing HMS system tools use to keep LM documents OUT of HMS's own backup, restore, cloud
 * push and "reset" tools. LM has its own backup (lm/backup) with integrity check and restore test, and its
 * own safe restore that never overwrites newer data. This file has no database access and no dependencies.
 */
const LMS_ID_PREFIX = "lms:";

const isLmDocId = (id) => typeof id === "string" && id.startsWith(LMS_ID_PREFIX);

/** Array filter for backup/restore document lists: drops LM documents. */
const withoutLmDocs = (docs) => (Array.isArray(docs) ? docs.filter((d) => !(d && isLmDocId(d._id))) : docs);

/**
 * Options for `localDb.replicate.to(target, options)` in the cloud push: a function filter (PouchDB supports
 * these when the source is a local database) that stops every LM document leaving the Server PC.
 */
const cloudPushOptions = (extra = {}) => ({ ...extra, filter: (doc) => !isLmDocId(doc && doc._id) });

module.exports = { LMS_ID_PREFIX, isLmDocId, withoutLmDocs, cloudPushOptions };
