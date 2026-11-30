# Laboratory Module (LM)

The LM is a **module of this application**, not a separate system: one Express 4 server, one login, one installer, the existing PouchDB/CouchDB infrastructure. Code lives in `hospital-reception-management-desktop/server/lm`, routes under `/lms`, screens in `interface/src/features/lm` and `interface/src/pages/lm`. Status: **Phase 3 of 6** (HMS order integration, laboratory configuration, samples). Result entry (Phase 4), manual-approval status, PDF reports and the receptionist report workflow (Phase 5) and dashboards (Phase 6) are not built yet. Requirements: `LMS_Requirements_SRS.docx`, overridden by the project decisions in `LM-MASTER-PROMPT.md` (pathologist approval is entirely manual and outside the software).

## Who can do what

| Account | LM access |
|---|---|
| **Super Admin** (`req.user.role === "admin"`) | Everything: orders, audit, backup status/run/restore test/restore, order catch-up |
| **Laboratory Technician** (`staffRole: "lab_technician"`, one account) | Only what the Super Admin granted with flags on the existing `laborders` row: `view` (orders, samples, read-only configuration), `create` (register samples), `edit` (receive, process, reject). `create` and `edit` also need `view`. Cannot configure, run backups or see the audit |
| **Receptionist** | Only finalized reports (flags `labreports.view`, `labreports.edit` = confirm receipt) - screens arrive in Phase 5. No other LM access |
| **Medical Superintendent, Accountant, anyone else** | None (the Medical Superintendent is `staffRole: "admin"` and is **not** treated as the Super Admin) |

* One login: HMS `authenticateToken` runs first. HMS removes `permissions` from `req.user` for staff accounts and checks them against the signed token, so `server/lm/authorization/requirePermission.js` re-verifies the token (same secret) and reads the permissions from it. Nothing valid = no permissions.
* Only the **Super Admin** can create the technician role or grant/change lab permissions (`lms/authorization/staffGuard.js`, enforced in `staff.controller.js`; the User Management screen hides the role from others).
* Create the technician in **User Management**: role "Laboratory Technician", tick the laboratory rows. No desk is required.

## Data

All LM data is in the existing **`labtests`** database (retired in HMS, so nothing else uses it). Rules for every document (enforced by `lms/database/lmStore.js`, the only database access path):

* `_id` starts with `lms:`, `type` starts with `lms_`, `hospitalId` = the Super Admin `_id`;
* never uses the HMS field names `admin`, `adminId`, `createdBy`, `createdAt`, `category`, `customer`, `patient_ref` (so no HMS view picks it up);
* legacy documents without the `lms:` prefix are never read, changed or deleted.

| Document | `_id` | Purpose |
|---|---|---|
| `lms_order` | `lms:order:<HMS transaction _id>` | One order per billed laboratory visit. The deterministic id makes a duplicate physically impossible (409) |
| `lms_event` | `lms:evt:<time>:<rand>` | Integration log: order created / updated / cancelled / flagged / error |
| `lms_audit` | `lms:audit:<time>:<rand>` | Append-only LM audit trail (not the shared HMS `audit` database) |

Design document `_design/lms` (views: `byTypeAndTime`, `ordersByTime`, `ordersByOrderNumber`, `ordersByPatientRef`, `auditByTime`, `eventsByTime`) in `server/designDocs/lm.design.js`.

**Replication: `labtests` is no longer synced** (`db/config.js`). LM data stays on the Server PC and is never replicated to CouchDB or other computers. All other databases sync as before.

## HMS -> LM order flow (in-process)

`transaction.controller.js` calls `lm.syncOrderSafe(tx)` after a fee is recorded, voided or deleted. It creates/cancels the order, never throws and never blocks billing. A catch-up job (30 s after start, then every 10 minutes, plus the Super Admin "Sync from HMS" button) re-examines the last 7 days of laboratory transactions. Billed tests now carry the stable catalogue id in `fee.tests[].id` (new transactions only). LM never registers patients and never copies billing, card or contact data.
A void/delete cancels a received order; once laboratory work has started (later phases) it only flags the order for review.

## API (all under `/lms`, JSON, `Cache-Control: no-store`)

