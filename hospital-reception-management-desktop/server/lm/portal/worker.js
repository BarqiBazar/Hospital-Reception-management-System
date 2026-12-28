/**
 * @module LM/Portal/Worker
 * Sends the outbox to the hospital's report service and retries until it works.
 *
 *  - runs at start, every 60 s, and when asked (`kick`); at most 3 jobs at once; a job left in `uploading` by a crash is re-queued at start
 *  - POST {apiBase}/api/reports with `Authorization: Bearer <key>`, 60 s timeout, over HTTPS only
 *  - 200/201 -> the result is written back (onResult) and the job is removed
 *  - 401 / 413 / 422 -> permanent: the job is marked `failed` with a clear message (no retry)
 *  - network error, timeout, 429, 5xx -> retried with exponential backoff 30 s, 1, 2, 5, 10, 30 min, then hourly, +0-20 % jitter. Never given up.
 *  - when the service answers `emailStatus: "pending"` (it is still sending the e-mail), the job becomes a "track" job that asks for
 *    the status later and writes the final e-mail status back.
 *  - the key, the patient's e-mail address and the PDF content are never logged.
 */
const BACKOFF_SECONDS = [30, 60, 120, 300, 600, 1800];
const HOUR_S = 3600;
const TIMEOUT_MS = 60 * 1000;
const TRACK_EVERY_MS = 5 * 60 * 1000;
const TRACK_MAX = 40;                         // about 3 hours of asking
const PERMANENT = new Set([401, 413, 422]);

/** Delay before retry number `n` (0-based) in milliseconds, with up to 20 % random jitter. */
const backoffMs = (n, rand = Math.random) => Math.min(BACKOFF_SECONDS[n] ?? HOUR_S, HOUR_S) * 1000 * (1 + rand() * 0.2);

const permanentMessage = (status, body) => {
  if (status === 401) return "The report service refused the key (wrong or missing). Check the key in Laboratory > Configuration > Patient report e-mail.";
  if (status === 413) return "The report PDF is too large for the report service (limit 25 MB).";
  const detail = body && typeof body.error === "string" ? body.error.slice(0, 200) : "";
  return `The report service rejected this report${detail ? `: ${detail}` : "."}`;
};

