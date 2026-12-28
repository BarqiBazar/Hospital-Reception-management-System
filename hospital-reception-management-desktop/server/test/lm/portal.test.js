/**
 * Patient report e-mail (report service): settings, outbox, retrying worker, and the service that queues a published report.
 * The report service itself is faked (a function standing in for fetch); nothing here touches the network.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const PouchDB = require("pouchdb");
const { makeTempDir, makeTempDb } = require("./helpers");
const { createPortalSettings, cleanBase, hashPassword } = require("../../lm/portal/portalSettings");
const { createOutbox } = require("../../lm/portal/outbox");
const { createPortalWorker, backoffMs, BACKOFF_SECONDS } = require("../../lm/portal/worker");
const { createPortalService, cleanEmail } = require("../../lm/portal/portalService");

const KEY = "k".repeat(40);
const BASE = "https://hospital-one.example.org";

/** A controllable clock shared by the outbox and the worker. */
const clock = (start = "2026-12-03T08:00:00.000Z") => { let t = new Date(start).getTime(); return { now: () => new Date(t), advance: (ms) => { t += ms; } }; };

const res = (status, body) => ({ status, json: async () => body, text: async () => JSON.stringify(body) });
const stored = (over = {}) => ({ duplicate: false, reportId: "R-1", uniqueId: "UID123", url: `${BASE}/UID123`, createdAt: "2026-12-03T08:00:01.000Z", expiresAt: "2027-03-03T08:00:01.000Z", emailStatus: "sent", emailSentAt: "2026-12-03T08:00:05.000Z", emailAttempts: 1, ...over });

const setup = async ({ configured = true, replies = [], delivered = [] } = {}) => {
  const tmp = await makeTempDb("portal", { withDesign: false });
  const dir = makeTempDir("portal-settings");
  const c = clock();
  const settings = createPortalSettings({ file: path.join(dir.dir, "s.json"), env: {} });
  if (configured) settings.save({ apiBase: BASE, apiKey: KEY, mailbox: "labreport", newPassword: "lock-pass-1" });
  const outbox = createOutbox({ db: tmp.db, now: c.now });
  const calls = []; const results = []; const failures = [];
  const queue = [...replies];
  const fetchImpl = async (url, opt) => {
    calls.push({ url, method: opt.method || "GET", headers: opt.headers, body: opt.body ? JSON.parse(opt.body) : null });
    const next = queue.length ? queue.shift() : stored();
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  };
  const worker = createPortalWorker({
    outbox, settings, now: c.now, rand: () => 0, fetchImpl, readPdf: async () => Buffer.from("%PDF-test"),
    onResult: async (job, data) => { results.push({ job: job.reportId, data }); }, onFailed: async (job, msg) => { failures.push({ job: job.reportId, msg }); },
  });
  const cleanup = async () => { await tmp.cleanup(); dir.cleanup(); };
  return { outbox, worker, settings, calls, results, failures, c, cleanup };
};
const job = (over = {}) => ({ reportId: "R-1", mailbox: "labreport", sendEmail: true, ctx: { hospitalId: "H", txId: "tx", lineNo: 1 }, file: { id: "f1" }, payload: { patient: { name: "Ali Khan", email: "ali@example.com" }, reportTitle: "CBC", reportNo: "RPT-1" }, ...over });

