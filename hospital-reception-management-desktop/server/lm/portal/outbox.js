/**
 * @module LM/Portal/Outbox
 * The LOCAL outbox of report deliveries: one document per report, `_id = "job:" + reportId`, in its own local database that is
 * never replicated. A job is added in the same step that publishes the report and removed once the report service has it.
 *
 *   status: queued -> uploading -> (deleted when done) | failed (permanent error: wrong key, too large, refused)
 *   mode:   "send" (upload the report) | "track" (the service is still sending the e-mail: ask it again later)
 */
const MAX_PARALLEL = 3;

const isConflict = (e) => !!e && (e.status === 409 || e.name === "conflict");
const idOf = (reportId) => `job:${reportId}`;

const createOutbox = ({ db, now = () => new Date() }) => {
  const get = async (reportId) => { try { return await db.get(idOf(reportId)); } catch (e) { if (e && (e.status === 404 || e.name === "not_found")) return null; throw e; } };

  /** Add a job, or replace an existing one for the same report (a resend, or a retry of a failed one). */
  const upsert = async (job) => {
    const doc = { attempts: 0, nextAttemptAt: now().toISOString(), lastError: null, status: "queued", mode: "send", ...job, _id: idOf(job.reportId) };
    for (let i = 0; i < 4; i += 1) {
      const cur = await get(job.reportId);
      if (cur) doc._rev = cur._rev; else delete doc._rev;
      try { await db.put(doc); return doc; } catch (e) { if (!isConflict(e) || i === 3) throw e; }
    }
    return doc;
  };

  /** Read-modify-write with conflict retry. The mutator returns the new document, or null to leave it. */
  const update = async (reportId, mutator) => {
    for (let i = 0; i < 5; i += 1) {
      const cur = await get(reportId);
      if (!cur) return null;
      const next = mutator({ ...cur });
      if (!next) return cur;
      next._id = cur._id; next._rev = cur._rev;
      try { await db.put(next); return next; } catch (e) { if (!isConflict(e) || i === 4) throw e; }
    }
    return null;
  };

  const remove = async (reportId) => {
    for (let i = 0; i < 4; i += 1) {
      const cur = await get(reportId);
      if (!cur) return false;
      try { await db.remove(cur); return true; } catch (e) { if (!isConflict(e) || i === 3) throw e; }
    }
    return false;
  };

  const all = async () => (await db.allDocs({ startkey: "job:", endkey: "job:￰", include_docs: true })).rows.map((r) => r.doc).filter(Boolean);

  /** Jobs ready to run now (queued, and their retry time has come), oldest first. */
  const due = async (limit = MAX_PARALLEL) => {
    const t = now().toISOString();
    return (await all()).filter((j) => j.status === "queued" && (j.nextAttemptAt || "") <= t).sort((a, b) => String(a.nextAttemptAt).localeCompare(String(b.nextAttemptAt))).slice(0, limit);
  };

  /** After a crash or restart a job may be stuck in `uploading`: put it back in the queue. */
  const resetUploading = async () => {
    let n = 0;
    for (const j of await all()) if (j.status === "uploading") { await update(j.reportId, (d) => { d.status = "queued"; return d; }); n += 1; }
    return n;
  };

  const counts = async () => {
    const out = { queued: 0, uploading: 0, failed: 0 };
    for (const j of await all()) if (j.status in out) out[j.status] += 1;
    return out;
  };

  /** The permanent failures, for the administrator. No patient e-mail and no key are ever included. */
  const failed = async () => (await all()).filter((j) => j.status === "failed").map((j) => ({ reportId: j.reportId, lastError: j.lastError, attempts: j.attempts, failedAt: j.failedAt || null, ctx: j.ctx || null }));

  return { get, upsert, update, remove, due, resetUploading, counts, failed, all };
};

module.exports = { createOutbox, MAX_PARALLEL };