const createPortalWorker = ({ outbox, settings, readPdf, onResult, onFailed = async () => {}, fetchImpl = (...a) => fetch(...a), now = () => new Date(), rand = Math.random, logError = () => {}, parallel = 3, timeoutMs = TIMEOUT_MS }) => {
  let running = 0; let ticking = null; let timer = null; let online = null; let stopped = false;

  const headers = (key) => ({ "Content-Type": "application/json", Authorization: `Bearer ${key}` });
  const readJson = async (res) => { try { return await res.json(); } catch (e) { return null; } };

  const retryLater = (job, msg, delayMs) => outbox.update(job.reportId, (d) => { d.status = "queued"; d.attempts = (d.attempts || 0) + 1; d.lastError = msg; d.nextAttemptAt = new Date(now().getTime() + delayMs).toISOString(); return d; });

  /** One attempt for one job. Resolves; never throws. */
  const run = async (job) => {
    const cfg = settings.get();
    if (!cfg.apiBase || !cfg.apiKey) {                                        // not configured (yet): wait, without using up attempts
      await outbox.update(job.reportId, (d) => { d.status = "queued"; d.lastError = "The report service is not set up."; d.nextAttemptAt = new Date(now().getTime() + 60000).toISOString(); return d; });
      return;
    }
    await outbox.update(job.reportId, (d) => { d.status = "uploading"; return d; });
    try {
      if (job.mode === "track") return await track(job, cfg);
      const body = { reportId: job.reportId, mailbox: job.mailbox || cfg.mailbox, patient: job.payload.patient, reportTitle: job.payload.reportTitle, reportNo: job.payload.reportNo, sendEmail: !!job.sendEmail, expiresInDays: job.expiresInDays || 90 };
      if (!job.noPdf) body.pdfBase64 = (await readPdf(job)).toString("base64");
      const res = await fetchImpl(`${cfg.apiBase}/api/reports`, { method: "POST", headers: headers(cfg.apiKey), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
      if (res.status === 200 || res.status === 201) {
        const data = await readJson(res);
        if (!data || !data.uniqueId) { await retryLater(job, "The report service answered without a link.", backoffMs(job.attempts || 0, rand)); return; }
        await onResult(job, data);
        if (data.emailStatus === "pending") await outbox.update(job.reportId, (d) => { d.status = "queued"; d.mode = "track"; d.trackCount = 0; d.attempts = 0; d.lastError = null; d.nextAttemptAt = new Date(now().getTime() + TRACK_EVERY_MS).toISOString(); return d; });
        else await outbox.remove(job.reportId);
        return;
      }
      if (PERMANENT.has(res.status)) {
        const msg = permanentMessage(res.status, await readJson(res));
        await outbox.update(job.reportId, (d) => { d.status = "failed"; d.lastError = msg; d.failedAt = now().toISOString(); d.attempts = (d.attempts || 0) + 1; return d; });
        try { await onFailed(job, msg); } catch (e) { logError("[Portal] could not record a failed delivery:", e && e.message); }
        return;
      }
      await retryLater(job, `HTTP ${res.status}`, backoffMs(job.attempts || 0, rand));       // 429, 5xx and anything unexpected: retry
    } catch (e) {
      // Network error, timeout, unreadable PDF, or a failure while writing the result back: retry (the same reportId is idempotent on the service).
      await retryLater(job, e && e.name === "TimeoutError" ? "Timed out." : `${(e && e.cause && e.cause.code) || (e && e.code) || "Error"}: ${String((e && e.message) || "").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]").slice(0, 120)}`, backoffMs(job.attempts || 0, rand));
    }
  };

  const track = async (job, cfg) => {
    const res = await fetchImpl(`${cfg.apiBase}/api/reports/${encodeURIComponent(job.reportId)}`, { headers: headers(cfg.apiKey), signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
    if (res.status === 200) {
      const data = await readJson(res);
      if (data && data.uniqueId) await onResult(job, data);
      if (!data || data.emailStatus !== "pending" || (job.trackCount || 0) + 1 >= TRACK_MAX) { await outbox.remove(job.reportId); return; }
    } else if (res.status === 404 || PERMANENT.has(res.status)) { await outbox.remove(job.reportId); return; }
    await outbox.update(job.reportId, (d) => { d.status = "queued"; d.trackCount = (d.trackCount || 0) + 1; d.nextAttemptAt = new Date(now().getTime() + TRACK_EVERY_MS).toISOString(); return d; });
  };

  /** Start as many due jobs as there is room for and wait for them. Calls overlap safely (one pass at a time). */
  const tick = async () => {
    if (ticking) return ticking;
    ticking = (async () => {
      try {
        const room = parallel - running;
        if (room <= 0) return 0;
        const jobs = await outbox.due(room);
        running += jobs.length;
        await Promise.all(jobs.map((j) => run(j).catch((e) => logError("[Portal] job failed unexpectedly:", e && e.message)).finally(() => { running -= 1; })));
        return jobs.length;
      } catch (e) { logError("[Portal] outbox pass failed:", e && e.message); return 0; } finally { ticking = null; }
    })();
    return ticking;
  };

  const kick = () => { if (!stopped) setTimeout(() => { tick(); }, 50).unref?.(); };

  const start = async ({ intervalMs = 60000, onlineEmitter = null } = {}) => {
    stopped = false;
    try { await outbox.resetUploading(); } catch (e) { logError("[Portal] could not reset the outbox:", e && e.message); }
    timer = setInterval(() => { tick(); }, intervalMs);
    if (timer.unref) timer.unref();
    if (onlineEmitter && onlineEmitter.on) { online = () => { tick(); }; onlineEmitter.on("online", online); }
    tick();
  };
  const stop = () => { stopped = true; if (timer) clearInterval(timer); timer = null; };

  return { tick, kick, start, stop, run };
};

module.exports = { createPortalWorker, backoffMs, BACKOFF_SECONDS, PERMANENT };
