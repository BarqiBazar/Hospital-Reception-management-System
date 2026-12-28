/**
 * @module LM/Recovery
 *
 * Automatic, invisible failure handling for LM workflows. There is no screen and no manual control: services call
 * `begin()` around their multi-step writes, and a background sweep (started with the other LM jobs) finishes or
 * compensates whatever a failure or a crash left behind.
 *
 * CouchDB has no multi-document transactions, so safety comes from these rules:
 *   1. IDEMPOTENT STEPS    every step can be run twice (deterministic ids, `_rev` checks, deterministic audit keys).
 *   2. INTENT FIRST        `intent()` records "I am about to write X" BEFORE the main write. After a crash the sweep
 *                          looks at the stored record and decides: written -> roll forward, not written -> compensate.
 *   3. ROLL FORWARD        once a result / report / sample is committed it is never undone: the missing steps
 *                          (order refresh, head pointer, audit entry) are completed. Submitted results and published
 *                          reports are only ever superseded by a new version, never deleted or rewritten.
 *   4. COMPENSATE          only data that nothing references (e.g. a PDF file with no version document) is removed.
 *   0. FAIL CLOSED         if the intent cannot be journaled the operation does not start (503 LMS_TEMPORARY, nothing written).
 *   5. NO HUMAN ACTION IS REPLAYED  approvals, revocations, confirmations and rejections are never re-executed; only
 *                          the system's own follow-up steps are.
 *
 * The journal (`lms:op:<hash of idempotency key>`, type `lms_operation`) keeps ONLY technical data: ids, steps,
 * counters, timestamps, numbers and error codes. NEVER free text (notes, comments, reasons): audit entries are rebuilt
 * from the stored records during recovery (`auditBuilders`). Operations that finish without incident are pruned.
 *
 * Status: in_progress -> completed | compensated | retry_pending -> (completed | compensated | unresolved)
 *   `unresolved` = automatic recovery could not finish safely: processing stops, data and history stay as they are,
 *   an audit entry (`recovery.unresolved`) is written and the Super Admin dashboard figure `recovery.unresolved` rises.
 */
const crypto = require("crypto");
const { LmError } = require("../common/errors");
const { isTemporary, delayFor, describeError, MAX_RETRIES } = require("./retryPolicy");

const OP_PREFIX = "lms:op:";
const GRACE_MS = 2 * 60 * 1000;          // an in_progress operation is left alone this long (its request may still be running)
const LEASE_MS = 60 * 1000;              // a recovery attempt owns the operation this long
const KEEP_COMPLETED_MS = 7 * 24 * 3600 * 1000;
const KEEP_COMPENSATED_MS = 30 * 24 * 3600 * 1000;
const MAX_ATTEMPT_LOG = 12;

const opIdFor = (key) => `${OP_PREFIX}${crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 32)}`;
const actorOf = (u) => (u ? { _id: String(u._id || ""), name: String(u.name || u.username || "").slice(0, 100), role: u.role || null, staffRole: u.staffRole || null } : null);
const clone = (o) => JSON.parse(JSON.stringify(o));
const isDup = (e) => e instanceof LmError && e.code === "LMS_DUPLICATE";
const FINISHED = ["completed", "compensated"];
const WAITING = ["retry_pending", "unresolved"];

const NOOP_HANDLE = Object.freeze({
  id: null, key: null, persisted: false, committed: false,
  auditKey: () => undefined, step() {}, async intent() {}, async commit() {}, async complete() {}, async fail() { return false; },
});

/** What services get when no recovery layer is wired (unit tests of a single service, tools). */
const NOOP = Object.freeze({ begin: () => NOOP_HANDLE, async run(meta, fn) { return fn(NOOP_HANDLE); } });

