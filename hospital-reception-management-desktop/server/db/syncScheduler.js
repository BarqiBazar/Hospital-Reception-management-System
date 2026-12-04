/**
 * @module DB/SyncScheduler
 *
 * Scheduled (not continuous) CouchDB replication.
 *
 * The server used to keep a live, continuous replication open for every database. Now it replicates in short ROUNDS:
 *   - the first round starts at once when the server starts (a new installation must fill itself quickly),
 *   - after that a round starts at a RANDOM moment between (interval - jitter) and the interval, by default between 45 and 60 minutes
 *     after the previous one finished. The random spread keeps many hospitals from calling the central CouchDB at the same second.
 *     Nothing waits longer than the interval, so a published report is on CouchDB (and the patient is e-mailed) within about one hour.
 *   - when a round fails (no internet, CouchDB down) the next try is made after `retryMinutes` (default 5), not after an hour.
 *   - `syncNow()` runs a round immediately (System screen "Sync now", or after a manual action).
 *   - a database whose replication makes NO PROGRESS for `stallMinutes` (default 10) is stopped and counted as failed (so the
 *     next try comes after `retryMinutes`). Without this one hung connection would block the round, and every later round, forever.
 *     It is a no-progress limit, not a total time limit: a long first sync that keeps moving is never cut off.
 *
 * One round = one two-way replication per database, a few at a time. The local-first app is never blocked by a round.
 * Everything time- and network-related is injected, so the rules are unit tested without a network or real timers.
 */
const MS_MIN = 60 * 1000;

const clamp = (n, lo, hi, fallback) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
};

/** Settings from the environment (or an object of the same names). Always returns safe numbers. */
const settingsFromEnv = (env = process.env) => ({
  mode: String(env.SYNC_MODE || "scheduled").trim().toLowerCase() === "live" ? "live" : "scheduled",
  intervalMinutes: clamp(env.SYNC_INTERVAL_MINUTES, 1, 24 * 60, 60),
  jitterPercent: clamp(env.SYNC_JITTER_PERCENT, 0, 50, 25),
  retryMinutes: clamp(env.SYNC_RETRY_MINUTES, 1, 60, 5),
  stallMinutes: clamp(env.SYNC_STALL_MINUTES, 1, 120, 10),
});

/** Delay until the next round after a successful one: uniformly random in [interval*(1-jitter), interval]. Never above the interval. */
const nextDelayMs = ({ intervalMinutes, jitterPercent }, rand = Math.random) => {
  const full = intervalMinutes * MS_MIN;
  const delay = full * (1 - (jitterPercent / 100) * rand());
  return Math.max(1000, Math.min(full, Math.round(delay)));
};