| Method and path | Permission | Notes |
|---|---|---|
| `GET /me` | any signed-in | `{ role, permissions[] }` for the interface |
| `GET /orders?orderNumber=&patientRef=&status=received\|cancelled&limit=&skip=` | `lms.orders.view` | Newest first; exact lookups by HMS order number or patient id (`THQ-KH-AAA-0001`, short form `AAA1`, or an earlier `P-######`) |
| `GET /orders/:transactionId` | `lms.orders.view` | One order |
| `POST /orders/reconcile` `{days}` | `lms.sync.run` | 1-400 days; audited |
| `GET /audit?limit=&skip=` | `lms.audit.view` | Newest first |
| `GET /backup/status` | `lms.backup.view` | Settings, status, warnings, list |
| `POST /backup/run` | `lms.backup.manage` | Backup now + integrity check |
| `POST /backup/restore-test` | `lms.backup.manage` | Restore into a temporary database and compare |
| `POST /backup/restore` `{"confirm":"RESTORE"}` | `lms.backup.manage` | Adds only missing records/files; never overwrites |

Errors: `{ message, code }` (HMS convention plus a code). Internal errors never leak details.

## Backup and recovery

Because LM data is not synced, it has its own backup (`server/lm/backup`), **on by default**: daily, keep 14, first run 60 s after start, written to a `lms/` folder **inside the HMS backup folder** (point that folder at a USB drive or network share). Each backup holds every `lms:` document, every private file (content-addressed, copied once) and a manifest with SHA-256 checksums, and is verified after writing. A restore test (weekly, and on demand) restores the newest backup into a temporary PouchDB, compares counts, revisions, content and file checksums, then deletes it. Status and warnings (no backup, stale, failed test, same drive as live data) appear in **Laboratory -> Lab Backup**, **System -> Data & Backup**, and the Go-Live readiness list.

HMS's own tools never touch LM data: HMS Download Backup omits `lms:` documents, HMS Restore skips them (it overwrites without a revision check), the cloud push filters them out, and reset-local / `reset-to-base.js` do not delete them.
Note: HMS's own automatic backup scheduler is deliberately off (`server/index.js`); the LM scheduler is the exception because its data is not synced.

## Tests

`node --test "server/test/**/*.test.js"` (from `hospital-reception-management-desktop`) runs HMS and LM together; LM tests are in `server/test/lm` and use a real temporary PouchDB, never an HMS database. Interface: `npm test --prefix interface`. The reception client UI is generated: run `npm run sync:client` after changing the desktop UI.

## Phase 3: laboratory configuration and samples

### Configuration (Super Admin creates and edits; the technician reads active entries only; prices never appear)
Everything starts **empty**: nothing medical is preloaded (a test asserts that a fresh install holds no categories, tests, templates, sample types, reasons or label settings). Entries are deactivated, never deleted. Screen: **Laboratory -> Configuration**.

| Item | Document | Rules |
|---|---|---|
| Categories | `lms:cat:<CODE>` | Tree: category -> subcategory -> subgroup (3 levels), unique codes (stored upper-case), no cycles; cannot be deactivated while active children or active tests use them |
| Sample types, rejection reasons | `lms:stype:<CODE>`, `lms:reason:<CODE>` | code + name + description + active; a sample type in use by an active test cannot be deactivated |
| Result templates | `lms:tpl:<CODE>` + immutable `lms:tplver:<CODE>:<n>` | Sections of fields (code, label, type, required). Types: whole number, decimal, percentage, text, dropdown, multiple choice, positive/negative. Structure only: units, decimals, options and ranges are set per test. A structure change makes a new version; a test keeps the version it is pinned to. Five generic **starter layouts** (no medical content) can be copied into an editable template; none is created automatically |
| Tests | `lms:test:<CODE>` + immutable `lms:testver:<CODE>:<n>` | Linked to exactly one Hospital Setup test (`hmsTestId`, one-to-one, immutable). Category, required sample type(s), template + pinned template version, per-field settings: label, unit, decimals, lowest/highest allowed value, options, text note, **reference ranges by gender and age** (age in years, maximum exclusive, overlapping ranges refused). A draft may be incomplete; activation needs a complete valid configuration. Content changes make a new version; activation does not |
| Label | `lms:cfg:label` | Width and height in mm (20-120 x 10-100) and which lines print; defaults 50 x 30 mm until saved |

