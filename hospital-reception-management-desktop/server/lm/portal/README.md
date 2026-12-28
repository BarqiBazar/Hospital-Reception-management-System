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


## Second way: the online link, e-mailed after the data has synchronised (recommended)

The report's QR code holds an online link (`Report link prefix` + a 24-digit random number, document `lms:publink:<code>` in `labtests`).
When the report is **published**, that document is marked `released` and carries the PDF's file id; the PDF itself is mirrored to
`labfiles` (`lmsfile:<id>`, attachment `file.pdf`). Both databases replicate to CouchDB. The VPS service (`report-drop/online.js`)
watches CouchDB, and for every newly released link it e-mails the patient **once** and serves `https://<hospital>.sehatsys.com/r/<code>`.

```
publish -> local PouchDB (labtests + labfiles) -> scheduled sync round (at most ~1 hour) -> CouchDB -> VPS service -> e-mail + page
```

- The app does nothing extra: set **Configuration > Patient e-mail > Report link prefix** to `https://<hospital>.sehatsys.com/r/`.
- Sync is no longer continuous: see `SYNC_*` in `.env.example`. Reports are available online within about an hour of publishing;
  **Sync now** makes it immediate.
- Use ONE of the two ways per hospital. If the upload flow above is also configured, the VPS service sees that the upload already
  e-mailed the report and does not send a second e-mail.
- Check the whole chain against a test CouchDB with `node scripts/e2e-report-online.js` (see the header of that file).
