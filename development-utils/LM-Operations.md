# LM operations guide (setup, backup, recovery, upgrade)

The laboratory module is part of the HMS app. There is no separate server, port, or second login.

## 1. First-time setup (Super Admin, once)
1. Sign in as the Super Admin. Open **Laboratory -> Configuration** and enter, in this order: categories, sample types, rejection reasons, templates (copy a generic starter if useful), then tests (each linked to an HMS lab test from Hospital Setup; prices are never entered here). Activate a test only when its configuration is complete.
2. **Configuration -> Report:** enter hospital name, laboratory name, address and footer (Latin letters only). Reports stay unbranded until you do.
3. **Configuration -> Label:** choose the sample label size.
4. **User Management:** create ONE technician (`Laboratory Technician`, tick laborders View, Create, Edit). Reception accounts that handle reports need `labreports` View (and Edit to confirm receipt). The Medical Superintendent and Accountant have no laboratory access.
5. **System Config -> Backup:** set the HMS backup folder to a USB drive or network share (LM backups follow it, see 2). Then open **Laboratory -> Lab Backup**, press **Back up now**, then **Test restore**.

## 2. Backup (the only copy of laboratory data)
Laboratory records are NOT synchronised to CouchDB or other PCs. They live in the `labtests` database on the Server PC; report PDFs live in `%APPDATA%\hospital-reception-management-system\server\lms-files`.
- Backups run every 24 h (default), keep 14, and a restore test runs every 7 days. Files go to a folder named `lms` inside the HMS backup folder (set in **System Config -> Backup**; the Lab Backup page only shows it). `dir` in the settings file overrides this and has no screen: edit the file and restart the app. Settings: `%APPDATA%\hospital-reception-management-system\server\lms-backup-config.json` (`enabled`, `intervalHours`, `keep`, `restoreTestEveryDays`, `dir`).
- **Point the folder at a USB drive or network share**, not the same drive as the live data. The dashboard, the Lab Backup page and System readiness warn if it is on the same drive.
- Watch **Dashboard -> Backup** (Super Admin): Healthy / Needs attention, last backup time.
- HMS Download Backup, HMS restore, cloud push and reset intentionally skip laboratory documents. Back up LM separately as above.

## 3. Recovery
1. Make sure the HMS server is running and you are signed in as the Super Admin.
2. **Lab Backup -> Restore missing data.** It adds only what is missing (records and PDF files) from the newest verified backup. It never overwrites an existing record; any that differ are listed and kept. Running it twice changes nothing.
3. After a full PC replacement: install HMS, restore HMS data, copy the LM backup folder back, then step 2.

## 4. Upgrading
Install the new build and start it. The first start adds views to the `_design/lms` document in `labtests` (additive; nothing is deleted). After upgrading from before Phase 3, tick Create and Edit on the technician account.

## 5. Security notes
- Anyone with Windows access to the Server PC can read the data files (true for all HMS data). Use Windows accounts and BitLocker.
- HMS serves HTTP on the LAN (inherited). Consider restricting the network or adding a TLS proxy.
- Pathologist approval is manual outside the software; the system only records that it was done, by whom and when.
- Refused access attempts and every laboratory action appear in **Audit** (Super Admin).

## 6. Troubleshooting
- Reception sees no report: the technician must approve (record), generate and publish it; a corrected result needs a new approval.
- "Version changed" messages: reload; someone else edited the record.
- PDF shows `?`: text contains non-Latin characters (not supported in the built-in PDF writer).
- Orders missing: Super Admin -> orders reconcile (catch-up also runs every 10 minutes).

