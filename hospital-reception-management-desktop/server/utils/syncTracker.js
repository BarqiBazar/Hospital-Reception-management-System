/**
 * Live CouchDB replication tracker. The db layer feeds replication events here; the System → Sync UI
 * polls a snapshot to show whether sync is active, which target (Test VPS / Production / Local / Custom),
 * and how much has synced vs. how much is still pending — per database and overall.
 */

const state = {
  enabled: false,
  env: "test",        // HMS_ENV this server runs as: "production" | "test"
  target: "",         // password-masked URL
  targetKind: "off",  // "test" | "production" | "local" | "custom" | "off"
  startedAt: null,
  dbs: {},            // name -> { status, written, pending, error, lastAt }
};

const maskUrl = (u) => (u || "").replace(/\/\/([^:@/]+):([^@/]+)@/, "//$1:•••@");

const classify = (u) => {
  try {
    const url = new URL(u);
    if (url.port === "5986") return "test";
    if (url.port === "5987") return "production";
    if (/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(url.hostname)) return "local";
    return "custom";
  } catch { return "custom"; }
};

function setTarget(url, env) {
  if (env) state.env = env;
  state.enabled = !!url;
  state.target = url ? maskUrl(url) : "";
  state.targetKind = url ? classify(url) : "off";
  state.startedAt = url ? Date.now() : null;
}

// A DB's replication produced writes (docs_written) and reports `pending` remaining (when available).
function onChange(name, docsWritten, pending) {
  const cur = state.dbs[name] || { status: "idle", written: 0, pending: 0 };
  state.dbs[name] = {
    ...cur,
    status: "active",
    written: (cur.written || 0) + (Number(docsWritten) || 0),
    pending: pending != null ? Number(pending) : (cur.pending || 0),
    error: null,
    lastAt: Date.now(),
  };
}

function setStatus(name, status, error) {
  const cur = state.dbs[name] || { written: 0, pending: 0 };
  state.dbs[name] = {
    ...cur, status,
    // "paused" with no error = caught up → nothing pending.
    pending: status === "paused" ? 0 : (cur.pending || 0),
    error: error || (status === "error" ? cur.error : null) || null,
    lastAt: Date.now(),
  };
}

function snapshot() {
  const dbs = Object.entries(state.dbs)
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const written = dbs.reduce((s, d) => s + (Number(d.written) || 0), 0);
  const pending = dbs.reduce((s, d) => s + (Number(d.pending) || 0), 0);
  const active = dbs.filter((d) => d.status === "active").length;
  const errored = dbs.filter((d) => d.status === "error").length;
  const lastAt = dbs.reduce((m, d) => Math.max(m, d.lastAt || 0), 0);
  return {
    enabled: state.enabled,
    env: state.env,
    target: state.target,
    targetKind: state.targetKind,
    startedAt: state.startedAt,
    dbs,
    totals: { dbCount: dbs.length, written, pending, active, errored },
    // Idle + no errors + nothing pending = fully synced.
    upToDate: state.enabled && dbs.length > 0 && active === 0 && errored === 0 && pending === 0,
    lastActivityAt: lastAt || null,
  };
}

// Compact startup progress for the loading screen: overall % pulled from CouchDB + whether we're caught
// up. On a fresh install pointed at a populated CouchDB, this climbs as the initial replication lands.
function progress() {
  const s = snapshot();
  const pulled = s.totals.written;
  const pending = s.totals.pending;
  const denom = pulled + pending;
  let percent;
  if (!s.enabled) percent = 100;                 // local-only → nothing to fetch
  else if (s.upToDate) percent = 100;            // caught up
  else if (denom > 0) percent = Math.min(99, Math.max(3, Math.round((pulled / denom) * 100)));
  else percent = s.startedAt ? 3 : 0;            // enabled but the first batch hasn't reported yet
  return {
    enabled: s.enabled,
    env: s.env,
    targetKind: s.targetKind,
    pulled,
    pending,
    dbCount: s.totals.dbCount,
    caughtUp: !s.enabled || s.upToDate,
    percent,
  };
}

module.exports = { setTarget, onChange, setStatus, snapshot, maskUrl, progress };