test("settings lock: the first save needs a lock password; afterwards nothing changes without it", () => {
  const dir = makeTempDir("portal-lock");
  try {
    let t = 0;
    const file = path.join(dir.dir, "p.json");
    const s = createPortalSettings({ file, env: {}, now: () => t });
    assert.equal(s.view().locked, false);
    assert.throws(() => s.save({ apiBase: BASE, apiKey: KEY }), /lock password/);
    assert.throws(() => s.save({ apiBase: BASE, apiKey: KEY, newPassword: "short" }), /at least 8/);
    assert.equal(s.configured(), false, "nothing saved by a refused save");
    s.save({ apiBase: BASE, apiKey: KEY, newPassword: "right-pass" });
    assert.equal(s.view().locked, true);
    const raw = fs.readFileSync(file, "utf8");
    assert.ok(!raw.includes("right-pass") && raw.includes("scrypt$"), "only a hash of the password is stored");
    assert.ok(!JSON.stringify(s.view()).includes("scrypt"), "the hash is never sent to a screen");
    assert.throws(() => s.save({ apiBase: "https://other.example.org" }), (e) => e.code === "LMS_PORTAL_LOCKED" && e.status === 403);
    assert.throws(() => s.save({ apiBase: "https://other.example.org", password: "wrong-pass" }), /Wrong lock password/);
    assert.throws(() => s.clearKey(), (e) => e.code === "LMS_PORTAL_LOCKED");
    assert.throws(() => s.verify("wrong-pass"), /Wrong/);
    assert.equal(s.verify("right-pass"), true);
    assert.equal(s.get().apiBase, BASE); assert.equal(s.get().apiKey, KEY);
    s.save({ apiBase: BASE, password: "right-pass", newPassword: "next-pass-2" });
    assert.throws(() => s.verify("right-pass"), /Wrong/);
    assert.equal(s.verify("next-pass-2"), true);
    for (let i = 0; i < 5; i += 1) assert.throws(() => s.verify("bad-guess"), /Wrong/);
    assert.throws(() => s.verify("next-pass-2"), (e) => e.status === 429, "blocked after 5 wrong passwords, even the right one");
    t += 15 * 60 * 1000;
    assert.equal(s.verify("next-pass-2"), true, "open again after 15 minutes");
    const viaEnv = createPortalSettings({ file: path.join(dir.dir, "none.json"), env: { REPORT_API_BASE: BASE, REPORT_API_KEY: KEY, REPORT_SETTINGS_LOCK_HASH: hashPassword("env-pass-1") } });
    assert.equal(viaEnv.view().locked, true);
    assert.throws(() => viaEnv.save({ apiBase: "https://other.example.org" }), (e) => e.code === "LMS_PORTAL_LOCKED");
  } finally { dir.cleanup(); }
});

test("backoff: 30 s, 1, 2, 5, 10, 30 min, then hourly, with up to 20 % jitter", () => {
  assert.deepEqual(BACKOFF_SECONDS, [30, 60, 120, 300, 600, 1800]);
  const none = (n) => backoffMs(n, () => 0) / 1000;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 50].map(none), [30, 60, 120, 300, 600, 1800, 3600, 3600, 3600]);
  for (let n = 0; n < 10; n += 1) { const lo = backoffMs(n, () => 0); const hi = backoffMs(n, () => 0.999999); assert.ok(hi >= lo && hi <= lo * 1.2 + 1, "jitter stays within 20 %"); }
});

test("settings: https only, the key is never shown, a blank key keeps the saved one, the environment is a fallback", () => {
  const dir = makeTempDir("portal-s");
  try {
    const file = path.join(dir.dir, "p.json");
    const s = createPortalSettings({ file, env: {} });
    assert.equal(s.configured(), false);
    const P = "lock-pass-1";
    assert.throws(() => s.save({ apiBase: "http://insecure.example.org", apiKey: KEY, newPassword: P }), /https/);
    assert.throws(() => s.save({ apiBase: "https://x.example.org/path", apiKey: KEY, newPassword: P }), /only the address/i);
    assert.throws(() => s.save({ apiBase: BASE, apiKey: "short", newPassword: P }), /key looks wrong/);
    const v = s.save({ apiBase: `${BASE}/`, apiKey: KEY, mailbox: "labreport", newPassword: P });
    assert.deepEqual(v, { apiBase: BASE, mailbox: "labreport", hasKey: true, keyHint: KEY.slice(-4), configured: true, locked: true, reportPrefix: "" });
    assert.ok(!JSON.stringify(s.view()).includes(KEY), "the screens never receive the key");
    s.save({ apiBase: BASE, apiKey: "", password: P });                     // blank = keep
    assert.equal(s.get().apiKey, KEY);
    assert.throws(() => s.save({ apiBase: BASE, mailbox: "Bad Box", password: P }), /mailbox/);
    const env = createPortalSettings({ file: path.join(dir.dir, "none.json"), env: { REPORT_API_BASE: BASE, REPORT_API_KEY: KEY, REPORT_MAILBOX: "notification" } });
    assert.equal(env.get().mailbox, "notification"); assert.equal(env.configured(), true);
    assert.equal(cleanBase(""), "");
  } finally { dir.cleanup(); }
});

test("worker: a stored report is written back and the job is removed; the request carries the key, the ids and the PDF", async () => {
  const t = await setup({ replies: [res(201, stored())] });
  try {
    await t.outbox.upsert(job());
    assert.equal(await t.worker.tick(), 1);
    assert.equal(t.calls.length, 1);
    const c = t.calls[0];
    assert.equal(c.url, `${BASE}/api/reports`); assert.equal(c.method, "POST");
    assert.equal(c.headers.Authorization, `Bearer ${KEY}`);
    assert.equal(c.body.reportId, "R-1"); assert.equal(c.body.mailbox, "labreport"); assert.equal(c.body.sendEmail, true);
    assert.equal(c.body.patient.email, "ali@example.com"); assert.equal(c.body.reportNo, "RPT-1");
    assert.equal(Buffer.from(c.body.pdfBase64, "base64").toString(), "%PDF-test");
    assert.equal(t.results.length, 1); assert.equal(t.results[0].data.url, `${BASE}/UID123`);
    assert.equal(await t.outbox.get("R-1"), null, "done jobs are removed");
  } finally { await t.cleanup(); }
});