## 7. Tests (developers)
`npm test` in `hospital-reception-management-desktop` (server, run on Node 24 and on Electron's Node 20) and `npm test` in `interface`. After UI changes run `npm run sync:client` from the repo root.

## Automatic failure recovery (background, no screen)

LM repairs interrupted or failed workflows by itself. There is no recovery page, menu or button.

- **What it covers:** order creation from HMS, sample registration and status changes, result submission and corrections, approval records, PDF generation, publishing, reception view/confirm.
- **Roll forward, never delete:** once a sample, result version or report version is written it stays. A failure in a later step (order lines, head pointer, audit entry) is completed by the background job. Report generation adopts an already-written version instead of making a second one. A PDF file that no version document references is discarded. Corrections and revocations keep every earlier version and audit entry.
- **Retry:** only temporary failures (network, timeout, busy database or file) are repeated, after about 5 s, 15 s, 45 s and 2 min (with jitter). Validation, permission, invalid sample type, medical result validation and missing manual approval are never retried. PDF generation and publishing are repeated only while the same approval is still current.
- **Journal:** `lms:op:*` documents (type `lms_operation`) in the `labtests` database hold ids, steps, retry count and error codes only. Finished entries are removed after 7 days; `unresolved` entries are kept.
- **Unresolved:** if automatic recovery cannot finish safely it stops, keeps all data, writes an audit entry `recovery.unresolved` (Super Admin audit view) and raises `recovery.unresolved` in the Super Admin dashboard data.

## Shared laboratory configuration (several computers, one hospital)

**What is shared.** The laboratory catalogue and everything needed to read a result: categories and subcategories, tests (with all their versions), result templates (with all their versions), sample types, rejection reasons, and the report and label settings. They live in their own database, `labconfig`, which holds **no patient data** and is replicated with the central HMS CouchDB (`hrms_labconfig`) exactly like the other shared HMS databases (settings, staff, doctors ...). Prices were never part of it: they stay in Hospital Setup (settings), which is already shared.

**What is not shared.** Orders, samples, results, reports (and their PDFs), the audit trail and the recovery journal stay in `labtests` on the Server PC. `labtests` is still never replicated (see `db/config.js`).

**A new laboratory computer (nothing to re-enter).**
1. Install the application and point it at the same central CouchDB as the other computers (`COUCH_DB_URI_PROD`), so the `admin`, `staff`, `settings` and `labconfig` databases replicate.
2. Start it and wait until System > Sync shows `labconfig` as caught up. The tests, categories, subcategories and templates appear on their own. Do **not** run the starter seed or create tests again: a test is identified by its code (`lms:test:<CODE>`), and a Hospital Setup test can be linked to only one laboratory test, so the application refuses duplicates.
3. Who may change what is unchanged: the technician reads the configuration; only the Super Admin changes it. A change by the Super Admin reaches every connected computer within seconds, and open Patient Registration screens reload the catalogue by themselves.
Desktop client computers (reception desks) talk to the Server PC and therefore always see that server's copy; they need no setup.

**Upgrading a computer that already has configuration.** Nothing to do. A few seconds after the server starts it copies the configuration still held in `labtests` into `labconfig` (after the first catch-up with the central database when sync is on, so the central version wins). It never deletes anything, never overwrites a document that is already shared, never copies patient data, and running it again changes nothing. The old copies stay in `labtests` as a safety net and are ignored from then on. The server log shows `[LM] shared configuration: N copied ...`.
Command-line check or migration of a data folder while the app is closed: `node server/scripts/migrate-lm-config.js` (dry run) and `--apply`.

**Status for the Super Admin.** `GET /lms/config/shared-status` shows how many configuration documents exist, any synchronisation conflicts, possible duplicates and the last migration. `POST /lms/config/shared-migrate` re-runs the migration (`{"dryRun": true}` only reports).

**Conflicts (rare).** If two computers change the same entry while they cannot reach each other, both edits are kept; every computer then shows the same one (chosen by the database, identically everywhere) and the other revision is listed under `conflicts` in the shared status. Edit the entry once more to settle it. Two different laboratory tests that point to the same Hospital Setup test are listed under `duplicates`; deactivate the extra one. Results already entered keep working: each result stores the test and template **version** it was entered against, and all versions are shared.

**Backup.** The LM backup includes both databases (the configuration is read from `labconfig` only) and a restore puts every document back into its own database. The HMS backup, restore, cloud push and reset tools do not touch `lms:` documents in either database.