**Prices** are read live from HMS Hospital Setup (`settings.labTests`) and shown read-only to the Super Admin. The laboratory stores no price anywhere: `lmStore` refuses any document containing a price-like field (`price`, `fee`, `amount`, `cost`, `charge`) at any depth, and a static test forbids building one. The only database handle added is one read-only query of the settings document. Add a new test or change a price in Hospital Setup, then configure the test here.

### Samples
* A sample `lms:sample:L-YYMMDD-NNNN` belongs to **one order** and to one or more of that order's tests (one tube can serve several tests; never several orders). The ID comes from a per-day counter (retried on conflict), is also the **Code 128** barcode value, and the HMS order number is the laboratory order number (no separate accession number).
* Registration needs: a configured **active** test for every ticked line; a sample type that every ticked test uses and does not already have; an order that is not cancelled; a **registered patient** (walk-in visits must be registered in HMS first); a collection time not in the future and not before the order.
* Status path, each step by the technician and recorded with who and when: `collected` -> `received` -> `processing` -> `completed`; rejection (reason required) from collected/received/processing. **Collection and receipt are separate steps.** A rejected sample's tests go back to "awaiting sample"; a replacement is registered with `replacesSampleId` (same type, only that sample's tests, each test replaced once; a shared sample can be replaced by several samples).
* A test line shows `awaiting_sample`, `partial_samples` (needs more sample types), or the lowest progress of its samples. The first sample moves the order to `in_progress`; from then on HMS changes to the order are **flagged for review**, never applied silently.
* Barcode scan: `GET /lms/samples/by-barcode/<id>` (a USB keyboard-style scanner types the ID into the scan box). Labels print through a hidden frame at the configured size; every ID encodes to a Code 128 barcode that an independent decoder reads back exactly (all 9,999 IDs of a day tested). A physical scanner and label stock still need one real scan to confirm.

### API added in Phase 3 (all under `/lms`)
| Method and path | Permission |
|---|---|
| `GET /config/{categories,sample-types,rejection-reasons,templates,tests,label,template-starters}`, `GET /config/templates/:code[/versions/:n]`, `GET /config/tests/:code` | `lms.config.view` (technician: active entries only) |
| `POST /config/{categories,sample-types,rejection-reasons,templates,tests}`, `POST /config/templates/from-starter`, `PUT /config/<kind>/:code`, `POST /config/<kind>/:code/active`, `PUT /config/label`, `GET /config/catalogue` | `lms.config.manage` (Super Admin only) |
| `GET /orders/:txId/detail`, `GET /samples`, `GET /samples/:id`, `GET /samples/by-barcode/:value`, `GET /samples/:id/label` | `lms.samples.view` |
| `POST /orders/:txId/samples` | `lms.samples.create` |
| `POST /samples/:id/{receive,start,complete,reject}` | `lms.samples.edit` |

Validation errors answer 400 `{ message, code: "LMS_VALIDATION", details: { field } }`; conflicts 409 (`LMS_CODE_EXISTS`, `LMS_ALREADY_MAPPED`, `LMS_IN_USE`, `LMS_VERSION_CONFLICT`, `LMS_ALREADY_SAMPLED`, `LMS_SAMPLE_TYPE_MISMATCH`, `LMS_TEST_NOT_CONFIGURED`, `LMS_WALKIN_NOT_ALLOWED`, `LMS_ORDER_CANCELLED`, `LMS_BAD_TRANSITION`, `LMS_ALREADY_REPLACED`).

### Upgrading an existing installation
The first start of this build updates the additive `_design/lms` document in `labtests` (adds views; nothing is deleted). An existing technician account has only `laborders.view`: the Super Admin ticks **Create** and **Edit** for that account in User Management (the preset for new technician accounts includes them). All new documents are `lms:` documents, covered by the LM backup, excluded from HMS backup/restore/cloud push/reset, and not replicated.
## Phase 4 - Result entry and validation (implemented, awaiting review)

Ends at `submitted`. Manual pathologist approval, finalization, PDF and delivery belong to Phase 5.

