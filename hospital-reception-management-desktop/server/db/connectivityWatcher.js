/**
 * @module DB/ConnectivityWatcher
 *
 * Detects when the CouchDB server becomes reachable again (internet/LAN restored) and fires a
 * callback immediately, instead of waiting for the next scheduled sync round (see ./syncScheduler,
 * default 45-60 min). A hospital's internet can drop for hours; once it's back, the data it collected
 * offline should reach CouchDB within seconds, not within the hour.
 *
 * This only tracks UP-transitions (offline -> online). It does not replace the scheduled round, which
 * stays on as a backstop (covers a transient failure that isn't a connectivity drop, e.g. a single
 * conflicted document) — this just makes the common case ("internet came back") near-instant.
 */
const http = require("http");
const https = require("https");

/** One lightweight reachability probe: true if the server answers at all (even 401/404 counts — the
 * host is up), false on any network-level failure (DNS, refused, timed out). */
const probe = (url, timeoutMs) => new Promise((resolve) => {
  let target;
  try { target = new URL(url); } catch (e) { return resolve(false); }
  const client = target.protocol === "https:" ? https : http;
  const req = client.request(
    { hostname: target.hostname, port: target.port || (target.protocol === "https:" ? 443 : 80), path: "/", method: "HEAD", timeout: timeoutMs },
    (res) => { res.resume(); resolve(true); },
  );
  req.on("timeout", () => { req.destroy(); resolve(false); });
  req.on("error", () => resolve(false));
  req.end();
});

const createConnectivityWatcher = ({
  url,                            // the CouchDB base URL to probe
  onOnline,                       // () => void — called the moment a probe succeeds right after one or more failed probes
  checkIntervalMs = 15000,        // how often to probe while offline (or to confirm we're still online)
  timeoutMs = 5000,
  doProbe = probe,
  setTimer = (fn, ms) => setInterval(fn, ms),
  clearTimer = (t) => clearInterval(t),
  logError = () => {},
}) => {
  let timer = null;
  let online = null;              // null = not yet known, true/false once we've probed at least once
  let checking = false;

  const tick = async () => {
    if (checking) return;         // never overlap two probes
    checking = true;
    try {
      const reachable = await doProbe(url, timeoutMs);
      const wasOffline = online === false;
      online = reachable;
      if (reachable && wasOffline) {
        try { onOnline(); } catch (e) { logError("[Connectivity] onOnline handler failed:", e && e.message); }
      }
    } finally {
      checking = false;
    }
  };

  const start = () => {
    if (timer) return;
    tick();                       // learn the current state right away
    timer = setTimer(tick, checkIntervalMs);
    if (timer && timer.unref) timer.unref();
  };
  const stop = () => { if (timer) { clearTimer(timer); timer = null; } online = null; };
  const isOnline = () => online;

  return { start, stop, isOnline };
};

module.exports = { createConnectivityWatcher, probe };
