const { test } = require("node:test");
const assert = require("node:assert");
const security = require("../utils/security");

test("jwtSecretStrength rejects missing / weak / short secrets", () => {
  assert.equal(security.jwtSecretStrength("").ok, false);
  assert.equal(security.jwtSecretStrength(undefined).ok, false);
  assert.equal(security.jwtSecretStrength("secret").ok, false);           // well-known
  assert.equal(security.jwtSecretStrength("changeme").ok, false);
  assert.equal(security.jwtSecretStrength("short").ok, false);            // too short
  assert.equal(security.jwtSecretStrength("a".repeat(31)).ok, false);     // 31 chars
});

test("jwtSecretStrength accepts a strong secret", () => {
  const strong = "a".repeat(32);
  assert.equal(security.jwtSecretStrength(strong).ok, true);
  assert.equal(security.jwtSecretStrength(require("crypto").randomBytes(48).toString("hex")).ok, true);
});

test("template text is not a secret, however long it is", () => {
  for (const s of ["change-me-to-a-long-random-secret-at-least-32-chars", "CHANGEME-CHANGEME-CHANGEME-CHANGEME", "please_change_me_before_using_this_value"]) {
    assert.deepEqual(security.jwtSecretStrength(s), { ok: false, reason: "well-known" }, s);
  }
});

test("the shipped .env.example carries no sign-in secret", () => {
  const text = require("fs").readFileSync(require("path").join(__dirname, "..", ".env.example"), "utf8");
  const line = text.split(/\r?\n/).find((l) => l.startsWith("JWT_SECRET="));
  assert.equal(line, "JWT_SECRET=");
});

test("pruneWindow keeps only timestamps inside the window", () => {
  const now = 1_000_000;
  const win = 10_000;
  const times = [now - 20_000, now - 9_000, now - 1, now];
  const kept = security.pruneWindow(times, now, win);
  assert.deepEqual(kept, [now - 9_000, now - 1, now]);
});

test("isLocked reflects lockUntil vs now", () => {
  const now = 5000;
  assert.equal(security.isLocked({ lockUntil: 6000 }, now), true);
  assert.equal(security.isLocked({ lockUntil: 4000 }, now), false);
  assert.equal(security.isLocked({ lockUntil: 0 }, now), false);
  assert.equal(security.isLocked(null, now), false);
});

test("login limiter locks an IP after too many failed attempts (401)", () => {
  const mw = security.createLoginLimiter({ maxFailures: 3, windowMs: 60000, lockMs: 60000, maxAttempts: 100 });
  const runFail = () => {
    const listeners = [];
    const req = { _deviceIp: "10.0.0.5" };
    const res = { statusCode: 401, on: (ev, cb) => { if (ev === "finish") listeners.push(cb); }, status() { return this; }, json() { return this; } };
    let blocked = false;
    const next = () => { blocked = false; };
    // wrap to detect a 429 short-circuit
    res.status = (code) => { if (code === 429) blocked = true; return res; };
    mw(req, res, next);
    listeners.forEach((cb) => cb());   // fire res 'finish' -> records the 401 failure
    return blocked;
  };
  assert.equal(runFail(), false); // 1
  assert.equal(runFail(), false); // 2 -> reaches 3 failures, sets lock
  assert.equal(runFail(), false); // 3
  // 4th request should now be blocked (429) before reaching next()
  assert.equal(runFail(), true);
});

test("securityHeaders sets the expected headers", () => {
  const set = {};
  const res = { setHeader: (k, v) => { set[k] = v; } };
  let called = false;
  security.securityHeaders({}, res, () => { called = true; });
  assert.equal(called, true);
  assert.equal(set["X-Content-Type-Options"], "nosniff");
  assert.equal(set["X-Frame-Options"], "DENY");
});