test("worker: a duplicate answer (200) is a success, not an error", async () => {
  const t = await setup({ replies: [res(200, stored({ duplicate: true }))] });
  try {
    await t.outbox.upsert(job()); await t.worker.tick();
    assert.equal(t.results.length, 1); assert.equal(await t.outbox.get("R-1"), null);
  } finally { await t.cleanup(); }
});

test("worker: network errors, timeouts, 429 and 5xx are retried with backoff and NEVER given up; the same reportId is sent every time", async () => {
  const timeout = new Error("t"); timeout.name = "TimeoutError";
  const t = await setup({ replies: [new Error("fetch failed"), timeout, res(429, {}), res(503, {}), res(500, {}), res(502, {}), res(504, {}), res(201, stored())] });
  try {
    await t.outbox.upsert(job());
    const waits = [];
    for (let i = 0; i < 7; i += 1) {
      await t.worker.tick();
      const j = await t.outbox.get("R-1");
      assert.equal(j.status, "queued", "a retryable error leaves the job queued");
      assert.equal(j.attempts, i + 1);
      assert.ok(j.lastError && !j.lastError.includes(KEY));
      waits.push(Math.round((new Date(j.nextAttemptAt) - t.c.now()) / 1000));
      assert.equal(await t.worker.tick(), 0, "nothing runs before the retry time");
      t.c.advance(3600 * 1000 + 1000);
    }
    assert.deepEqual(waits, [30, 60, 120, 300, 600, 1800, 3600]);
    await t.worker.tick();                                                   // the eighth attempt succeeds
    assert.equal(await t.outbox.get("R-1"), null);
    assert.equal(t.results.length, 1);
    assert.ok(t.calls.every((x) => x.body.reportId === "R-1"), "every retry uses the same idempotency key");
    assert.equal(t.failures.length, 0);
  } finally { await t.cleanup(); }
});

test("worker: 401, 413 and 422 are permanent: the job fails with a clear message and is not retried", async () => {
  for (const [status, text] of [[401, /refused the key/i], [413, /too large/i], [422, /rejected this report: bad email/i]]) {
    const t = await setup({ replies: [res(status, { error: "bad email" })] });
    try {
      await t.outbox.upsert(job());
      await t.worker.tick();
      const j = await t.outbox.get("R-1");
      assert.equal(j.status, "failed"); assert.match(j.lastError, text);
      assert.equal(t.failures.length, 1);
      t.c.advance(24 * 3600 * 1000);
      assert.equal(await t.worker.tick(), 0, "a failed job is not tried again by itself");
      assert.equal(t.calls.length, 1);
    } finally { await t.cleanup(); }
  }
});

test("worker: a job without a PDF (resend) asks the service again without sending the file", async () => {
  const t = await setup({ replies: [res(200, stored({ duplicate: true }))] });
  try {
    await t.outbox.upsert(job({ noPdf: true }));
    await t.worker.tick();
    assert.equal(t.calls[0].body.pdfBase64, undefined);
    assert.equal(t.calls[0].body.sendEmail, true);
  } finally { await t.cleanup(); }
});

test("worker: while the service is still sending the e-mail ('pending') the job tracks it and records the final status", async () => {
  const t = await setup({ replies: [res(201, stored({ emailStatus: "pending", emailSentAt: null })), res(200, stored({ emailStatus: "pending", emailSentAt: null })), res(200, stored({ emailStatus: "sent" }))] });
  try {
    await t.outbox.upsert(job());
    await t.worker.tick();
    let j = await t.outbox.get("R-1");
    assert.equal(j.mode, "track"); assert.equal(t.results.at(-1).data.emailStatus, "pending");
    t.c.advance(6 * 60 * 1000); await t.worker.tick();
    assert.equal(t.calls[1].method, "GET"); assert.equal(t.calls[1].url, `${BASE}/api/reports/R-1`);
    j = await t.outbox.get("R-1"); assert.equal(j.mode, "track");
    t.c.advance(6 * 60 * 1000); await t.worker.tick();
    assert.equal(t.results.at(-1).data.emailStatus, "sent");
    assert.equal(await t.outbox.get("R-1"), null);
  } finally { await t.cleanup(); }
});

