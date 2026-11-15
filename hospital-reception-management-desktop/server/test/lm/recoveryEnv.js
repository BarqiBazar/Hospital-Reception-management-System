const { setup, H } = require("./phase5Env");

/** Fixtures only. Crash simulation: "the process dies" = every later database/audit write throws and nothing is recorded. */
const T0 = Date.parse("2026-11-12T10:00:00.000Z");
const dbDown = () => Object.assign(new Error("database is not open"), { status: 500 });
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });

const mk = async () => {
  const clock = { t: T0 };
  const s = await setup({ withRecovery: true, recoveryNow: () => new Date(clock.t) });
  const advance = (ms) => { clock.t += ms; };
  const sweep = () => s.recovery.sweep({ hospitalId: H });
  const docs = async (type) => (await s.store.allLmDocs()).filter((d) => d.type === type);
  const ops = () => docs("lms_operation");
  const audits = async (action) => (await docs("lms_audit")).filter((d) => d.action === action);

  // ---- crash simulation ----
  const real = { create: s.store.create, update: s.store.update, record: s.audit.record };
  const st = { dead: false, after: null, before: null };
  const dieIf = (spec, method, args) => spec && spec.method === method && spec.pred(...args);
  s.store.create = async (...a) => { if (st.dead) throw dbDown(); if (dieIf(st.before, "create", a)) { st.dead = true; throw dbDown(); } const r = await real.create(...a); if (dieIf(st.after, "create", a)) st.dead = true; return r; };
  s.store.update = async (...a) => { if (st.dead) throw dbDown(); if (dieIf(st.before, "update", a)) { st.dead = true; throw dbDown(); } const r = await real.update(...a); if (dieIf(st.after, "update", a)) st.dead = true; return r; };
  s.audit.record = async (...a) => { if (st.dead) throw dbDown(); return real.record(...a); };
  const crashAfter = (method, pred) => { st.after = { method, pred }; };
  const crashBefore = (method, pred) => { st.before = { method, pred }; };
  const restart = () => { st.dead = false; st.after = null; st.before = null; advance(1000); };
  const failNext = (obj, method, err, when = () => true, times = 1) => {
    const orig = obj[method]; let left = times;
    obj[method] = (...a) => { if (left > 0 && when(...a)) { left -= 1; throw err; } return orig.apply(obj, a); };
    return () => { obj[method] = orig; };
  };
  return { ...s, clock, advance, sweep, docs, ops, audits, crashAfter, crashBefore, restart, failNext };
};

module.exports = { mk, dbDown, busy, T0 };
