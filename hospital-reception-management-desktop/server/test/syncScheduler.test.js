/**
 * Scheduled CouchDB replication: the random hourly rhythm, the one-hour ceiling, quick retry when offline, no overlapping rounds.
 * No network and no real timers: the clock, the timer and the replication are injected.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const { createSyncScheduler, nextDelayMs, settingsFromEnv } = require("../db/syncScheduler");

const MIN = 60 * 1000;
const fakeTimers = () => {
  let t = 1_000_000; const q = [];
  return {
    now: () => t, q, advance: (ms) => { t += ms; },
    setTimer: (fn, ms) => { const h = { fn, at: t + ms, ms, cancelled: false, unref() {} }; q.push(h); return h; },
    clearTimer: (h) => { if (h) h.cancelled = true; },
    next: () => q.filter((h) => !h.cancelled && !h.fired).sort((a, b) => a.at - b.at)[0],
    fire: async (h) => { h.fired = true; t = h.at; h.fn(); },
  };
};
const names = (n) => Array.from({ length: n }, (_, i) => ({ name: `db${i}`, local: {}, remote: {} }));
const tracker = () => { const st = {}; let sched = null; return { st, get sched() { return sched; }, setStatus: (n, s, e) => { st[n] = { s, e }; }, onChange() {}, setSchedule: (x) => { sched = x; } }; };
const settings = (o = {}) => ({ mode: "scheduled", intervalMinutes: 60, jitterPercent: 25, retryMinutes: 5, ...o });

test("settings come from the environment, are clamped, and default to scheduled hourly sync", () => {
  assert.deepEqual(settingsFromEnv({}), { mode: "scheduled", intervalMinutes: 60, jitterPercent: 25, retryMinutes: 5, stallMinutes: 10 });
  assert.equal(settingsFromEnv({ SYNC_STALL_MINUTES: "0" }).stallMinutes, 1); assert.equal(settingsFromEnv({ SYNC_STALL_MINUTES: "500" }).stallMinutes, 120);
  assert.equal(settingsFromEnv({ SYNC_MODE: "LIVE" }).mode, "live");
  assert.equal(settingsFromEnv({ SYNC_MODE: "anything" }).mode, "scheduled");
  const s = settingsFromEnv({ SYNC_INTERVAL_MINUTES: "0", SYNC_JITTER_PERCENT: "90", SYNC_RETRY_MINUTES: "x" });
  assert.equal(s.intervalMinutes, 1); assert.equal(s.jitterPercent, 50); assert.equal(s.retryMinutes, 5);
  assert.equal(settingsFromEnv({ SYNC_INTERVAL_MINUTES: "99999" }).intervalMinutes, 1440);
});

test("the next round is a random moment between 45 and 60 minutes away, never later than the one-hour interval", () => {
  const s = settings();
  assert.equal(nextDelayMs(s, () => 0), 60 * MIN);                  // no jitter drawn: exactly the interval
  assert.equal(nextDelayMs(s, () => 0.9999999), Math.round(60 * MIN * (1 - 0.25 * 0.9999999)));
  for (let i = 0; i < 2000; i += 1) { const d = nextDelayMs(s); assert.ok(d >= 45 * MIN && d <= 60 * MIN, `delay ${d / MIN} min out of range`); }
  const spread = new Set(Array.from({ length: 50 }, () => nextDelayMs(s))); assert.ok(spread.size > 40, "it is really random");
  assert.equal(nextDelayMs(settings({ jitterPercent: 0 }), Math.random), 60 * MIN);
});

test("the first round starts at once, every database is replicated, then the next round is scheduled within the hour", async () => {
  const tm = fakeTimers(); const tr = tracker(); const seen = [];
  const sch = createSyncScheduler({ targets: () => names(7), tracker: tr, settings: settings(), rand: () => 0.5, ...tm,
    syncOnce: async (t) => { seen.push(t.name); return { pull: { docs_written: 2 }, push: { docs_written: 1 } }; } });
  sch.start();
  const r = await sch.round();                 // joins the round that start() began
  assert.equal(seen.length, 7); assert.equal(new Set(seen).size, 7);
  assert.equal(r.ok, true); assert.equal(r.written, 21); assert.equal(r.failed, 0);
  assert.ok(Object.values(tr.st).every((x) => x.s === "paused"));
  const n = tm.next(); assert.ok(n, "a next round is armed");
  assert.ok(n.ms >= 45 * MIN && n.ms <= 60 * MIN);
  assert.equal(sch.status().lastOk, true); assert.equal(tr.sched.nextAt, n.at);
});

test("when the round fails (offline) it retries in 5 minutes and stops hammering after three failures in a row", async () => {
  const tm = fakeTimers(); const tr = tracker(); let calls = 0;
  const sch = createSyncScheduler({ targets: () => names(20), tracker: tr, settings: settings(), concurrency: 1, ...tm,
    syncOnce: async () => { calls += 1; throw new Error("getaddrinfo ENOTFOUND couch.example"); } });
  sch.start(); const r = await sch.round();
  assert.equal(calls, 3, "gave up after three failures in a row instead of timing out 20 times");
  assert.equal(r.ok, false); assert.equal(r.aborted, true);
  assert.equal(tm.next().ms, 5 * MIN, "retry soon, not after an hour");
  assert.match(sch.status().lastError, /ENOTFOUND/);
  assert.ok(Object.values(tr.st).every((x) => x.s === "error"), "the screen shows the skipped databases as not synced");
});

test("a retry that works goes back to the hourly rhythm", async () => {
  const tm = fakeTimers(); let fail = true;
  const sch = createSyncScheduler({ targets: () => names(2), settings: settings(), rand: () => 1, ...tm,
    syncOnce: async () => { if (fail) throw new Error("down"); return {}; } });
  sch.start(); await sch.round();
  assert.equal(tm.next().ms, 5 * MIN);
  fail = false; const h = tm.next(); await tm.fire(h); await sch.round();
  assert.equal(sch.status().lastOk, true);
  assert.equal(tm.next().ms, 45 * MIN, "rand=1 -> the shortest delay of the window");
});

test("rounds never overlap; syncNow during a round joins it; syncNow when idle runs at once and re-arms the timer", async () => {
  const tm = fakeTimers(); let active = 0; let maxActive = 0; let rounds = 0; let release;
  const gate = () => new Promise((r) => { release = r; });
  let g = gate();
  const sch = createSyncScheduler({ targets: () => names(1), settings: settings(), ...tm,
    syncOnce: async () => { active += 1; maxActive = Math.max(maxActive, active); rounds += 1; await g; active -= 1; return {}; } });
  sch.start();
  const a = sch.syncNow(); const b = sch.syncNow();
  assert.strictEqual(a, b, "the same round is shared");
  release(); await a;
  assert.equal(rounds, 1); assert.equal(maxActive, 1);
  const armedBefore = tm.next();
  g = gate(); const c = sch.syncNow(); assert.equal(armedBefore.cancelled, true, "the waiting timer is replaced by this round");
  release(); await c;
  assert.equal(rounds, 2); assert.ok(tm.next() && tm.next() !== armedBefore);
});

test("stop cancels the timer; syncNow after stop does nothing; a scheduled (not immediate) start waits", async () => {
  const tm = fakeTimers(); let calls = 0;
  const sch = createSyncScheduler({ targets: () => names(1), settings: settings(), ...tm, syncOnce: async () => { calls += 1; return {}; } });
  sch.start({ firstDelayMs: 30_000 });
  assert.equal(calls, 0); assert.equal(tm.next().ms, 30_000);
  sch.stop(); assert.equal(tm.next(), undefined, "nothing left armed");
  const r = await sch.syncNow(); assert.equal(r.stopped, true); assert.equal(calls, 0);
});

test("a database that fails does not stop the others in the same round", async () => {
  const tm = fakeTimers(); const done = [];
  const sch = createSyncScheduler({ targets: () => names(5), settings: settings(), concurrency: 1, abortAfterFailures: 3, ...tm,
    syncOnce: async (t) => { if (t.name === "db1") throw new Error("denied"); done.push(t.name); return {}; } });
  sch.start(); const r = await sch.round();
  assert.deepEqual(done, ["db0", "db2", "db3", "db4"]); assert.equal(r.failed, 1); assert.equal(r.ok, false);
  assert.equal(tm.next().ms, 5 * MIN);
});

test("a database whose sync hangs is stopped after the no-progress limit; the round ends, the others still sync, retry in 5 min", async () => {
  const tm = fakeTimers(); const tr = tracker(); let cancelled = 0; const done = [];
  const sch = createSyncScheduler({ targets: () => names(3), tracker: tr, settings: settings({ stallMinutes: 10 }), concurrency: 1, ...tm,
    syncOnce: (t, ctx) => {
      if (t.name !== "db1") { done.push(t.name); return Promise.resolve({}); }
      ctx.cancel = () => { cancelled += 1; };
      return new Promise(() => {});                       // hangs forever, like a stalled upload
    } });
  sch.start();
  const roundP = sch.round();
  await new Promise((r) => setImmediate(r));
  const watchdog = tm.next(); assert.equal(watchdog.ms, 10 * MIN, "the watchdog is armed for 10 minutes");
  await tm.fire(watchdog);
  const r = await roundP;
  assert.equal(cancelled, 1, "the hung replication was told to stop");
  assert.deepEqual(done, ["db0", "db2"]); assert.equal(r.ok, false); assert.equal(r.failed, 1);
  assert.match(tr.st.db1.e, /no progress for 10 min/);
  assert.equal(tm.next().ms, 5 * MIN, "next try soon");
  assert.equal(sch.status().running, false, "the round is not stuck");
});

test("a slow sync that keeps making progress is never cut off (no-progress limit, not a total time limit)", async () => {
  const tm = fakeTimers(); let ctxRef; let finishSync; let cancelled = 0;
  const sch = createSyncScheduler({ targets: () => names(1), settings: settings({ stallMinutes: 10 }), ...tm,
    syncOnce: (t, ctx) => new Promise((resolve) => { ctxRef = ctx; ctx.cancel = () => { cancelled += 1; }; finishSync = () => resolve({}); }) });
  sch.start(); const roundP = sch.round();
  await new Promise((r) => setImmediate(r));
  const start = tm.now();
  for (let i = 0; i < 12; i += 1) {                         // 12 batches, 9 minutes apart: 108 minutes in total
    const w = tm.next(); assert.equal(w.at - tm.now(), 10 * MIN, "a full 10 minutes from the last batch");
    tm.advance(9 * MIN);                                    // time passes, below the limit
    ctxRef.progress();                                      // a batch moved
    assert.equal(w.cancelled, true, "the previous watchdog was replaced");
  }
  assert.ok(tm.now() - start >= 100 * MIN);
  finishSync(); const r = await roundP;
  assert.equal(r.ok, true); assert.equal(cancelled, 0, "never stopped");
});

test("real PouchDB against a server that accepts the connection and never answers: the round ends instead of hanging", async () => {
  const net = require("node:net"); const os = require("node:os"); const fs = require("node:fs"); const path = require("node:path");
  const PouchDB = require("pouchdb");
  const sockets = [];
  const hole = net.createServer((s) => { sockets.push(s); s.on("error", () => {}); });   // reads the request, never replies
  await new Promise((r) => hole.listen(0, "127.0.0.1", r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stall-"));
  const local = new PouchDB(path.join(dir, "local"));
  await local.put({ _id: "a", v: 1 });
  const remote = new PouchDB(`http://127.0.0.1:${hole.address().port}/db`);
  const sch = createSyncScheduler({
    targets: () => [{ name: "labfiles", local, remote }],
    settings: settings({ stallMinutes: 0.03 }),              // ~2 seconds for the test
    syncOnce: (t, ctx) => new Promise((resolve, reject) => {
      const h = t.local.sync(t.remote, { retry: false });
      ctx.cancel = () => h.cancel();
      h.on("change", () => ctx.progress()).on("complete", resolve).on("error", reject);
    }),
  });
  sch.start({ firstDelayMs: 3_600_000 });
  const t0 = Date.now();
  const r = await sch.syncNow();
  sch.stop();
  assert.equal(r.ok, false); assert.ok(Date.now() - t0 < 15_000, "finished within seconds");
  assert.match(sch.status().lastError, /no progress/);
  for (const s of sockets) s.destroy(); hole.close();
  await local.close(); fs.rmSync(dir, { recursive: true, force: true });
});
