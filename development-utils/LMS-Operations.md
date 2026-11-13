# LMS operations guide (setup, backup, recovery, upgrade)

The laboratory module is part of the HMS app. There is no separate server, port, or second login.

## 1. First-time setup (Super Admin, once)
1. Sign in as the Super Admin. Open **Laboratory -> Configuration** and enter, in this order: categories, sample types, rejection reasons, templates (copy a generic starter if useful), then tests (each linked to an HMS lab test from Hospital Setup; prices are never entered here). Activate a test only when its configuration is complete.
2. **Configuration -> Report:** enter hospital name, laboratory name, address and footer (Latin letters only). Reports stay unbranded until you do.
3. **Configuration -> Label:** choose the sample label size.
4. **User Management:** create ONE technician (`Laboratory Technician`, tick laborders View, Create, Edit). Reception accounts that handle reports need `labreports` View (and Edit to confirm receipt). The Medical Superintendent and Accountant have no laboratory access.
5. **System Config -> Backup:** set the HMS backup folder to a USB drive or network share (LMS backups follow it, see 2). Then open **Laboratory -> Lab Backup**, press **Back up now**, then **Test restore**.

## 2. Backup (the only copy of laboratory data)
Laboratory records are NOT synchronised to CouchDB or other PCs. They live in the `labtests` database on the Server PC; report PDFs live in `%APPDATA%\hospital-reception-management-system\server\lms-files`.
- Backups run every 24 h (default), keep 14, and a restore test runs every 7 days. Files go to a folder named `lms` inside the HMS backup folder (set in **System Config -> Backup**; the Lab Backup page only shows it). `dir` in the settings file overrides this and has no screen: edit the file and restart the app. Settings: `%APPDATA%\hospital-reception-management-system\server\lms-backup-config.json` (`enabled`, `intervalHours`, `keep`, `restoreTestEveryDays`, `dir`).
- **Point the folder at a USB drive or network share**, not the same drive as the live data. The dashboard, the Lab Backup page and System readiness warn if it is on the same drive.
- Watch **Dashboard -> Backup** (Super Admin): Healthy / Needs attention, last backup time.
- HMS Download Backup, HMS restore, cloud push and reset intentionally skip laboratory documents. Back up LMS separately as above.

## 3. Recovery
1. Make sure the HMS server is running and you are signed in as the Super Admin.
2. **Lab Backup -> Restore missing data.** It adds only what is missing (records and PDF files) from the newest verified backup. It never overwrites an existing record; any that differ are listed and kept. Running it twice changes nothing.
3. After a full PC replacement: install HMS, restore HMS data, copy the LMS backup folder back, then step 2.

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
