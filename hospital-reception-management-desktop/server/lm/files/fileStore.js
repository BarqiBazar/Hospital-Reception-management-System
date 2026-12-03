/**
 * @module LM/Files
 * Private file storage for LM files (final PDF reports in Phase 5). Files live in a folder under the HMS
 * application data directory, outside the web root and outside the database. A file is only ever addressed by
 * its random id (32 hex characters) - never by a user-supplied path - so path traversal is impossible by
 * construction. Documents keep the id, size and SHA-256.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { LmError } = require("../common/errors");

const ID_RE = /^[a-f0-9]{32}$/;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const MIRROR_PREFIX = "lmsfile:";

/**
 * @param {object} opts
 * @param {string} opts.dir        private folder (the authoritative copy).
 * @param {object} [opts.mirrorDb] optional PouchDB (`labfiles`, replicated to CouchDB). Every stored file is also written there
 *                                 as one document `lmsfile:<id>` with the bytes as an attachment, so the report PDFs can later be
 *                                 served online. Mirroring is best effort and never blocks or fails the local write.
 * @param {function} [opts.onError] called with (message, error) when a mirror write fails.
 */
const createFileStore = ({ dir, mirrorDb, onError }) => {
  if (!dir) throw new Error("fileStore needs a directory");
  const ensure = () => fs.mkdirSync(dir, { recursive: true });

  /** Idempotent: writes the mirror document only when it does not exist yet. Never throws. */
  const mirror = async (id, buffer) => {
    if (!mirrorDb) return false;
    try {
      try { await mirrorDb.get(MIRROR_PREFIX + id, { _id: 1 }); return false; } catch (e) { if (!e || e.status !== 404) throw e; }
      await mirrorDb.put({
        _id: MIRROR_PREFIX + id,
        type: "lms_file",
        sha256: sha256(buffer),
        bytes: buffer.length,
        createdAt: new Date().toISOString(),
        _attachments: { "file.pdf": { content_type: "application/pdf", data: buffer } },
      });
      return true;
    } catch (e) {
      if (e && e.status === 409) return false;        // another run wrote it first
      if (onError) onError(`[LM Files] could not mirror ${id} to the database`, e);
      return false;
    }
  };

  const absolutePath = (id) => {
    if (typeof id !== "string" || !ID_RE.test(id)) throw new LmError("LMS_FILE_ID", "Invalid file id", 400);
    return path.join(dir, id);
  };

  const put = (buffer) => {
    if (!Buffer.isBuffer(buffer)) throw new LmError("LMS_FILE_DATA", "File content must be a Buffer", 500);
    ensure();
    const id = crypto.randomBytes(16).toString("hex");
    const target = absolutePath(id);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, buffer, { flag: "wx" });
    fs.renameSync(tmp, target);
    mirror(id, buffer);                               // fire and forget; failures are logged and picked up by the next backfill
    return { id, sha256: sha256(buffer), bytes: buffer.length };
  };

  const read = (id) => {
    const p = absolutePath(id);
    try { return fs.readFileSync(p); } catch (e) {
      if (e.code === "ENOENT") throw new LmError("LMS_FILE_MISSING", "File not found", 404);
      throw e;
    }
  };

  const has = (id) => { try { return fs.existsSync(absolutePath(id)); } catch (e) { return false; } };

  /** [{ id, bytes }] for every stored file (temp files and foreign names ignored). */
  const list = () => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter((n) => ID_RE.test(n))
      .map((n) => ({ id: n, bytes: fs.statSync(path.join(dir, n)).size }));
  };

  /** Write bytes under a KNOWN id (restore from backup). Never overwrites an existing file. */
  const restore = (id, buffer) => {
    ensure();
    const target = absolutePath(id);
    if (fs.existsSync(target)) return false;
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, target);
    mirror(id, buffer);
    return true;
  };

  /** Copies every local file that has no mirror document yet (existing reports, or earlier failed mirrors). Returns { copied, total }. */
  const mirrorAll = async () => {
    const files = list();
    let copied = 0;
    if (!mirrorDb) return { copied, total: files.length };
    for (const f of files) {
      let buf; try { buf = fs.readFileSync(absolutePath(f.id)); } catch (e) { continue; }
      if (await mirror(f.id, buf)) copied += 1;
    }
    return { copied, total: files.length };
  };

  /** Compensation only: remove a file THIS operation just wrote and that no document references. */
  const discard = (id) => { try { fs.unlinkSync(absolutePath(id)); return true; } catch (e) { if (e.code === "ENOENT") return false; throw e; } };

  return { dir, put, read, has, list, restore, discard, absolutePath, mirrorAll };
};

module.exports = { createFileStore, sha256, ID_RE, MIRROR_PREFIX };