- **Data:** `lms:result:<tx>:<line>` (head: draft / submitted / correcting) and immutable `lms:resultver:<tx>:<line>:<n>`. The store refuses `update()` on any `*_version` document. A draft pins the test version (and so template version) current when it was created; corrections keep those pins.
- **Gate:** results can be entered only after every required sample of the test line is received.
- **Validation:** structural errors refuse even drafts; configured hard limits (min/max, precision, options, percentage 0-100) block submission; reference-range deviations are neutral warnings; ranges that cannot be applied are notices. Numbers are stored as typed text.
- **Drafts:** incomplete allowed, saved manually only (no autosave), optimistic concurrency via `expectedRev`.
- **Corrections:** submitted results are read-only. A correction needs a reason, creates a new version, and lists changed fields. It can be discarded. No route edits a submitted result or a version.
- **Search:** HMS order number, patient ID, or token. A token search requires token + desk (including `default`) + UTC month, because HMS tokens restart monthly per desk.
- **Permissions (existing `laborders` module):** view = search/read; create (+view) = drafts and submission; edit (+view) = corrections. MS and Accountant have none.
- **Routes:** `GET /lms/results/desks`, `GET /lms/results/search`, and under `/lms/orders/:id/lines/:lineNo/result`: `GET`, `GET versions/:n`, `POST check`, `PUT draft`, `POST submit`, `POST correction`, `PUT correction/draft`, `POST correction/submit`, `POST correction/discard`.
- **UI:** `/lms/results` (Navbar "Results"), `ResultsSearch`, `ResultEntryDialog`, `FormRenderer` entry mode; mirrored to the client with `npm run sync:client`.
- **Backup:** result heads and versions are in the LM backup and restore; HMS backup, restore, cloud push and reset skip them.

## Phase 5 - Manual approval record, PDF report, publication and reception delivery

Pathologist approval stays **outside the software**. The laboratory technician only *records* that it was completed; no signature, upload or pathologist account exists.

- **Flow:** `submitted` result -> `approve` (records user, time, optional note, and the result version seen via `expectedVersion`) -> `generate` (built-in, dependency-free PDF writer; Latin-1 only, other characters become `?` with a warning) -> `publish` -> reception `view` -> `confirm` receipt. Generation before approval, generating twice for one approval, approving a stale version, and approving while a correction is open are all refused (409).
- **Corrections:** a corrected result makes the old report `superseded` (reception sees "replaced", cannot open it) and needs a NEW approval and a new report number. Old PDFs are kept unchanged. A published report cannot be un-approved (`revoke` works only before publication, with a reason).
- **Report header:** hospital name, lab name, address and footer are entered by the Super Admin (Laboratory -> Configuration -> Report). Empty by default; nothing is invented. Non-Latin text is refused with a clear error. The PDF carries no prices or fees.
- **Data:** `lms:report:<tx>:<line>` (head) and immutable `lms:reportver:...`; PDFs live in the private folder `<appData>/hospital-reception-management-system/server/lms-files/` (hash-checked on every read; a tampered or missing file is never served). All are in the LM backup/restore; HMS backup, restore, cloud push and reset skip them.
- **Permissions:** `lms.reports.worklist` (laboratory technician: view worklist/PDF), `lms.reports.approve` (create+edit: approve/revoke/generate/publish), `lms.config.report` (Super Admin only). Reception uses the existing `labreports` module: **view** = list/download published reports (result values never included), **edit** = confirm receipt. MS and Accountant have no access.
- **Routes (under `/lms`):** `GET reports/worklist`, `GET|POST orders/:id/lines/:lineNo/report[/file|approve|revoke|generate|publish]`, `GET reports/desk`, `GET reports/desk/:id/:lineNo/file`, `POST reports/desk/:id/:lineNo/confirm`, `GET|PUT config/report`. No PUT/PATCH/DELETE exists on a report.
- **Audit:** `report.approve|revoke|generate|publish|view|download|confirm`, attributed from the session, never carrying result values.
- **UI:** `/lms/reports` (ReportsWorklist, ReportTab in configuration) and `/lms/lab-reports` (ReceptionReports); mirrored to the client with `npm run sync:client`.

