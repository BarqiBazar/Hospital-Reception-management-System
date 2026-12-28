/**
 * @module LM/Portal/Service
 * Delivers a PUBLISHED laboratory report to the patient through the hospital's report service (link + e-mail).
 *
 *  - `enqueuePublished` is called when a report is published: it adds a job to the local outbox (and does nothing when the service is not set up)
 *  - `resend` is the staff "Resend e-mail" action (same reportId: the service never stores a second copy or sends a second e-mail by itself)
 *  - the worker (worker.js) uploads and retries; `onResult` / `onFailed` write the outcome onto the report document as `reportPortal`
 *  - only the link and the delivery status are stored on the report; the PDF stays in the laboratory's own file store
 *
 * `reportPortal` = { uniqueId, url, uploadedAt, expiresAt, emailStatus, emailSentAt, state, error }
 *   state: queued | uploaded | failed ; emailStatus: sent | pending | failed | not_requested | queued
 */
const { LmError } = require("../common/errors");

const EMAIL_RE = /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[A-Za-z]{2,}$/;
/** A valid e-mail address (lower-cased), or "" when there is none / it is not valid. */
const cleanEmail = (v) => { const s = String(v || "").trim().toLowerCase(); return s.length <= 120 && EMAIL_RE.test(s) ? s : ""; };

const createPortalService = ({ outbox, worker, settings, reports, files, audit, now = () => new Date(), logError = () => {} }) => {
  const ctxOf = (hospitalId, txId, lineNo) => ({ hospitalId, txId, lineNo: Number(lineNo) });

  const jobFor = ({ info, ctx, email, sendEmail, noPdf }) => ({
    reportId: info.reportId, mailbox: settings.get().mailbox, sendEmail: !!sendEmail && !!email, noPdf: !!noPdf, ctx, file: { id: info.file.id },
    payload: { patient: { name: info.patient.name || "Patient", ...(email ? { email } : {}) }, reportTitle: info.title, reportNo: info.reportNo },
  });

  /** A report was published: queue it. Never throws (a problem here must not undo the publication); it records the problem on the report instead. */
  const enqueuePublished = async ({ hospitalId, txId, lineNo }) => {
    if (!settings.configured()) return { skipped: true };
    try {
      const info = await reports.portalInfo({ hospitalId, txId, lineNo });
      if (info.portal && info.portal.uniqueId) return { skipped: true };                      // already delivered
      const email = cleanEmail(info.patient.email);
      const ctx = ctxOf(hospitalId, txId, lineNo);
      await outbox.upsert(jobFor({ info, ctx, email, sendEmail: !!email }));
      await reports.setPortal({ txId, lineNo, patch: { state: "queued", emailStatus: email ? "queued" : "not_requested", queuedAt: now().toISOString(), error: null } });
      worker.kick();
      return { queued: true, email: !!email };
    } catch (e) {
      logError("[Portal] could not queue a published report:", e && e.message);
      try { await reports.setPortal({ txId, lineNo, patch: { state: "failed", emailStatus: "failed", error: "The report could not be queued for the patient. Use Resend e-mail." } }); } catch (e2) { /* nothing more to do */ }
      return { queued: false };
    }
  };

  /** The staff action. `email` is the (possibly corrected) patient address; without a valid one only the link is made. */
  const resend = async ({ hospitalId, user, txId, lineNo, email, ownerOnly = false }) => {
    if (!settings.configured()) throw new LmError("LMS_PORTAL_OFF", "The patient report e-mail is not set up. Ask the administrator.", 409);
    const info = await reports.portalInfo({ hospitalId, user: ownerOnly ? user : undefined, txId, lineNo });     // reception: only the orders its own account created
    const typed = String(email || "").trim();
    let addr = cleanEmail(typed);
    if (typed && !addr) throw new LmError("LMS_VALIDATION", "That e-mail address is not valid.", 422, { field: "email" });
    if (!addr) addr = cleanEmail(info.patient.email);
    const delivered = !!(info.portal && info.portal.uniqueId);
    // Already stored on the service: ask again WITHOUT the PDF (it stays one stored copy). Otherwise upload it.
    await outbox.upsert(jobFor({ info, ctx: ctxOf(hospitalId, txId, lineNo), email: addr, sendEmail: !!addr, noPdf: delivered }));
    await reports.setPortal({ txId, lineNo, patch: { state: delivered ? "uploaded" : "queued", emailStatus: addr ? "queued" : (delivered ? (info.portal.emailStatus || "not_requested") : "not_requested"), error: null } });
    if (audit) { try { await audit.record({ hospitalId, user, action: "report.portal.resend", detail: { reportNo: info.reportNo, withEmail: !!addr } }); } catch (e) { /* the audit trail must not block */ } }
    worker.kick();
    return { queued: true, email: !!addr };
  };

  /** Worker callback: the service stored the report (or answered a status check). */
  const onResult = async (job, data) => {
    const c = job.ctx; if (!c) return;
    await reports.setPortal({ txId: c.txId, lineNo: c.lineNo, patch: {
      state: "uploaded", uniqueId: data.uniqueId, url: data.url, uploadedAt: data.createdAt || now().toISOString(), expiresAt: data.expiresAt || null,
      emailStatus: data.emailStatus || "not_requested", emailSentAt: data.emailSentAt || null, error: null,
    } });
  };
  const onFailed = async (job, message) => {
    const c = job.ctx; if (!c) return;
    await reports.setPortal({ txId: c.txId, lineNo: c.lineNo, patch: { state: "failed", emailStatus: "failed", error: message } });
  };

  /** The worker reads the PDF from the laboratory's own file store (integrity checked by the report service when it was written). */
  const readPdf = async (job) => files.read(job.file.id);

  /** Administrator: put every permanently failed job back in the queue (after the key or the setting was fixed). */
  const retryFailed = async () => {
    let n = 0;
    for (const j of await outbox.all()) if (j.status === "failed") { await outbox.update(j.reportId, (d) => { d.status = "queued"; d.attempts = 0; d.lastError = null; d.nextAttemptAt = now().toISOString(); return d; }); n += 1; }
    if (n) worker.kick();
    return n;
  };

  const overview = async () => { const c = await outbox.counts(); return { queued: c.queued, uploading: c.uploading, failedCount: c.failed, failed: await outbox.failed() }; };

  return { enqueuePublished, resend, onResult, onFailed, readPdf, retryFailed, overview, cleanEmail };
};

module.exports = { createPortalService, cleanEmail, EMAIL_RE };
