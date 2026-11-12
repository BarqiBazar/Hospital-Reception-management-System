# Laboratory Management System (LMS) module

The LMS is a **module of this application**, not a separate system: one Express 4 server, one login, one installer, the existing PouchDB/CouchDB infrastructure. Code lives in `hospital-reception-management-desktop/server/lms`, routes under `/lms`, screens in `interface/src/features/lms` and `interface/src/pages/lms`. Status: **Phase 2 of 6** (foundation and HMS order integration). Requirements: `LMS_Requirements_SRS.docx`, overridden by the project decisions in `LMS-MASTER-PROMPT.md` (pathologist approval is entirely manual and outside the software).

## Who can do what

| Account | LMS access |
|---|---|
| **Super Admin** (`req.user.role === "admin"`) | Everything: orders, audit, backup status/run/restore test/restore, order catch-up |
| **Laboratory Technician** (`staffRole: "lab_technician"`, one account) | Only what the Super Admin granted with flags: `laborders.view` (worklist). Cannot run backups, see audit or configure |
| **Receptionist** | Only finalized reports (flags `labreports.view`, `labreports.edit` = confirm receipt) - screens arrive in Phase 5. No other LMS access |
| **Medical Superintendent, Accountant, anyone else** | None (the Medical Superintendent is `staffRole: "admin"` and is **not** treated as the Super Admin) |

* One login: HMS `authenticateToken` runs first. HMS removes `permissions` from `req.user` for staff accounts and checks them against the signed token, so `server/lms/authorization/requirePermission.js` re-verifies the token (same secret) and reads the permissions from it. Nothing valid = no permissions.
* Only the **Super Admin** can create the technician role or grant/change lab permissions (`lms/authorization/staffGuard.js`, enforced in `staff.controller.js`; the User Management screen hides the role from others).
* Create the technician in **User Management**: role "Laboratory Technician", tick the laboratory rows. No desk is required.

## Data

All LMS data is in the existing **`labtests`** database (retired in HMS, so nothing else uses it). Rules for every document (enforced by `lms/database/lmsStore.js`, the only database access path):

* `_id` starts with `lms:`, `type` starts with `lms_`, `hospitalId` = the Super Admin `_id`;
* never uses the HMS field names `admin`, `adminId`, `createdBy`, `createdAt`, `category`, `customer`, `patient_ref` (so no HMS view picks it up);
* legacy documents without the `lms:` prefix are never read, changed or deleted.

| Document | `_id` | Purpose |
|---|---|---|
| `lms_order` | `lms:order:<HMS transaction _id>` | One order per billed laboratory visit. The deterministic id makes a duplicate physically impossible (409) |
| `lms_event` | `lms:evt:<time>:<rand>` | Integration log: order created / updated / cancelled / flagged / error |
| `lms_audit` | `lms:audit:<time>:<rand>` | Append-only LMS audit trail (not the shared HMS `audit` database) |

Design document `_design/lms` (views: `byTypeAndTime`, `ordersByTime`, `ordersByOrderNumber`, `ordersByPatientRef`, `auditByTime`, `eventsByTime`) in `server/designDocs/lms.design.js`.

**Replication: `labtests` is no longer synced** (`db/config.js`). LMS data stays on the Server PC and is never replicated to CouchDB or other computers. All other databases sync as before.

## HMS -> LMS order flow (in-process)

`transaction.controller.js` calls `lms.syncOrderSafe(tx)` after a fee is recorded, voided or deleted. It creates/cancels the order, never throws and never blocks billing. A catch-up job (30 s after start, then every 10 minutes, plus the Super Admin "Sync from HMS" button) re-examines the last 7 days of laboratory transactions. Billed tests now carry the stable catalogue id in `fee.tests[].id` (new transactions only). LMS never registers patients and never copies billing, card or contact data.
A void/delete cancels a received order; once laboratory work has started (later phases) it only flags the order for review.

## API (all under `/lms`, JSON, `Cache-Control: no-store`)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /me` | any signed-in | `{ role, permissions[] }` for the interface |
| `GET /orders?orderNumber=&patientRef=&status=received\|cancelled&limit=&skip=` | `lms.orders.view` | Newest first; exact lookups by HMS order number or patient id (`P-######`) |
| `GET /orders/:transactionId` | `lms.orders.view` | One order |
| `POST /orders/reconcile` `{days}` | `lms.sync.run` | 1-400 days; audited |
| `GET /audit?limit=&skip=` | `lms.audit.view` | Newest first |
| `GET /backup/status` | `lms.backup.view` | Settings, status, warnings, list |
| `POST /backup/run` | `lms.backup.manage` | Backup now + integrity check |
| `POST /backup/restore-test` | `lms.backup.manage` | Restore into a temporary database and compare |
| `POST /backup/restore` `{"confirm":"RESTORE"}` | `lms.backup.manage` | Adds only missing records/files; never overwrites |

Errors: `{ message, code }` (HMS convention plus a code). Internal errors never leak details.

## Backup and recovery

Because LMS data is not synced, it has its own backup (`server/lms/backup`), **on by default**: daily, keep 14, first run 60 s after start, written to a `lms/` folder **inside the HMS backup folder** (point that folder at a USB drive or network share). Each backup holds every `lms:` document, every private file (content-addressed, copied once) and a manifest with SHA-256 checksums, and is verified after writing. A restore test (weekly, and on demand) restores the newest backup into a temporary PouchDB, compares counts, revisions, content and file checksums, then deletes it. Status and warnings (no backup, stale, failed test, same drive as live data) appear in **Laboratory -> Lab Backup**, **System -> Data & Backup**, and the Go-Live readiness list.

HMS's own tools never touch LMS data: HMS Download Backup omits `lms:` documents, HMS Restore skips them (it overwrites without a revision check), the cloud push filters them out, and reset-local / `reset-to-base.js` do not delete them.
Note: HMS's own automatic backup scheduler is deliberately off (`server/index.js`); the LMS scheduler is the exception because its data is not synced.

## Tests

`node --test "server/test/**/*.test.js"` (from `hospital-reception-management-desktop`) runs HMS and LMS together; LMS tests are in `server/test/lms` and use a real temporary PouchDB, never an HMS database. Interface: `npm test --prefix interface`. The reception client UI is generated: run `npm run sync:client` after changing the desktop UI.