## Phase 6 - Dashboards, hardening, operations

- **Dashboard** (`GET /lms/dashboard`, UI `/lms/dashboard`, Navbar "Dashboard"): read-only counts. Technician (`laborders.view`): work queues (awaiting approval record, approved but no PDF, PDF not published, published but not confirmed, open corrections, drafts, samples collected/received) plus today and the last 7 days. Super Admin adds 30-day totals, a 14-day daily series, activity per account (7 days), configuration completeness and backup health. Activity is counted from the audit trail; queues from live documents. No prices, no result values. Permissions: `lms.dashboard.view` (technician view) and `lms.dashboard.admin` (Super Admin).
- **Audit hardening:** `lms:audit` and `lms:evt` records are append-only (the store refuses to change them). Refused (403) requests by signed-in accounts are audited as `access.denied` (method + route only, no query or body), once per account and route per 5 minutes.
- **Operations:** see `development-utils/LM-Operations.md` (first-time setup, accounts, backup/restore, upgrade, troubleshooting, tests).

## Starter / demo catalogue (optional seed)

The module still ships **empty**. `server/scripts/seed-lm-starter.js` can load a STARTER catalogue through the normal configuration services (data in `server/lm/seed/`). Close the desktop app first (the database is locked while it runs), then from `hospital-reception-management-desktop/server`:

```
node scripts/seed-lm-starter.js --dry-run     # shows what would be created
node scripts/seed-lm-starter.js               # creates it (add --hospital <Super Admin _id> if there are several)
```

* **Idempotent and non-destructive:** anything whose code already exists (category, sample type, reason, template, test) is left untouched, so edits, new template versions and deactivations survive re-runs. Records created carry `source: "starter"` (a "Starter" tag shows in the Tests list).
* **Reference ranges are PROVISIONAL** (`provisional: true`, with a `basis` note): commonly published adult intervals, not verified for any analyser or population. The laboratory must review them. Ranges now also support optional critical limits (`criticalLow` / `criticalHigh`, reported as a CRITICAL warning that never blocks entry). Pregnancy- and method-specific limits are not selected automatically (HMS holds no pregnancy status): describe them in the range text note.
* **Prices are DEMO prices** written to Hospital Setup (`settings.labTests`) only for tests that are not already there (existing items and prices are never changed). The seed remembers what it set in `settings.labTestsDemo.prices`; the Hospital Setup tests tab shows "DEMO PRICE" until the Super Admin changes the price in Hospital Setup. The laboratory database still stores no price.
* Tests and sample types gained optional details: container, collection instructions, processing method, turnaround hours (tests) and container / collection instructions (sample types). All are editable in Laboratory -> Configuration.

## Outer report designs (presentation only)

Five professional blue layouts for the laboratory report PDF, all with the **official Government of AJK / District Headquarter Hospital letterhead**:
Blue Classic (default), Blue Modern, Blue Corporate, Blue Premium, Blue Clinical.

