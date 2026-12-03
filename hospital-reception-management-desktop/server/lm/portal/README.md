# Patient report e-mail (report service)

Every published laboratory report is sent, in the background, to the hospital's own **report service**. The service stores the PDF,
makes a private link, and e-mails the patient. The app never sends e-mail and never holds mail passwords.

```
publish report -> job in the LOCAL OUTBOX (database report_outbox, never replicated)
outbox worker  -> POST {REPORT_API_BASE}/api/reports   (retries until it works)
service        -> stores the PDF, e-mails the patient, answers with the link
app            -> writes `reportPortal` (link + e-mail status) onto the report document, removes the job
```

## Settings

Laboratory > Configuration > **Patient e-mail** (Super Admin only):

| Setting | Meaning |
|---|---|
| Report service address | `REPORT_API_BASE`, HTTPS only, e.g. `https://thq-khuiratta.sehatsys.com` |
| Secret key | `REPORT_API_KEY`. Saved in the private file `portal-settings.json` in the app data folder (never in a database, never replicated, never shown again: only its last 4 characters). A blank box keeps the saved key. |
| Mailbox | `REPORT_MAILBOX`, normally `labreport` |

The same three values can instead come from the environment variables `REPORT_API_BASE`, `REPORT_API_KEY`, `REPORT_MAILBOX` (the file wins).
**Never put the key in source code or in git.** Until the address and the key are set, the feature is off and nothing is queued.

## Behaviour

- **Patient e-mail** is an optional field in patient registration. No (or an invalid) address: the report is still uploaded and the link is made (`sendEmail: false`); staff can copy the link.
- **reportId** = the report number printed on the report (for example `RPT-R-1001-1-1`). It is the idempotency key: a retry, a restart or a resend never creates a second copy or a second e-mail.
- **Retries:** network error, timeout, 429, 5xx -> 30 s, 1, 2, 5, 10, 30 min, then hourly, +0-20 % jitter, never given up. 401 (wrong key), 413 (too large), 422 (refused) -> the job is `failed` with a clear message (Configuration > Patient e-mail shows it; "Try the failed ones again" re-queues them).
- A job left `uploading` by a crash is queued again at start. The worker runs at start, every 60 s, and right after a report is published; at most 3 uploads at once; 60 s timeout.
- When the service says `emailStatus: "pending"` the app asks again every 5 minutes until it is `sent` or `failed`.
- Only the **link and the delivery status** are stored on the report (`reportPortal`). The PDF stays in the laboratory's own file store. The patient's e-mail address is read from the patient record when needed and is not copied onto the report.
- The key, the patient's e-mail address and the PDF are never logged.

## Screens

- **Reports (laboratory)** and **Laboratory Reports (reception)**: a status chip (*Waiting to send*, *Sent to patient*, *Email pending*, *Failed, tap to retry*, *Link only*), **Copy link**, and **Resend email** (optionally with a corrected address).

## How to test

- Automated (no network): `node --test server/test/lm/portal.test.js server/test/lm/portalPublish.test.js server/test/patientController.test.js`
  covers backoff, retries, permanent errors, duplicates, pending tracking, crash recovery, idempotency, settings, queueing and resend.
- Against the real service, with a test patient e-mail: set the three settings, register a patient with your e-mail, finish and publish a report.
  The chip goes *Waiting to send* -> *Sent to patient*, the e-mail arrives, the link opens and the PDF is identical. To test offline, disconnect the
  internet, publish three reports (chips stay *Waiting to send*), reconnect: all three go out once each. A wrong key gives *Failed* with a clear message and does not retry.

## Files

`portalSettings.js` (settings + secret file), `outbox.js` (local queue), `worker.js` (upload, backoff, tracking), `portalService.js` (queue on publish, resend, write-back).