const createSyncScheduler = ({
  targets,                                   // () => [{ name, local, remote }]
  syncOnce,                                  // (target, ctx) => Promise<{ pull?: {docs_written}, push?: {docs_written} }>  (one two-way replication)
                                             //   ctx.progress(): call on every batch moved; ctx.cancel: set it to a function that stops the replication
  tracker = null,                            // utils/syncTracker (setStatus / onChange / setSchedule)
  settings = settingsFromEnv(),
  rand = Math.random,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (t) => clearTimeout(t),
  concurrency = 4,
  abortAfterFailures = 3,                    // this many failures in a row: the network is down, skip the rest of the round
  logError = () => {},
}) => {
  let timer = null;
  let running = null;
  let stopped = true;
  const state = { lastStartedAt: null, lastFinishedAt: null, lastOk: null, lastError: null, nextAt: null, rounds: 0 };

  /** One database, guarded by the no-progress watchdog. Rejects when it stalls (after trying to stop it). */
  const runGuarded = (t) => new Promise((resolve, reject) => {
    const stallMs = (Number(settings.stallMinutes) > 0 ? Number(settings.stallMinutes) : 10) * MS_MIN;
    let finished = false; let timer = null;
    const ctx = { cancel: null, progress: () => arm() };
    const finish = (fn, v) => { if (finished) return; finished = true; if (timer) clearTimer(timer); fn(v); };
    function arm() {
      if (finished) return;
      if (timer) clearTimer(timer);
      timer = setTimer(() => {
        try { if (ctx.cancel) ctx.cancel(); } catch (e) { /* already stopped */ }
        finish(reject, new Error(`no progress for ${Math.round(stallMs / MS_MIN)} min (connection stalled); stopped, will try again`));
      }, stallMs);
      if (timer && timer.unref) timer.unref();
    }
    arm();
    Promise.resolve().then(() => syncOnce(t, ctx)).then((r) => finish(resolve, r), (e) => finish(reject, e));
  });

  const publish = () => { if (tracker && tracker.setSchedule) tracker.setSchedule({ mode: "scheduled", intervalMinutes: settings.intervalMinutes, jitterPercent: settings.jitterPercent, ...state }); };

  const schedule = (delayMs) => {
    if (stopped) return;
    if (timer) clearTimer(timer);
    state.nextAt = now() + delayMs;
    timer = setTimer(() => { timer = null; round().catch((e) => logError("[Sync] round crashed:", e && e.message)); }, delayMs);
    if (timer && timer.unref) timer.unref();
    publish();
  };

  /** One round over every database. Never rejects; resolves with a summary. Calls made while a round runs share that round. */
  const round = () => {
    if (running) return running;
    running = (async () => {
      state.lastStartedAt = now();
      state.rounds += 1;
      const list = targets();
      let failed = 0; let consecutive = 0; let aborted = false; let written = 0; let firstError = null;
      const queue = list.slice();
      publish();
      const worker = async () => {
        while (queue.length && !aborted) {
          const t = queue.shift();
          if (tracker) tracker.setStatus(t.name, "active");
          try {
            const r = await runGuarded(t);
            const w = ((r && r.pull && r.pull.docs_written) || 0) + ((r && r.push && r.push.docs_written) || 0);
            written += w; consecutive = 0;
            if (tracker) tracker.setStatus(t.name, "paused");
          } catch (e) {
            failed += 1; consecutive += 1;
            const msg = (e && (e.message || String(e))) || "sync failed";
            if (!firstError) firstError = msg;
            if (tracker) tracker.setStatus(t.name, "error", msg);
            if (consecutive >= abortAfterFailures) aborted = true;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length || 1)) }, worker));
      if (aborted) for (const t of queue) if (tracker) tracker.setStatus(t.name, "error", firstError || "skipped: no connection");
      state.lastFinishedAt = now();
      state.lastOk = failed === 0;
      state.lastError = failed ? firstError : null;
      if (failed) logError(`[Sync] round finished with ${failed} problem(s); next try in ${settings.retryMinutes} min. First: ${firstError}`);
      const delay = state.lastOk ? nextDelayMs(settings, rand) : settings.retryMinutes * MS_MIN;
      schedule(delay);
      return { ok: state.lastOk, failed, written, aborted, nextInMs: delay };
    })().finally(() => { running = null; });
    return running;
  };

  /** Begin: the first round runs at once (or after `firstDelayMs`). */
  const start = ({ firstDelayMs = 0 } = {}) => {
    stopped = false;
    if (firstDelayMs > 0) schedule(firstDelayMs); else round().catch((e) => logError("[Sync] first round crashed:", e && e.message));
  };
  const stop = () => { stopped = true; if (timer) { clearTimer(timer); timer = null; } state.nextAt = null; };
  /** Run a round now (the timer is re-armed when it finishes). */
  const syncNow = () => { if (stopped) return Promise.resolve({ ok: false, failed: 0, written: 0, aborted: false, stopped: true }); if (timer) { clearTimer(timer); timer = null; } return round(); };
  const status = () => ({ mode: "scheduled", intervalMinutes: settings.intervalMinutes, jitterPercent: settings.jitterPercent, running: !!running, ...state });

  return { start, stop, syncNow, status, round };
};

module.exports = { createSyncScheduler, nextDelayMs, settingsFromEnv };