- **Separation.** `server/lm/reports/reportModel.js` prepares the clinical content once (values, units, reference ranges, flags, sample and approval facts). `reportDesigns.js` only decides where that content is drawn. `letterhead.js` draws the shared letterhead. `reportPdf.js` ties them together. Clinical result templates (`lm/config/templates.js`) and stored results are never read or written by a design, so switching design cannot change a result.
- **Letterhead.** Both emblems are the supplied files (`development-utils/ajkgovhealthlogoleft.jpg`, `...right.jpg`, copied unchanged to `server/lm/reports/assets/`), embedded as JPEG without re-encoding at their own aspect ratio, on **every page**. Heading lines: "Government of AJK - Health Department", "District Headquarter Hospital". Source resolution is 279x254 and 151x137 px (about 360 and 195 dpi at the printed size). Higher-resolution originals would improve professional offset printing of the right emblem.
- **Hospital text.** Existing LM report settings (Laboratory > Configuration > Report header): hospital name, laboratory name, address, footer note, plus optional **contact number** and **email** (Hospital Setup has no contact fields, so they live with the other report header text). Nothing is invented when a field is empty.
- **Technician.** Laboratory > Reports > **Choose Report Design**: five thumbnails, live preview of the real report in the selected design, Open/Print, Download PDF. The choice is also used when the PDF is generated. `GET /lms/orders/:id/lines/:n/report/preview?design=` renders on the fly from the stored result (nothing is written; audited as `report.preview`). A result without recorded manual approval is rendered clearly as **NOT APPROVED - preliminary** on every page.
- **Stored report.** `POST .../report/generate` accepts `design`; the design is stored on the immutable report version document. Reports generated before this feature have no `design` field and are unchanged.
- **Super Admin.** Report header tab > **Report designs**: sample of each design (invented data), default design, active/inactive per design (at least one active), **Restore default layouts**. Stored in the existing `lms:cfg:report` document as `defaultDesign` and `enabledDesigns`. Routes `GET/PUT /lms/config/report/designs`, `GET /lms/config/report/designs/:id/sample`, permission `lms.config.report`.
- **PDF writer.** `pdfWriter.js` gained colour, rectangles, JPEG embedding, absolute drawing, a per-page header hook and a customisable footer. Still dependency-free, A4, Helvetica (Latin-1 text only).
- **QR code on the report (2026-11-27).** `reportQr.js` draws one code at the top right of the first page of every report (all designs, stored, preview, sample, combined patient download), under the divider and beside the title block (`qrCorner` in `reportDesigns.js`; moved there from the bottom at the user's request). Centred title lines keep equal room on both sides, so long ones wrap. Classic and Premium keep every ordinary line where it was; Modern moves its report number and status left; Corporate shortens its title strip; Corporate and Clinical push the content below down (up to about 27 pt), so a few borderline reports gain a page. Plain text, no web address: hospital, report ID, patient ID, patient name, test, report date (approval date; submission date before approval), status. First line `LABORATORY REPORT` (a `word:` first line is read by phones as an address). Library: `qrcode` in `server/package.json` (run `npm install` in `server/`); squares are vectors (`canvas().fillRects`), so `pdfMerge.js` is unaffected.

### Report design chosen before result entry (per order)

- **Technician flow.** Opening a result for entry first shows **Select Laboratory Report Design** (five thumbnails, DEMO preview, Select, Continue) *above* the unchanged clinical result form, whenever the order has no usable saved design. The Super Admin's default is preselected. Afterwards the form shows a "Report design: X  Change" line. The step appears once per order, not per test.
- **Storage.** One small document per order, `lms:orderdesign:<txId>` (type `lms_order_design`: `design`, `selectedBy`, `selectedAt`, `history`). It holds no clinical field, and the synced order, results, templates and report versions are not modified. Report versions store the `design` they were generated with (historical reports keep it).
- **Resolution** (preview, PDF): explicit request, else the order's saved design if still active, else the hospital default (Blue Classic unless changed). A saved design that was later disabled is flagged `needsChoice`; the technician is asked to choose again, entered results are untouched.
- **API.** `GET/PUT /lms/orders/:id/design` (read: laborders view; save: result-entry permission `lms.results.enter`), `GET /lms/reports/designs/:design/sample` (DEMO PDF of an active design). Super Admin keeps `GET/PUT /lms/config/report/designs` and its sample route.
- **Super Admin UI.** Laboratory > Configuration > **Report Templates** (beside Templates, which still means the clinical result templates): thumbnails, full DEMO preview, default, active/inactive, restore defaults.
- **DEMO previews.** Invented data, diagonal "DEMO / SAMPLE REPORT" watermark and DEMO approval wording; they read and write no patient, order, sample, result or report document.

## Test pricing and payment display

- **One source of truth: Hospital Setup (`settings.labTests`).** Billing already prices every visit on the SERVER from this list (`utils/feeEngine.js`, `computeBill`; prices sent by the client are ignored) and stores a **snapshot** `{id, name, price}` per test in the transaction (`fee.tests`). That snapshot is what keeps old orders, tokens and receipts at the price they were billed. Laboratory Configuration does **not** keep a second price (that would create two sources and a double-charging risk); it edits this one, through one guarded, audited write (`saveCatalogue` in `lm/index.js`). Nothing was migrated or overwritten; the DEMO price marker is unchanged.
- **Tests tab.** Price (PKR) column ("No price set" tag), price field in the form, **New billable test (name + price)** (adds the item to Hospital Setup, then configures it), search and category / status / "no price" filters, Category and Subcategory columns. A price of 0 must be confirmed (`confirmZero`; error `LMS_ZERO_PRICE`). Routes: `POST /lms/config/catalogue`, `PUT /lms/config/catalogue/:id/price` (Super Admin).
- **Price list tab.** Department > Subcategory > Tests with prices and totals (sum of active, priced tests below; no category price is stored), search and filters, "no price" warning, Hospital Setup items not yet configured for the laboratory.
- **Payment vs laboratory status.** `utils/paymentSummary.js` derives total charges, discount, net payable, paid, programme share, remaining and status from the stored transaction (read-only). `GET /lms/orders` and `/lms/orders/:id` attach it as `payment`; the laboratory order list and order dialog show **Payment** and **Laboratory status** as separate columns. LM stores none of it.
- **Token.** The laboratory token (screen/graphic ticket, page format and raw ESC/POS) now lists each test with its price and the payment summary (total, discount, net payable, paid, remaining, status), receipt and cashier. It shows no laboratory status (2026-11-27); the live status is in the laboratory screens.
- **Balances (2026-11-26).** A laboratory fee may be saved unpaid or part paid and collected later in instalments (`server/utils/balance.js`). `paidAmount` / `fee.collected` still mean money taken AT BILLING; later payments are appended to `collections[]` on the same transaction (`collectedLater` is their sum), so nothing is back-dated. Only a transaction with the `balance` marker can be collected against. Every cash/revenue reader adds the payments by receipt date and receiver (index `collections/byDate`).
- **Still not supported:** per-test payments (every test of an order shares its payment status), a separate receipt number per instalment (the updated slip is reprinted), overpayment credit, undoing a collection. HMS fee collection stays record-only.
- **One QR on the lab receipt (2026-11-27).** `settings.labReceiptQr` = `report` (default) | `patient`, Super Admin only (`POST /settings/print`). `interface/src/utils/labReceiptQr.js` decides what the single code holds; it prints in the patient ID code's place (raster: the same 116-dot box, `utils/escposRaster.js` `box`). The link is compact: `/R/<base32 uuid><base32 token>` (`server/utils/reportUrl.js`).
- **Patient QR download (2026-11-26).** `GET /r/:code` or `/r/:txId/:token` (public, mounted before authentication; also alone on 127.0.0.1:8180): `controllers/publicReport.controller.js` checks payment (`paymentSummary`), then `reportService.releasedBundle` (every line released, current, no open correction; integrity-checked stored PDFs; `reports/pdfMerge.js` joins several). Token: `reports/reportLinks.js`. See LM-Operations.md section 7.

## Reception: grouped test picker, token submission, laboratory reports search

- **Registration picker.** `GET /lms/catalogue/registration` (any signed-in account of the hospital; not a laboratory permission) joins the Hospital Setup catalogue (the one price source) with the laboratory configuration: group (top-level category), subgroup, code, active. A configured test that is inactive is shown but not selectable; a Hospital Setup test the laboratory has not configured yet stays billable under "Not yet grouped". Screen: `LabTestPicker` (expand/collapse, search by name or code, group/subgroup filters, selected-test table with remove, total). Billing still prices every test on the server by name and now bills a duplicated test once.
- **Token.** Since 2026-11-27 the token (screen, A5/A4, ESC/POS) has **no** Submitted / Non-submitted lists and no total-tests count (removed on request): it lists the ordered tests once, with the snapshot prices in `fee.tests`, then the payment block. `GET /lms/orders/:id/token-status` (per-test submission state from the real sample workflow; submitted = a non-rejected sample exists) stays on the server because desks on an older version still call it; the current screens do not.
- **Reports.** `GET /lms/reports/desk/search` (`labreports.view`) lists every test line with its status: Pending, Processing, Pending Approval, Approved (released), Delivered, Cancelled. Only released reports carry a PDF (the stored design); View PDF / Download PDF / Print Report reuse the existing desk file route and print-js. Reception never receives raw result values. Before a report is released it can open only an on-the-fly preliminary copy stamped NOT APPROVED (nothing is stored); the stored report PDF is served only after the technician has recorded the approval and released it.