test("worker: a job left 'uploading' by a crash is queued again at start, and goes out once", async () => {
  const t = await setup({ replies: [res(201, stored())] });
  try {
    await t.outbox.upsert(job({ status: "uploading" }));
    assert.equal(await t.worker.tick(), 0, "an uploading job is not picked up by a normal pass");
    await t.worker.start({ intervalMs: 3600000 });
    await t.worker.tick();
    t.worker.stop();
    assert.equal(t.calls.length, 1, "exactly one upload");
    assert.equal(await t.outbox.get("R-1"), null);
  } finally { await t.cleanup(); }
});

test("worker: while the service is not set up jobs wait and no attempt is used up", async () => {
  const t = await setup({ configured: false });
  try {
    await t.outbox.upsert(job());
    await t.worker.tick();
    const j = await t.outbox.get("R-1");
    assert.equal(j.status, "queued"); assert.equal(j.attempts, 0); assert.equal(t.calls.length, 0);
  } finally { await t.cleanup(); }
});

test("worker: at most 3 jobs run at once", async () => {
  let active = 0; let peak = 0;
  const t = await setup({ replies: Array.from({ length: 6 }, () => async () => { active += 1; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 15)); active -= 1; return res(201, stored()); }).map((f) => f) });
  try {
    for (let i = 1; i <= 6; i += 1) await t.outbox.upsert(job({ reportId: `R-${i}` }));
    await t.worker.tick();
    assert.ok(peak <= 3 && peak >= 2, `peak ${peak}`);
    await t.worker.tick();
    assert.equal(t.results.length, 6);
  } finally { await t.cleanup(); }
});

// ---- the service that queues a published report ----
const fakeReports = (state) => ({
  portalInfo: async ({ txId, lineNo, user }) => { state.users.push(user); if (state.refuse) throw new Error("not yours"); return { reportId: `RPT-${txId}-${lineNo}`, reportNo: `RPT-${txId}-${lineNo}`, title: "CBC", patient: { name: "Ali Khan", patientRef: "P-000001", email: state.email }, file: { id: "f1" }, portal: state.portal || null }; },
  setPortal: async ({ patch }) => { state.portal = { ...(state.portal || {}), ...patch }; state.patches.push(patch); return state.portal; },
});
const svcSetup = async ({ email = "Ali@Example.com", configured = true } = {}) => {
  const t = await setup({ configured });
  const state = { patches: [], portal: null, email, users: [] };
  let kicks = 0;
  const svc = createPortalService({ outbox: t.outbox, worker: { kick: () => { kicks += 1; } }, settings: t.settings, reports: fakeReports(state), files: { read: () => Buffer.from("%PDF") }, now: t.c.now });
  return { ...t, svc, state, kicks: () => kicks };
};

test("service: a published report is queued with the patient's e-mail (lower-cased); without a valid e-mail only the link is made", async () => {
  const s = await svcSetup();
  try {
    assert.deepEqual(await s.svc.enqueuePublished({ hospitalId: "H", txId: "t1", lineNo: 1 }), { queued: true, email: true });
    let j = await s.outbox.get("RPT-t1-1");
    assert.equal(j.sendEmail, true); assert.equal(j.payload.patient.email, "ali@example.com"); assert.equal(j.payload.reportNo, "RPT-t1-1");
    assert.equal(s.state.portal.state, "queued"); assert.equal(s.kicks(), 1);
  } finally { await s.cleanup(); }
  for (const bad of ["", "not-an-email", "a@b"]) {
    const n = await svcSetup({ email: bad });
    try {
      assert.deepEqual(await n.svc.enqueuePublished({ hospitalId: "H", txId: "t2", lineNo: 1 }), { queued: true, email: false });
      const j = await n.outbox.get("RPT-t2-1");
      assert.equal(j.sendEmail, false); assert.equal(j.payload.patient.email, undefined);
      assert.equal(n.state.portal.emailStatus, "not_requested");
    } finally { await n.cleanup(); }
  }
});

test("service: nothing is queued while the report service is not set up", async () => {
  const s = await svcSetup({ configured: false });
  try {
    assert.deepEqual(await s.svc.enqueuePublished({ hospitalId: "H", txId: "t1", lineNo: 1 }), { skipped: true });
    assert.equal((await s.outbox.all()).length, 0); assert.equal(s.state.patches.length, 0);
    await assert.rejects(s.svc.resend({ hospitalId: "H", txId: "t1", lineNo: 1 }), /not set up/);
  } finally { await s.cleanup(); }
});