const createRecoveryService = ({ store, audit, handlers = {}, auditBuilders = {}, broadcast = () => {}, logError = () => {}, logInfo = () => {}, now = () => new Date(), random = Math.random, graceMs = GRACE_MS }) => {
  const iso = (ms) => new Date(ms).toISOString();
  const nowMs = () => now().getTime();

  /** Insert the journal document, or move an existing (finished) one back to in_progress. Never throws: the journal must not break a workflow. */
  const persist = async (h, patch, { strict = false } = {}) => {
    const at = now().toISOString();
    const fresh = () => ({
      _id: h.id, type: "lms_operation", schemaVersion: 1, hospitalId: h.hospitalId, lmsCreatedAt: at, lmsUpdatedAt: at,
      opId: h.id, idempotencyKey: h.key, kind: h.kind, resource: h.resource, actor: h.actor, startedAt: h.startedAt,
      status: "in_progress", steps: { completed: [], failed: null }, checkpoint: {}, retryCount: 0, nextRetryAt: null,
      error: null, attempts: [], leaseUntil: null,
    });
    try {
      const existing = await store.get(h.id);
      if (!existing) {
        try { return await store.create(patch(fresh())); } catch (e) { if (!isDup(e)) throw e; }
      }
      const { doc } = await store.update(h.id, (cur) => {
        if (FINISHED.includes(cur.status) && !h.reopen) return null;
        if (FINISHED.includes(cur.status)) Object.assign(cur, { status: "in_progress", steps: { completed: [], failed: null }, retryCount: 0, nextRetryAt: null, error: null, checkpoint: {}, startedAt: h.startedAt });
        cur.lmsUpdatedAt = at;
        return patch(cur);
      }, { retries: 5 });
      return doc;
    } catch (e) {
      // After the main write the journal is best effort. BEFORE it (strict, the intent) a journal that cannot be written
      // stops the operation: nothing has been changed yet, and the caller is told to try again.
      if (strict) {
        logError("[LM recovery] intent could not be journaled; the operation was not started: ", e && e.message);
        throw new LmError("LMS_TEMPORARY", "The laboratory journal is temporarily unavailable. Nothing was changed; please try again in a moment.", 503);
      }
      logError("[LM recovery] journal write failed (workflow continues): ", e && e.message);
      return null;
    }
  };

  /**
   * Start tracking one multi-step operation.
   * @param {object} p
   * @param {string} p.kind        e.g. "report.generate"
   * @param {string} p.key         IDEMPOTENCY KEY: the same logical operation always yields the same key
   * @param {{type:string,id:string}} p.resource
   * @param {object} [p.user]      the acting HMS user (kept as a small actor snapshot for the audit entry)
   * @param {boolean} [p.reopen]   allow a finished journal entry with this key to be reused
   * @param {object} [p.replay]    set when the operation may be REPEATED by the background job after a temporary
   *                               failure before anything was written (state-guarded system steps only, never a
   *                               human attestation)
   */
  const begin = ({ hospitalId, kind, key, resource, user, replay, reopen = true }) => {
    const h = { id: opIdFor(key), key: String(key), hospitalId, kind, resource, actor: actorOf(user), startedAt: now().toISOString(), reopen };
    const steps = [];
    const uniq = (list) => [...new Set(list)];
    const retryAt = () => iso(nowMs() + delayFor(0, random));
    const handle = {
      id: h.id, key: h.key, persisted: false, committed: false, intended: false,
      /** Deterministic audit id, so the audit entry can never be written twice (recovery re-writes it only if missing). */
      auditKey: (name = "audit") => `${h.id.slice(OP_PREFIX.length)}:${name}`,
      step: (name) => { if (!steps.includes(name)) steps.push(name); },
      /**
       * Record the INTENT before the main write: identifiers, timestamps and numbers only (no free text!). If the
       * process dies after the write, the sweep sees this entry and checks the stored record.
       */
      intent: async (checkpoint = {}) => {
        const doc = await persist(h, (d) => { d.checkpoint = { ...d.checkpoint, ...clone(checkpoint) }; d.steps.completed = uniq([...d.steps.completed, "intent"]); return d; }, { strict: true });
        if (!doc) throw new LmError("LMS_TEMPORARY", "The laboratory journal is temporarily unavailable. Nothing was changed; please try again in a moment.", 503);
        steps.push("intent"); handle.persisted = true; handle.intended = true;
      },
      /** The main write is done. With an earlier intent and nothing new to record this costs no database write. */
      commit: async (checkpoint = {}) => {
        steps.push("commit"); handle.committed = true;
        if (handle.intended && !Object.keys(checkpoint).length) return;
        const doc = await persist(h, (d) => { d.checkpoint = { ...d.checkpoint, ...clone(checkpoint) }; d.steps.completed = uniq([...d.steps.completed, ...steps]); return d; });
        handle.persisted = handle.persisted || !!doc;
      },
      complete: async () => {
        if (!handle.persisted) return;
        await persist(h, (d) => { d.status = "completed"; d.steps.completed = uniq([...d.steps.completed, ...steps, "done"]); d.steps.failed = null; d.error = null; d.nextRetryAt = null; return d; });
      },
      /**
       * Record a failure. Never restarts an operation that is already waiting for a retry or already unresolved.
       * @returns {Promise<boolean>} true when the system will complete/verify/repeat the operation by itself.
       */
      fail: async (err, failedStep = "unknown") => {
        const info = describeError(err);
        const waiting = (d) => WAITING.includes(d.status);
        if (handle.committed) {
          // Committed: the missing steps are rolled forward by the sweep, whatever the error was.
          const doc = await persist(h, (d) => {
            if (waiting(d)) return null;
            d.steps.completed = uniq([...d.steps.completed, ...steps]); d.steps.failed = failedStep; d.status = "retry_pending"; d.nextRetryAt = retryAt(); d.error = { ...info, at: now().toISOString() };
            return d;
          });
          return !!doc;
        }
        if (handle.intended) {
          // The write was refused by LM's own checks (nothing was written) -> compensate right away. Anything else
          // (database error, timeout) is ambiguous: the sweep inspects the stored record and decides.
          const refused = err instanceof LmError && !isTemporary(err);
          const doc = await persist(h, (d) => {
            if (waiting(d) || d.status !== "in_progress") return null;
            d.steps.failed = failedStep; d.error = { ...info, at: now().toISOString() };
            if (refused) { d.status = "compensated"; d.nextRetryAt = null; return d; }
            d.status = "retry_pending"; d.nextRetryAt = retryAt();
            return d;
          });
          return !!doc && !refused;
        }
        // Nothing recorded yet: only a temporary failure of a repeatable, state-guarded operation is worth a retry.
        if (!replay || !info.temporary) return false;
        const doc = await persist(h, (d) => {
          if (waiting(d)) return null;
          d.checkpoint = { ...d.checkpoint, ...clone(replay) }; d.status = "retry_pending"; d.nextRetryAt = retryAt(); d.steps.failed = failedStep; d.error = { ...info, at: now().toISOString() };
          return d;
        });
        handle.persisted = !!doc;
        return !!doc;
      },
    };
    return handle;
  };

  /** Run `fn(handle)`; on error record it and answer LMS_TEMPORARY when the system will repeat the operation by itself. */
  const run = async (meta, fn) => {
    const h = begin(meta);
    try {
      const out = await fn(h);
      await h.complete();
      return out;
    } catch (e) {
      const committed = h.committed;
      const willRetry = await h.fail(e).catch(() => false);
      // Before anything was committed, a temporary failure of a repeatable operation is retried in the background.
      if (willRetry && !committed && isTemporary(e) && meta.replay) throw new LmError("LMS_TEMPORARY", "A temporary problem occurred. The system is retrying automatically; check again in a minute.", 503);
      throw e;
    }
  };

  // ---- the sweep ------------------------------------------------------------------------------------------------
  /** Rewrite a missing audit entry from the STORED record (not from the journal), with the original event time. */
  const ensureAudit = async (op) => {
    const build = auditBuilders[op.kind];
    if (!build) return;
    const entry = await build({ op });
    if (!entry) return;
    await audit.record({
      hospitalId: op.hospitalId, user: op.actor, action: entry.action, target: entry.target, at: entry.at,
      detail: { ...(entry.detail || {}), recovered: true }, key: `${op.opId.slice(OP_PREFIX.length)}:audit`,
    });
  };

  const notifyUnresolved = async (op, reason) => {
    logError(`[LM recovery] UNRESOLVED ${op.kind} ${op.resource && op.resource.id}: ${reason}`);
    try {
      await audit.record({ hospitalId: op.hospitalId, user: null, action: "recovery.unresolved", target: { type: op.resource && op.resource.type, id: op.resource && op.resource.id, ref: op.kind },
        detail: { opId: op.opId, kind: op.kind, retries: op.retryCount, reason: String(reason).slice(0, 200) }, key: `${op.opId.slice(OP_PREFIX.length)}:unresolved` });
    } catch (e) { logError("[LM recovery] could not write the unresolved audit entry: ", e && e.message); }
    try { broadcast("lm-recovery", { unresolved: true }); } catch (e) { /* non-fatal */ }
  };

  /** Temporary errors and revision conflicts are worth another attempt in the background. */
  const retryable = (e) => isTemporary(e) || (e instanceof LmError && e.code === "LMS_CONFLICT") || (!!e && (e.status === 409 || e.name === "conflict"));

  const processOne = async (id) => {
    let claimed = null;
    try {
      const { doc, changed } = await store.update(id, (d) => {
        if (!["in_progress", "retry_pending"].includes(d.status)) return null;
        if (d.leaseUntil && d.leaseUntil > iso(nowMs())) return null;
        d.leaseUntil = iso(nowMs() + LEASE_MS);
        return d;
      }, { retries: 0 });
      if (!changed) return null;
      claimed = doc;
    } catch (e) { return null; }                       // somebody else claimed it (revision conflict) or it vanished

    const handler = handlers[claimed.kind];
    let outcome; let note = null; let error = null;
    try {
      if (!handler) outcome = { outcome: "unresolved", note: `no recovery handler for ${claimed.kind}` };
      else {
        outcome = await handler({ op: claimed, hospitalId: claimed.hospitalId, user: claimed.actor });
        if (outcome.outcome === "completed" || outcome.audit) await ensureAudit(claimed);
      }
    } catch (e) {
      error = describeError(e);
      outcome = { outcome: retryable(e) ? "retry" : "unresolved", note: error.message };
    }
    note = outcome.note || null;

    const final = await store.update(id, (d) => {
      const at = now().toISOString();
      d.leaseUntil = null; d.lmsUpdatedAt = at;
      d.attempts = [...(d.attempts || []), { at, outcome: outcome.outcome, ...(error ? { error: error.code } : {}), ...(note ? { note: String(note).slice(0, 200) } : {}) }].slice(-MAX_ATTEMPT_LOG);
      if (outcome.outcome === "completed") { d.status = "completed"; d.nextRetryAt = null; d.error = null; d.steps.completed = [...new Set([...(d.steps.completed || []), "audit", "done"])]; d.steps.failed = null; }
      else if (outcome.outcome === "compensated") { d.status = "compensated"; d.nextRetryAt = null; d.steps.failed = null; }
      else if (outcome.outcome === "retry") {
        d.retryCount = (d.retryCount || 0) + 1;
        if (d.retryCount >= MAX_RETRIES) { d.status = "unresolved"; d.nextRetryAt = null; outcome.outcome = "unresolved"; note = note || "retries exhausted"; }
        else { d.status = "retry_pending"; d.nextRetryAt = iso(nowMs() + delayFor(d.retryCount, random)); }
        if (error) d.error = { ...error, at };
      } else { d.status = "unresolved"; d.nextRetryAt = null; if (error) d.error = { ...error, at }; else if (note) d.error = { code: "UNRESOLVED", message: String(note).slice(0, 300), temporary: false, at }; }
      return d;
    }, { retries: 5 }).catch((e) => { logError("[LM recovery] could not record the attempt: ", e && e.message); return null; });

    if (final && final.doc.status === "unresolved") await notifyUnresolved(final.doc, note || "recovery failed");
    return { id, kind: claimed.kind, outcome: final ? final.doc.status : outcome.outcome };
  };

  /** Recover every due operation of one hospital. Safe to call from several timers/processes at once. */
  const sweep = async ({ hospitalId }) => {
    const cutoff = iso(nowMs() - graceMs);
    const due = [];
    const stale = await store.query("opsByStatus", { startkey: [hospitalId, "in_progress"], endkey: [hospitalId, "in_progress", cutoff], limit: 100 });
    const retry = await store.query("opsByStatus", { startkey: [hospitalId, "retry_pending"], endkey: [hospitalId, "retry_pending", iso(nowMs())], limit: 100 });
    for (const r of [...stale, ...retry]) due.push(r.id);
    const summary = { examined: due.length, completed: 0, compensated: 0, retrying: 0, unresolved: 0 };
    for (const id of due) {
      const r = await processOne(id);
      if (!r) continue;
      if (r.outcome === "completed") summary.completed += 1;
      else if (r.outcome === "compensated") summary.compensated += 1;
      else if (r.outcome === "unresolved") summary.unresolved += 1;
      else summary.retrying += 1;
    }
    return summary;
  };

  /** Counts for the Super Admin dashboard. */
  const overview = async (hospitalId) => {
    const count = async (status) => (await store.query("opsByStatus", { startkey: [hospitalId, status], endkey: [hospitalId, status, {}], limit: 1000 })).length;
    return { unresolved: await count("unresolved"), retrying: await count("retry_pending") };
  };

  /**
   * Technical journal housekeeping: completed entries after 7 days, compensated ones after 30 days.
   * `unresolved`, `retry_pending` and `in_progress` entries are never removed. Audit entries are separate documents and are never touched.
   */
  const prune = async ({ hospitalId }) => {
    let removed = 0;
    for (const [status, keep] of [["completed", KEEP_COMPLETED_MS], ["compensated", KEEP_COMPENSATED_MS]]) {
      const rows = await store.query("opsByStatus", { startkey: [hospitalId, status], endkey: [hospitalId, status, iso(nowMs() - keep)], limit: 200 });
      for (const r of rows) { try { if (await store.removeOperation(r.id)) removed += 1; } catch (e) { /* next time */ } }
    }
    return removed;
  };

  return { begin, run, sweep, overview, prune, opIdFor, handlers, auditBuilders };
};

module.exports = { createRecoveryService, NOOP, OP_PREFIX, opIdFor, GRACE_MS };
