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

const createFileStore = ({ dir }) => {
  if (!dir) throw new Error("fileStore needs a directory");
  const ensure = () => fs.mkdirSync(dir, { recursive: true });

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
    return true;
  };

  /** Compensation only: remove a file THIS operation just wrote and that no document references. */
  const discard = (id) => { try { fs.unlinkSync(absolutePath(id)); return true; } catch (e) { if (e.code === "ENOENT") return false; throw e; } };

  return { dir, put, read, has, list, restore, discard, absolutePath };
};

module.exports = { createFileStore, sha256, ID_RE };