test("service: a failure to queue is recorded on the report and never thrown (the publication stays)", async () => {
  const s = await svcSetup();
  try {
    s.state.refuse = true;
    assert.deepEqual(await s.svc.enqueuePublished({ hospitalId: "H", txId: "t3", lineNo: 1 }), { queued: false });
    assert.equal(s.state.portal.state, "failed");
  } finally { await s.cleanup(); }
});

test("service: resend keeps one stored copy (no PDF once the report is on the service), validates a corrected address, and replaces a failed job", async () => {
  const s = await svcSetup({ email: "" });
  try {
    await assert.rejects(s.svc.resend({ hospitalId: "H", txId: "t4", lineNo: 1, email: "nope" }), (e) => e.status === 422);
    // first delivery not done yet -> the PDF travels with the job
    await s.svc.resend({ hospitalId: "H", txId: "t4", lineNo: 1, email: " Fixed@Example.com " });
    let j = await s.outbox.get("RPT-t4-1");
    assert.equal(j.noPdf, false); assert.equal(j.payload.patient.email, "fixed@example.com"); assert.equal(j.sendEmail, true);
    // delivered already -> resend asks the service again WITHOUT the PDF
    s.state.portal = { state: "uploaded", uniqueId: "U1", url: `${BASE}/U1`, emailStatus: "failed" };
    await s.outbox.update("RPT-t4-1", (d) => { d.status = "failed"; return d; });
    await s.svc.resend({ hospitalId: "H", txId: "t4", lineNo: 1, email: "fixed@example.com" });
    j = await s.outbox.get("RPT-t4-1");
    assert.equal(j.status, "queued"); assert.equal(j.noPdf, true);
    assert.equal((await s.outbox.all()).length, 1, "one job per report");
    // no address at all: link only
    const r = await s.svc.resend({ hospitalId: "H", txId: "t4", lineNo: 1 });
    assert.equal(r.email, false);
  } finally { await s.cleanup(); }
});

test("service: results and failures are written onto the report (reportPortal); the admin can retry failed jobs", async () => {
  const s = await svcSetup();
  try {
    await s.svc.enqueuePublished({ hospitalId: "H", txId: "t5", lineNo: 1 });
    const j = await s.outbox.get("RPT-t5-1");
    await s.svc.onResult(j, stored({ reportId: "RPT-t5-1" }));
    assert.equal(s.state.portal.uniqueId, "UID123"); assert.equal(s.state.portal.url, `${BASE}/UID123`); assert.equal(s.state.portal.emailStatus, "sent"); assert.equal(s.state.portal.state, "uploaded");
    assert.ok(!JSON.stringify(s.state.portal).includes("@"), "the patient's e-mail address is not copied onto the report");
    await s.svc.onFailed(j, "The report service refused the key");
    assert.equal(s.state.portal.state, "failed");
    await s.outbox.update("RPT-t5-1", (d) => { d.status = "failed"; d.lastError = "x"; return d; });
    assert.equal((await s.svc.overview()).failedCount, 1);
    assert.equal(await s.svc.retryFailed(), 1);
    assert.equal((await s.outbox.get("RPT-t5-1")).status, "queued");
  } finally { await s.cleanup(); }
});

test("cleanEmail accepts ordinary addresses only", () => {
  assert.equal(cleanEmail(" A.B+c@Mail.Example.com "), "a.b+c@mail.example.com");
  for (const bad of ["", "a", "a@b", "a b@c.com", "a@b.c", "<x>@y.com", `${"a".repeat(120)}@x.com`]) assert.equal(cleanEmail(bad), "");
});

test("the outbox is a separate local database file, never one of the replicated ones", () => {
  const cfg = fs.readFileSync(path.join(__dirname, "../../db/config.js"), "utf8");
  assert.match(cfg, /dbReportOutbox = openLocal\("report_outbox"\)/);
  assert.ok(!/syncDatabase\(dbReportOutbox/.test(cfg), "the outbox must not be replicated");
});

test("service: the laboratory resend does not apply the reception 'own orders only' rule, reception's does", async () => {
  const s = await svcSetup();
  try {
    const tech = { _id: "tech-1" }; const rec = { _id: "rec-1" };
    await s.svc.resend({ hospitalId: "H", user: tech, txId: "t9", lineNo: 1 });
    await s.svc.resend({ hospitalId: "H", user: rec, txId: "t9", lineNo: 1, ownerOnly: true });
    assert.deepEqual(s.state.users, [undefined, rec]);
  } finally { await s.cleanup(); }
});
