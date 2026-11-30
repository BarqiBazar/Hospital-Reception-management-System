# Memory — HRMS progress log

> Running record of what was done, decided, and deferred, so context survives across sessions.
> Newest entries at the top. See `Phases.md` for the plan and `Project-Status.md` for the status table.

## Committed and pushed (2026-11-30)

All work from 2026-11-29 and 2026-11-30 below went to `feature/lm-module` in one commit; "Nothing committed" in those
entries is now old. Installers were not rebuilt for it and `main` was not changed.

## Fixed paper: OPD on A5, laboratory token on thermal, lab report on A4 (2026-11-30)

- Rule `FIXED_SLIP_FORMATS` (`features/feecollection/printSlip.js`): General and Specialist OPD = A5, Laboratory =
  thermal. It beats the Super Admin's desk table, the machine override and preview buttons; Emergency keeps the policy.
  An A5 slip never falls back to the roll (the desk is told why). Report dialogs (`PagePrintDialog`) are unchanged.
- Each computer keeps two printers: `defaultPrinter` (receipt) and new `pagePrinter` ("A5 / A4 printer", Printer
  screen and the picker beside the preview). Without it, a page uses a chosen / default printer only if it is not thermal.
- Lab report: new `print-pdf` handler (server app and reception `main.js` + `preload.js`) prints the PDF on A4 to
  `pagePrinter`; none chosen, failure, or the laboratory desk app = the Windows print window as before.
- Checked: `interface/test/slipPaper.test.js`, isolated app run `D:\Projects\_live-test\paper_ui.js` (24 checks, prints
  recorded only). **Not checked: any real paper output**, including whether the silent A4 report print comes out
  non-blank (the user skipped the "Microsoft Print to PDF" check). If blank: send reports to the print window again.

## "ID:" on every registration slip, no "Lab No" on the laboratory token (2026-11-30)

- All three desks now write the patient ID as **`ID:`** (was `CRP:` on OPD and `B.No:` on Emergency; A5/A4 label `ID`).
- The laboratory token no longer prints **Lab No** (roll preview, raw printer, A5/A4): only the date is on that row. The
  token number is still saved and searchable; OPD and Emergency keep `Serial`.
- Checked by `interface/test/slipLabels.test.js` (builds the real slips) and a rendered picture of them. Not printed on paper.
- Seen, not changed: the Emergency roll preview shows CNIC (and Brought By) twice (`PatientHistorySheet.jsx`).

## Patient phone number on all reception tokens (2026-11-30)

- Cause: the visit already saved `patient_phone`; no token layout read it, and the live preview did not pass it.
- Added a **Phone** line just above CNIC in `thermalSlip.PatientBlock`, `escposSlips.patientLines` and `PageSlip`;
  `previewTxn` sends the typed number, else the chosen patient's. **User decision: shown only when there is a number
  (like CNIC), no "N/A"** (this replaced the written requirement). No server / database change; `FeeReceipt` already
  did this. Printer test slip has a sample number.
- Verified: server 840, interface 216, check:sync; live isolated app `phone_check.js` (4 desks, with / without a
  number: preview, slip window 80/A5/A4, page print, reprint, View details) all pass after fixing two mistakes in the
  test itself; raw thermal printer data checked in text mode and as the drawn picture. Not tried on a real printer.
- Installers not rebuilt. Nothing committed.

## Desk buttons follow User Management again (2026-11-29, later the same day)

**Supersedes "every account sees all four desks" in the entry below.** User request: the admin controls the desk.

- Registration shows exactly the desks ticked in **User Management → OPD Desk Access**
  (`utils/receptionDesks.registrationDesks`), the row also with one button; nothing ticked = General OPD, supervisors
  all four. The server desk check in `createTransaction` is back (403 for a desk that is not ticked).
- So an account orders a lab test only if **Laboratory is ticked**. Visibility rule unchanged: such an account also
  sees all lab bills and can collect / print their report QR (the user was told); the Laboratory Reports list stays
  own-account only.
- "Multiple desks" now saves in button order, so General OPD is the main desk (`opdType`) whenever ticked.
- A desk change shows after that person signs in again (the server applies it at once).
- Verified: server 840, interface 216, check:sync; live `nav_check.js` 85/86 (the miss was test data: CBC needs a
  field chosen) and `desk_ui.js` 92/92 on the isolated app, including the admin changing desks in the real screen.
- The 1.2.0 installers still show all four desks (not rebuilt). Nothing committed.

## Four desk buttons on every account; version 1.2.0 Windows installers (2026-11-29)

**Supersedes the "Visit | Lab test" switch, the Registration dropdown and the per-desk registration limit below.**
User requests after trying the app:

- Every account that can register sees all four desk buttons and may register at any of them (server desk check in
  `createTransaction` removed). It starts on its own desk (`opdType`). **Visit / Lab test is gone**; a lab test is
  ordered with the **Laboratory** button. `originDesk` is now the account's own desk (`opdScope.homeDeskOf`),
  server-derived; the ordering account may always collect / print the QR for its own lab order.
- What the desk assignment still does: `canSeeLabVisit` / `canHandleLabBilling` - only an account assigned the
  Laboratory desk (or none) sees and handles other accounts' lab visits.
- Laboratory Reports is under **Reports** on General OPD accounts (own desk General, even with all desks assigned);
  other desks keep the top tab.
- Found on this PC: `reception_general`, `_emergency`, `_specialist` have `labreports.view` switched off (saved
  27 Nov), which is why the page was missing. The user switches it on in User Management.
- Installers: 1.2.0, Windows x64, **no keys / website** (those PCs can never update by themselves), built from the
  uncommitted working tree in `D:\Projects\_hrms-build-1.2.0`; files in `D:\Projects\HRMS-Windows-Builds\1.2.0`.
  NOT done: installing a setup file, real printer, phone scan. Nothing committed.
- **Fixed a startup crash of the installed server app** ("Cannot find module 'compression'": `server/index.js` runs
  from app.asar and plain-required a server-only package; present since August, so the **1.1.0 server installer does
  not start** - confirmed by listing its app.asar; 1.0.2 very likely too, not checked).
  Guard: `server/test/packagedRequires.test.js`.
  A headless server test is not enough (it loads from `resources/app/server`): always start the packaged **app**.
- Verified: server 840, interface 214; live `desk_ui.js` 88/89 (the miss was the test's expected heading),
  `nav_check.js` 62/62 on the dev build and 62/62 on the packaged server app.

## Laboratory orders from the General, Emergency and Specialist desks (2026-11-29)

Request: these desks order lab tests and see only their own reports; Laboratory desk and Super Admin unchanged.
User decisions: General Reception = General OPD (one desk); the ordering desk takes the money; Emergency lab
tests cost the normal lab price (Emergency visits stay free); a report is visible to the **account** that ordered
it (the existing rule), not the whole desk.

- Registration on those three desks has a **Visit | Lab test** switch. "Lab test" is the laboratory form; the
  visit is an ordinary laboratory one (category, price, token series, queue) plus `originDesk` on the visit and
  the LM order (outside the change fingerprint). The server checks the account may work that desk
  (`opdScope.mayOrderLabFrom`). Lab lists show "Ordered from <desk>"; older orders show nothing.
- `balance.canHandleLabBilling` also allows the ordering account (balance, receipt search, report QR).
- `balance.canSeeLabVisit`: a receptionist who does not work the laboratory desk no longer sees other accounts'
  laboratory visits (patient history, status tabs, transaction report, queue, duplicate reply, handover mark,
  token status). Super Admin, MS, Accountant, laboratory desk and unassigned receptionists are unchanged.
- Unchanged: Laboratory desk sees only its own orders' reports; the ordering account can open the NOT APPROVED
  preview before release.
- Verified: server 839, interface 211 tests, check:sync clean; live isolated run (`_live-test/desk_ui.js`,
  port 18100) 85/85 twice (one earlier pass stopped at the first report screen; its message was not kept).
  NOT done: real printer, phone scan, client/laboratory installers. Update the **server PC first** (an older
  server refuses these desks' lab orders). Nothing committed.
- Follow-up the same day (user request): on a **General OPD only** receptionist account, Laboratory Reports is under
  the **Reports** menu (first item) instead of a top bar tab (`utils/receptionDesks.isGeneralOpdOnly`; no desk set
  counts as General). Emergency, Specialist, Laboratory, multi-desk accounts and Super Admin keep the tab.
  Verified: server 839, interface 214, `_live-test/nav_check.js` 13/13.
- Second follow-up (user request): the page's **Register for: Visit | Lab test** buttons are gone. The top bar's
  **Registration** item is now a dropdown (Register for Visit / Register for Lab test, `?for=lab`) on every account
  with a General, Emergency or Specialist desk, Super Admin / MS included; a Laboratory-only account keeps the plain
  link. The "Working desk" buttons are unchanged; switching desk goes back to the visit form.
  Verified: server 839, interface 215, live `desk_ui.js` 85/85 and `nav_check.js` 30/30.

## Windows-only build of 1.1.0 (2026-11-27)

On request, Windows installers only, built from commit `1e0e243` (includes the laboratory token change below).
No code changed; the Linux code is still there. Built **without signing keys or website address**: the Updates
screen shows "not set up", and PCs installed from these files **can never update by themselves**.

- Files: `D:\Projects\HRMS-Windows-Builds\1.1.0\` (Server, Client, Laboratory, `SHA256SUMS.txt`), unsigned.
- Built in a separate clone, `D:\Projects\_hrms-build-1.1.0`, with the `electron-builder` command from
  `scripts/release.js`, because `npm run release` refuses without keys.
- Verified: server 824, interface 210 tests (one removed with the token change), version and sync checks; no
  settings files or keys inside any app; packaged server run headless on port 18100 with temporary data.
- NOT done: installing any setup file, upgrade from 1.0.2, new screens clicked through.

## Laboratory token: submission sections removed (2026-11-27)

On request, the laboratory reception token no longer prints **Submitted Tests, Non-Submitted Tests or a
total-tests count** in any format (thermal, screen preview, A5/A4). The tests are listed once with their
prices, then the payment summary. Display only: no data, billing, sample or report change. The reception
screens no longer call `token-status` (the route stays for older desks); `utils/submissionSummary.js` is
deleted. Mirrored to the client and laboratory apps. Not committed, and not yet in any installer.

## Gap-fix pass: dashboard, lab receipt, ledger, login IP, branding (2026-07-23)

Six gaps fixed across server-app interface (synced to client). All builds pass; 24 server tests pass.
- **Super Admin dashboard** (`MSWorkspace.jsx`): the Staff Presence & Workload **table is hidden for
  Super Admin** (`extended`) — replaced by the per-user workload bar chart; Row 4 collapsed to Team &
  Roles. MS keeps the table unchanged.
- **Laboratory** renamed from "Laboratory OPD" → **"Laboratory"** (ReceptionRegistration, Registration-
  Workspace, TransactionsDataTable, StaffForm). `LabTicket.jsx` **rebuilt as a narrow thermal RECEIPT**
  (modeled on FeeReceipt) — test NAMES only, no results column, **no fees on the patient copy** (fees stay
  on the on-screen receptionist panel). ReceiptModal uses a receipt-sized sheet + "Print Receipt" for lab.
- **Employee ledger (NET-NEW)** — see [[hrms-employee-ledger]]. New `dbLedger` + `ledger.controller.js` +
  `ledger.routes.js`; `saveClosing` calls `reconcileClosingLedger`. Day-close UI (`Reconciliation.jsx`)
  converted from desk cards → **DataTable + per-desk close Dialog** (transactions action+dialog pattern),
  with a **Balance owed** column and settle-payment. New `/ledger` (accountant/MS/SA) + `/my-ledger`
  (receptionist self, read-only) pages; `LedgerBook.jsx` serves both.
- **Login server IP** (`Login.jsx`): field **hidden by default** showing the saved static IP; a "Change"
  toggle reveals an editor with Save (persists to electron-store immediately) + auto-detect.
- **Branding**: new `components/common/SlipBrandFooter.jsx` (DoonKhav (Pvt) Ltd + doonkhav.com link,
  inline-styled) stamped on every slip/receipt/report; `ReportFooter.jsx` old "Barqi Bazar" vendor line
  replaced with DoonKhav.

## Minimized UI + deleted old-model data (Phase 6 cleanup, early) ✅ (2026-07-21)

- **Navbar minimized.** Reception: Home · Registration & Fees · Patients · Transactions · Printer.
  Reports/Expenses gated to accountant/MS. Hospital Setup + User Management + System = Super Admin only.
  Removed for now: Front Desk group (appointments/queue), Doctor Schedule, Configuration (opds/visit-
  categories/lab-tests/procedures/locations/doctors), Expense Categories, Staff Overview.
- **Collection = General OPD only** — `TYPES` reduced to `opd`; lab/procedure/health-card desks retired
  (type selector auto-hidden with one type).
- **Old-model data deleted + re-seeded clean.** build-seed now has NO lab tests / procedures / visit
  categories / doctors; OPDs = General/Emergency/Specialist. Sample txns = General (fixed 20) + Emergency
  (free). seed-massive rewritten: no doctor/lab/procedure/cat deps, only General+Emergency txns using
  settings.opdFee, patient-snapshot fields included. reset-to-base wipes the old DBs.
- **Verified after re-seed:** labtests/procedures/visitcategories/doctors = **0**; 3 OPDs, 352 patients,
  ~2684 txns (general+emergency only), 53 expenses. Both apps build; 24 tests pass. App relaunched on :8100.

## Phases 3 & 4 — Specialist + Emergency desks ✅ (2026-07-21)

Each receptionist now lands on their own desk by `opdType` (Home.jsx passes deskType to
ReceptionRegistration, which is now desk-aware: general | specialist | emergency).
- **Specialist desk**: patient (search/register) + **Specialty dropdown** (from settings.specialtyTypes,
  fee auto) + **typed Doctor Name** → Out-Door Patient Ticket (badge SPECIALIST OPD, consultant line =
  specialty · Dr. name). category.code = "specialist".
- **Emergency desk**: free (fee 0), **Triage Level P1–P5** (SelectButton) → new **PatientHistorySheet**
  slip (B.No/Date/PT Name/S-D-W-O/Age-Sex/Address + Complaint|Treatment two-col area). category.code =
  "emergency"; `emergencyLevel` stored on the transaction (transaction.controller accepts it; +outcome
  field for the future daily report). ReceiptModal picks the slip by category code.
- Registration form is one desk-aware component (`ReceptionRegistration deskType=...`); OutDoorTicket +
  PatientHistorySheet both support compact preview. Both apps build.
- **To test**: reception=General, reception2=Emergency (Reception@123). Specialist: create one in User
  Management (Receptionist → OPD Desk: Specialist OPD) — none seeded yet.
- **Pending**: Emergency Daily Progress Report (P1–P5 × outcomes) + recording the outcome — Phase 6.

## Phase 2 complete — fixed OPD fee + Out-Door Patient Ticket ✅ (2026-07-21)

- **Out-Door Patient Ticket** (`features/feecollection/components/OutDoorTicket.jsx`) — the official govt
  slip (District/Facility/CRP·Patient ID/Name/Father/Age·Sex/Serial No/Patient type·card/Provisional
  Diagnosis/ruled clinical area/Fee/Date). Inline-styled for the offscreen print window.
- **ReceiptModal rewritten** to show ONLY the ticket (Print Ticket + Done). Invoice/PrescriptionSlip
  swap retired (FeeReceipt.jsx/PrescriptionSlip.jsx kept but unused).
- **Fixed General OPD fee** — UnifiedCollectionForm OPD branch uses `settings.opdFee`; fee cards removed
  (single fixed-fee panel), department auto-resolves to the general-kind OPD (read-only), `serviceReady`
  true for opd, buildPayload uses a synthetic `{code:"general"}` category. Lab/procedure branches intact.
- **Transaction snapshot enriched** (`transaction.controller`) with patient_father/age/gender/type/card/
  district so the ticket is complete.
- Both apps build; 24 tests pass. (Lab/procedure still use the old flow; Emergency/Specialist = Phases 3–4.)

## Phase 1 done + Phase 2 registration — settings, patient types, P-###### 🔄 (2026-07-21)

Completed Phase 1 and started Phase 2 (both apps build; 24 server tests pass; DB re-seeded to new model).
- **Super-Admin Hospital Setup** (`features/settings/components/HospitalSetup.jsx` rewritten): fixed OPD
  fee, specialty types (+fee) editor, patient types (+card flag) editor. Server: `updateFeeConfig` +
  `POST /settings/feeconfig` (Super-Admin only); `getSettings` back-fills opdFee/specialtyTypes/
  patientTypes (default patient types: Civil/Govt Employee/Health Card*/Service Card*/Free). Nav "Hospital
  Setup" now Super-Admin-only.
- **Patient IDs → `P-######`** (`helpers.generatePatientId` padStart 6).
- **Patient type at registration** — PatientForm shows a type dropdown (from settings.patientTypes) +
  conditional card-number field; persisted via patient.controller create/edit + patientApi.
- **Re-seed to new model** — `reset-to-base` + `seed-massive`: settings carries opdFee=20, 7 specialty
  types, 5 patient types; 352 patients all P-###### with a patientType (card # for card types); 28
  doctors, ~2586 txns, 52 expenses. Verified.
- **Remaining Phase 2:** wire the fixed OPD fee into the collection desk + build the **Out-Door Patient
  Ticket** slip (replaces invoice/slip). The old visit-category collection flow still runs meanwhile.

## Phase 1 (partial) — login, roles, receptionist-by-type ✅ (2026-07-21)

Core of Phase 1 done + build/test-verified (both apps build; 24 server tests pass):
- **Unified login** (`interface/src/pages/auth/Login.jsx`) — no role selector; email → `/admin/login`
  (Super Admin), username → `/staff/login` (staff). AdminLogin/StaffLogin now just render `<Login/>`.
- **Receptionist `opdType`** (`general|emergency|specialist`) added to staff model
  (`staff.controller` create/edit/login) + StaffForm (single "OPD Desk" dropdown, replaced the
  allowedOpds multiselect + default-category), `useAuth`, Login persist, staffApi. Seeds set `opdType`.
- **User management = Super Admin only** — `canManageStaff` = `role === "admin"`; navbar shows "User
  Management" only for Super Admin (MS keeps Staff Overview).
- Legacy `allowedOpds`/opdScope + visit-category collection flow left intact (reworked in Phase 2), so
  existing seeded data keeps working. Existing DB not re-seeded (would need reset-to-base + seed-massive).

**Remaining Phase 1:** Super-Admin settings screen — fixed OPD fee, specialty types (+fee), patient types
(+card flag), facility identity. Deferred to pair with Phase 2 (which consumes them).

## Major simplification agreed — paper-slip workflow 🔄 (2026-07-21)

Client wants the system *as simple as the paper slip it replaces*. New authoritative plan:
**`Simplification-Roadmap.md`** (Phases 1–6), which supersedes the relevant parts of `Phases.md`.

**Confirmed decisions:**
- **Patient types now** — Civil · Govt Employee · Health Card · Service Card · Free (Super-Admin editable;
  Health/Service capture a card #).
- **Patient ID `P-123456`** — `P-` + 6-digit, replaces old `P-01`.
- **Slips = the printed forms exactly** — Out-Door Patient Ticket (General/Specialist, IS the receipt) +
  Patient History Sheet (Emergency). No separate invoice.
- **Specialist referral optional** — General doctor may refer, or patient walks in directly; if no slip,
  the specialist desk **registers a new patient**. Specialty = type + fee; **doctor name is free-typed
  (no doctor catalog)**.
- **Receptionist = one OPD type** (`general | emergency | specialist`), replacing the `allowedOpds`
  multi-OPD model added just before this.
- **No role selector on login** (role from credentials). **Super Admin manages users, not MS** (for now).
- **Fixed fees** set by Super Admin. **Emergency free** (tests free too).
- **Hide (don't delete)** old features/data: lab tests, procedures, doctor catalog, visit categories,
  health-card-as-payment, multi-OPD picker. **Defer** paid extras (Lab/ECG/OT/Admission on the slip).

**Reports the hospital needs:** Emergency Daily Progress Report (P1–P5 × Sent home/Admitted/Referred/
Expired), patient-history-by-ID, and accountant end-of-day per-desk cash balance.

**Impact:** the multi-OPD `allowedOpds` + invoice/slip work done earlier collapses into single OPD *type*
+ one official slip (expected; folded into Phases 1–2). **Not started yet** — awaiting go-ahead per phase.
A shareable roadmap artifact was also produced.

## Widened, responsive layout ✅ (2026-07-18)

Screens were boxed in narrow columns (max-w-3xl…6xl). Widened consistently for better screen use:
data/table/dashboard/workspace/config/system pages → **`max-w-7xl`** (1280px); forms + create pages →
**`max-w-4xl`**; Collections tabbed page → `max-w-5xl`; receipt success views kept `max-w-md` (thermal).
`Layout.jsx` padding `px-2 overflow-hidden` → `px-3 md:px-5` (more breathing room, no clipping of wide
tables). Bulk-applied via sed. Build 362 modules; live on :8100.

## Super-Admin IT tools — cloud sync + LAN devices + access control ✅ (2026-07-18)

Added the top-level IT surface to System Configuration (`/system`), all Super-Admin-gated (`isPrivileged`).

**Backend:**
- `utils/systemState.js` — in-memory **device registry** (per-IP: firstSeen/lastSeen/requests/mac/user,
  computed online<60s & loggedIn<15min), **block list + cloud URL** persisted to `server/system-config.json`,
  and `getServerIps()` (LAN IPv4s).
- `index.js` — device-tracking + **block-check middleware BEFORE auth** (blocked IP → 403 outright; every
  request records the device). `auth.js` marks a device `authenticated` on successful validation.
- `system.controller` + routes: `GET /system/devices` (serverIps + devices + counts), `POST
  /system/devices/{block,unblock}` (guards against blocking self/127.0.0.1), `GET/POST /system/cloud`
  (cloud CouchDB URL), `POST /system/cloud/test` (pings the URL), `POST /system/cloud/sync` (one-way
  **nano.db.replicate** of all hrms_ DBs local→cloud, create_target). `getSystemInfo` gained serverIps/port/
  cloudSyncConfigured.

**Frontend:** `systemApi`/`useSystem` methods; two new tabs in `SystemAdmin`:
- **Cloud Sync** (`CloudSync.jsx`) — URL field + Test + Save + "Sync to Cloud now".
- **Devices & Access** (`DevicesPanel.jsx`) — server IP banner, tiles (seen/online/logged-in/restricted),
  a live (10s) device table with Online/Logged-in/Restricted tags and a **Restrict/Allow** action per device.

**Verified:** backend syntax + full assembly OK; build **362 modules**; admin `GET /system/devices` →
serverIps `172.17.32.1,192.168.100.9`, counts `{total:1,online:1,loggedIn:1}`; `GET /system/cloud` → `""`.
Live on :8100. (Device registry is in-memory — resets on server restart; blocklist + cloud URL persist.)

## Default hospital logo ✅ (2026-07-18)

User supplied a medical logo (blue cross + stethoscope) but as a **JPG with the checkerboard baked in**
(no alpha). Processed it with **jimp** (installed in scratchpad): chroma-keyed the light/near-grayscale
background to transparent (`max-min<28 && bright>165`), autocropped, resized ≤400px → clean transparent PNG.
Embedded as base64 in **`interface/src/assets/defaultLogo.js`** (`DEFAULT_LOGO`, ~47KB, base64 so it also
works inside the print-window for receipts). Used as a **fallback** (`settings?.logo || DEFAULT_LOGO`) in:
`AuthShell` (login), `Navbar` (brand — now logo + hospital name), `ReportHeader` (all receipts), `OpdSlip`
(A4). Admin's uploaded logo (System Config → Hospital Identity) still overrides it. Build 360 modules; live.
**Not yet:** Electron window/taskbar icon + installer `.ico` (packaging — needs the PNG→ICO conversion).

## Super-Admin System Configuration center ✅ (2026-07-18)

Consolidated the Super Admin's config into ONE tabbed `/system` page ("System Configuration"):
`SystemAdmin.jsx` now a `TabView` — **Hospital Identity** (embeds `<SettingsForm/>` — hospital name,
location, contacts, logo, receipt footer, fee, appointment times), **Data & Backup** (system info + backup/
restore), **Server & Access** (server URL + users note). Page title → "System Configuration"; navbar item
"System" → "System Config" (`pi pi-cog`); the top-right gear cog now → `/system` (was `/settings`, still a
valid route). Settings write already Super-Admin-gated on the backend. Build 359 modules; live on :8100.

## Navigation redesign — flat header + consolidated tabbed pages ✅ (2026-07-18)

Navbar was deeply nested (grouped dropdowns w/ Add/View sub-items). Rewrote `Navbar.jsx menuItems()` to a
**flat, role-aware** bar (helper `hasAnyModule`); old `createMenuItem/getPlural/hasAnyPerm` left as dead code.
- **Consolidated pages:** new `pages/collections` = TabView of Fee/Lab/HealthCard forms (permission-gated
  tabs); `pages/configuration` = TabView of the 5 config DataTables. Routes `/collections`, `/configuration`
  wired (barrel, main.jsx, routePermissions `feecollection.create` / `opds.view`). AuthLayout already uses
  the shared routePermissions so it's covered. Individual routes kept (workspace actions + table New buttons).
- **Flat top level:** Home · Collections · Patients · Appointments · Configuration · Reports (only dropdown) ·
  Finance · Staff · System — each permission-gated. Receptionist sees Home/Collections/Patients/Appointments,
  no dropdowns. Menu built via `menuItems()` spliced in with a node script.
- **Verified:** build **359 modules**; app live on :8100.

## UX rollout #6 — reception polish ✅ (2026-07-18) → ROLLOUT COMPLETE (#1–7)

Final polish on the reception flow: **recent-patient chips** in `FeeCollectionForm` (top ~6 loaded patients,
click to select, active one highlighted); **loading skeletons** on `ReceptionistWorkspace` tiles + chart
(shown while `report` is null); a **keyboard shortcut** — window keydown "N" (ignored while typing) →
`/feecollection`, with a "Press N" hint by the New Collection button. Build **356 modules**; live on :8100.

**Entire UX-Flow rollout now ✅ (#1–7):** role workspaces · done→back (fee/lab/health) · appointment
list+book+auto-return · consistent ListToolbar+empty states · backend role-gating · create→back-to-list on
all config forms · reception polish. The "inconsistent flow" complaint is fully resolved.

## UX rollout #4 + #7 — consistent toolbars + create→back-to-list ✅ (2026-07-18)

- **#7:** all 6 config create pages (OPD, category, lab test, location, doctor, patient) now
  `onSuccess → navigate("/list")` + a "← Back to list" header link. Appointment create already did.
- **#4:** new shared **`components/ListToolbar.jsx`** (title + count + search + New button + optional
  `extra`) applied to the 5 config DataTables (Opd/VisitCategory/LabTest/Location/Doctor). Each now has a
  **New <X>** button in the header and a friendly `emptyMessage`. Locations keeps its "Seed starter (Bagh)"
  via the `extra` slot. Old per-table IconField headers replaced (unused imports left, harmless).
- **Verified:** interface build **355 modules**; app live on :8100. Rollout #1–5,7 ✅; only #6 (keyboard
  shortcuts / recent-patients / skeletons) remains — pure polish.

## Backend role-gating hardening ✅ (2026-07-18)

Super-Admin surfaces were UI-gated only; hardened server-side (the `admin` account = super admin;
MS/accountant/receptionist are role `staff`, no `role` field → `role !== "admin"` blocks them):
- `settings.controller.createSettings` → 403 unless `role === "admin"` (hospital identity is top-level).
- `staff.controller` create/edit/delete → 403 unless `role === "admin"` (removed the old
  `|| permissions.staff.*` delegation — user management is Super-Admin-only per the model).
- `system.controller` was already gated (`isPrivileged`). Entity CRUD (opds/categories/tests/locations/
  doctors) intentionally left UI-permission-gated (MS's domain; matches the inherited auth-only-route design).

**Verified:** receptionist token → **403** on `POST /staff` and `POST /settings`; super-admin token → **200**
on `GET /system/info` and `POST /settings`. App live on :8100. (UX-Flow rollout #5 ✅.)

## Receptionist default-category assignment + Done automation ✅ (2026-07-18)

- **MS assigns a default fee category** to a receptionist: `staff.controller` create/edit/login now carry
  `defaultCategory { id, name, code, billingType }` (alongside `department`); `staffApi` forwards it;
  `StaffForm` shows a **"Default Fee Category"** dropdown (from visitcategories) for receptionists.
- **Auto-select at collection:** `useAuth` exposes `defaultCategory`; `FeeCollectionForm` auto-selects it
  (like it already does the OPD from `department`) — dropdown stays **editable (manual override)**.
- Seed: receptionist gets `defaultCategory = General OPD`. **Verified:** reception login returns
  `department: General OPD` + `defaultCategory: General OPD (general)`.
- **Automation rollout (UX-Flow #2):** added **Done → `/`** buttons to Lab + Health Card success (matches
  Fee Collection). Next: the OPD Appointment "Today's booked | Book new → return to list" tabbed screen (#3).

## Role workspaces + unified flow ✅ (2026-07-18)

Introduced ONE consistent workspace pattern for every role's landing (`/`): primary action cards (top) →
today's working table (middle) → stat tiles + chart.js bar chart (bottom). Plan doc: `UX-Flow.md`.

- **Critical bug fixed:** `components/guard/AuthLayout.jsx` had a STALE hardcoded permission map (old
  pharmacy routes) separate from `conf/routePermissions.js` — it blocked staff from EVERY new HRMS screen
  (feecollection/labcollection/dashboard/etc.). Rewrote AuthLayout to use the shared `routePermissions`.
  This was a major source of the "inconsistent flow". Now guard + navbar + login redirect all agree.
- **Role-aware landing:** `pages/Home.jsx` renders by role — `ReceptionistWorkspace` (full: quick actions +
  today's-collections table + by-category chart) or the shared `OverviewWorkspace` (accountant→byReceptionist,
  MS→byOpd, super-admin→byOpd). All read `GET /reports/fees` (today). `features/workspace/`.
- **Everyone lands on their workspace:** seed presets give all staff `dashboard.view: true` so `/` is the
  default route. `useAuth` now also exposes `userId` (for "my collections today").
- **Automation:** Fee Collection success gained a **Done** button → navigates to `/` (workspace refreshes).
  Rolling the same "complete → back to list" to Lab/Health/Appointment next (see UX-Flow.md rollout list).

**Verified:** build **354 modules**; receptionist login now has `dashboard.view:true` + `feecollection.create`;
app relaunched live on :8100. Charts via PrimeReact `Chart` (chart.js 4 already a dep).

## 4-role finalization + hospital identity + A4 OPD slip ✅ (2026-07-18)

**Four roles finalized (single-scope safe):** Super Admin = the **admin account** (email login) with
`isSuperAdmin:true` — owns the data scope, exclusively manages users/permissions/system/identity (those are
already gated to role-`admin`). MS/Accountant/Receptionist = **staff** (username login), `staffRole =
admin|accountant|receptionist` + presets. Chose this over a distinct `super_admin` role value because
`role==="admin"` scoping (`key = role==="admin"?_id:adminId`) is wired everywhere — a new role value would
break it. Login shows **4 role buttons** (2×2). `useAuth` exposes `isSuperAdmin`; admin login + StaffForm
carry it/`staffRole`. StaffForm gained the **Medical Superintendent** (`staffRole:"admin"`) option + preset.

**Hospital identity from config (not hardcoded):** public no-auth `GET /public/hospital` (`public.controller`,
whitelisted in `auth.js`) returns name/location/logo from the first Settings doc → **login header shows the
real hospital name**. `AuthShell` takes `hospitalName/location/logo`; `Login` fetches it from the resolved
base URL (localhost for super admin, detected/saved server for staff).

**A4 OPD prescription slip (Phase 13):** `OpdSlip` + `utils/printA4.js` (`@page size:A4`). Header = hospital
branding + patient/visit details (name/father/age/gender/ID/phone/address/category/doctor/token/receipt/fee);
**body left blank for the doctor** (Complaints, Diagnosis, Rx, Tests, Advice + signature line). Wired into
Fee Collection success as **"Print OPD Slip (A4)"** (thermal receipt kept as payment receipt); needs the full
patient doc (father/age/gender/location) so `FeeCollectionForm` passes the selected patient.

**Re-seed (4-role + AJK locations):** dropped + recreated `hrms_` DBs; seed now has 1 super admin + 3 staff
(MS/reception/accountant) and **all 10 AJK districts with Bagh expanded** tehsil→UC→village = **33 location
nodes**. Wiped local PouchDB, restarted, pulled fresh.

**Verified END-TO-END:** `/public/hospital` → "District Headquarter Hospital, Bagh"; admin login → role admin,
`isSuperAdmin:true`; MS staff login → `staffRole:admin`, 14 perm modules. Build 352 modules; live on :8100.

**UPDATED demo credentials:** Super Admin `admin@hospital.test` / `Admin@123` (pick **Super Admin**, email) ·
Medical Supt. `ms` / `Ms@12345` · Accountant `accountant` / `Accounts@123` · Receptionist `reception` /
`Reception@123` (the 3 staff pick their role + use username; server auto-detects to localhost).

## Dockerized CouchDB + demo seed ✅ (2026-07-18)

Moved off the shared VPS CouchDB to a **local dockerized CouchDB** and seeded demo data.

- **Docker:** `hrms-couchdb` (`couchdb:3`, vol `hrms_couch_data`) on **host port 5985** → container 5984
  (5984 was already taken by a native Windows CouchDB `erl.exe`). Creds `admin:password`. System DBs
  `_users/_replicator/_global_changes` created. `server/.env` `COUCH_DB_URI` → `http://admin:password@127.0.0.1:5985`
  (VPS line commented out).
- **Seed:** `server/scripts/seed-demo.js` inserts DATA directly into the `hrms_` CouchDB DBs (design docs
  are left to the app's `setupDesignDocs`). Uses **`bcryptjs`** (not `bcrypt` — that's the installed pkg).
  Admin-owned entities stamped `createdBy = adminId` (no `admin` field) so `byAdminOrStaff` views resolve.
  Seeded: 1 admin, 2 staff (receptionist+accountant w/ role presets + department), 4 OPDs, 4 visit
  categories (General 20 / Emergency 100 / Lab / Health Card), 5 lab tests, Bagh location chain
  (district→tehsil→uc→village), 2 doctors, 2 patients (+id_counter), hospital settings (branding), and
  4 sample fee transactions (+ref counter) so dashboard/reconciliation have data.
- **Flow:** seed CouchDB → wipe local PouchDB (`%APPDATA%/hospital-reception-management-system/server/databases`)
  → start app → local PouchDB pulls the seed, app queries it.

**Verified END-TO-END (real 200s, not just 401):** `POST /admin/login` (admin@hospital.test) → 200 + token;
`/staff/login` reception → 200 + perms; accountant → 200, staffRole accountant. Container up on 5985.

**Demo credentials:** Admin `admin@hospital.test` / `Admin@123` · Receptionist `reception` / `Reception@123`
· Accountant `accountant` / `Accounts@123`. Server for staff logins = `http://localhost:8100` (auto-detect
finds "this machine is the server").

## Login v2 — role-aware UI + LAN server auto-discovery ✅ (2026-07-18)

Unified the two login pages into one **role-aware** screen and added LAN server auto-detection.

- **Unified `pages/auth/Login.jsx`** with a PrimeReact `SelectButton` role picker: **Administrator**
  (email → `/admin/login`, localhost:8100) · **Receptionist** / **Accountant** (username → `/staff/login`,
  needs server). `AdminLogin.jsx`/`StaffLogin.jsx` are now thin wrappers (`<Login defaultRole=…/>`) so the
  existing routes/barrel are unchanged. Receptionist vs accountant both hit the staff endpoint; the backend
  returns the real `staffRole`.
- **LAN server auto-discovery:** new Electron main IPC **`discover-server`** (main.js) scans the local /24
  subnet(s) on port 8100 (probes `127.0.0.1` first → `self:true`; else concurrency-40 scan, first HTTP
  responder wins, ~gateway-first). Preload bridge `discoverServer`. On a staff role the login prefers the
  **saved** server, else auto-detects; shows status (scanning / found / this-machine / saved / not-found).
  A **"Enter manually" toggle** reveals an editable field for a custom IP, plus a Wi-Fi **re-detect** button.
- **UI redesign:** `AuthShell` now a gradient-header branded card (building icon + "Hospital Reception
  Management System") on a soft gradient bg; icon-prefixed inputs; role segmented control.

**Verified:** build **351 modules**; `main.js`/`preload.js` `node --check` OK; app relaunched; localhost:8100
responds so the login's auto-detect resolves "this machine is the server". Real login + a true 2-machine LAN
detect = operator test.

## Login rework + port bug fix ✅ (2026-07-18)

Reworked both login screens and fixed a real, systemic bug.

**Bug (critical):** the frontend hardcoded **port 8000** (the CLINIC's port) in `conf/AuthServer.js`,
`AdminLogin`, and `StaffLogin`, while the HRMS server listens on **8100**. So the UI targeted the wrong
backend (or the clinic's, if running). Also `apiClient` was a singleton that froze `baseURL` at load, so a
reception desk's saved server IP was never used.

**Fixes:**
- `conf/AuthServer.js` → default `http://localhost:8100/`, and it now **reads the saved server URL**
  (`electronAPI.getServerUrl`) with normalization.
- `utils/api/apiClient.js` → resolves `baseURL` + token **per request** via `getServerLink()`, so a server
  IP saved at login (or changed in System Admin) takes effect without a reload — this is what makes remote
  reception desks actually work.
- `AdminLogin` → posts to `http://localhost:8100/admin/login`, **saves the server URL** so the API client
  targets the right backend, `type="button"` on the switch button, uses new `AuthShell`.
- `StaffLogin` → **remembers the last server** (loads saved URL on mount), fixed the **loading-state bug**
  (`setLoading(true)` was never called), `type="button"` on the switch, autofocus, icon inputs, `AuthShell`.
- New `components/auth/AuthShell.jsx` — shared centered card (branding header + title/subtitle) removing the
  duplicated login layout.

**Verified:** build **349 modules**; app relaunched; `POST /admin/login` and `POST /staff/login` both
return **401** on :8100 for bad creds (endpoints reachable on the correct port, auth logic runs). Real login
with valid creds = operator test.

## Phase 12 — Branding (hospital identity) ✅ / packaging 🔄 (2026-07-18)

Made the hospital identity a single source of truth in **Settings** that flows into every receipt + the UI.
The branding infra already existed (settings: `clinicName/clinicLocation/clinicContactNumber/
clinicSecondContactNumber/logo` + logo base64 upload; `ReportHeader` on receipts) — the gaps were labels,
a configurable footer, and broken fallbacks.

**Changes:**
- `settings.controller` + `settingApi` + `SettingsForm`: added `receiptFooter`; **relabeled Clinic→Hospital**
  (Name/Location/Contact) with AJK/Bagh placeholder hints; logo label notes it shows on receipts & navbar.
- `ReportHeader`: rewritten centered — logo only rendered **if set** (was showing a broken `<img>` when
  empty), hospital name bold, location + joined contacts. `ReportFooter`: now renders the configurable
  `settings.receiptFooter` line above the powered-by. Both used by **all** receipts.
- `FeeReceipt` now ends with `<ReportFooter/>` (was a hardcoded "Thank you") — Lab + Health Card inherit it.
- Navbar brand fallback "Clinic" → `settings.clinicName || "Hospital"`.

**Packaging:** electron-builder is already branded from Phase 0 (`productName` "Hospital Reception
Management System", `appId com.logicexer.…`, NSIS shortcut). **Pending:** a real Windows **.ico** app icon
(needs the hospital's logo file) + `npm run dist` to emit the installer. Left for when the asset is provided.

**Verified:** build **348 modules**; `settings.controller` `node --check`; app relaunched live on :8100.
Operator: set hospital name/location/contacts/footer + upload logo in Settings → appears on every receipt.

## Phase 11 — System administration (Super Admin) ✅ (2026-07-18)

Built the IT/system-admin surface. **Backend `system.controller` + `system.routes`** (admin/super_admin
only via `isPrivileged`):
- `GET /system/info` — appVersion, dbPrefix, `couchConfigured`, per-DB `.info().doc_count` for the HRMS core.
- `GET /system/backup` — `allDocs({include_docs})` over the 15 core DBs (excludes `_design/*`), returns
  `{ type:"hrms-backup", appVersion, createdAt, data:{db:[docs]} }`.
- `POST /system/restore` — validates `type`, upserts each doc (`delete _rev` then re-fetch current `_rev`
  if the doc exists), skips bad/conflicting docs, returns a per-DB restored count. Pharmacy plumbing DBs
  intentionally excluded (Phase 10b removes them).

**Frontend `features/system`** (api/hook + `SystemAdmin` component) + page `/system` (`system.view`):
system-info card + per-DB counts table; **Download Backup** (blob download of the JSON) + **Restore from
File** (`<input type=file>` → parse JSON → POST → toast summary); **Server/Sync config** via
`window.electronAPI.getServerUrl/saveServerUrl` (already in preload). Nav item "System Administration" in
Staff Management (gated `system.view`); new `system` permission module in StaffForm.

**Role note:** no separate super-admin *login* — the `admin` (MS) account holds these privileges;
`isPrivileged` already accepts `super_admin` if that account type is added later. User/role management =
Phase 9 StaffForm. Printer = OS print dialog (window.print, Phase 6).

**Verified:** build **348 modules** (was 344); `system.controller` `node --check` + full assembly OK; app
relaunched live on :8100. Operator sign-off = download a backup, restore it, edit server URL.

## Phase 10 — Reporting & Accountant reconciliation ✅ (2026-07-18)

Built revenue reporting + accountant reconciliation on the fee transactions (which carry
category/opd/createdByUser/paymentMethod/fee). **Deliberately did NOT touch the pharmacy-laden
`reports.controller`** — wrote a clean new controller instead.

**Backend:** `controllers/feereport.controller.js` → `GET /reports/fees?startDate=&endDate=`. Fetches
`transactions/byAdminOrStaff` (key adminId), filters to fee txns (`t.category`, `status!=="delete"`) in the
date window, aggregates by **category / opd / receptionist / paymentMethod** with per-group cash/digital/
program splits. `revenue = cash + digital` (collected); `program` = health_card (non-cash). Route registered
in `index.js`. Optional `receptionist`/`opd` query filters for drill-down.

**Frontend (`features/reports`):** `feeReportApi` + `useFeeReport`; **`RevenueDashboard`** (`/dashboard`,
`financialreports.view`) — Calendar range, stat cards, DataTables by category/OPD/receptionist;
**`Reconciliation`** (`/reconciliation`, `reconciliation.create`) — per-day per-receptionist system-cash vs
an editable counted-cash input → variance Tag, totals, **CSV export** via a blob download. Nav items added
to the Reports group (admin sees both; accountant via preset perms). Note: fixed a dynamic Tailwind class
(`border-${tone}-500` → inline style) since JIT purges dynamic classes.

**Verified:** interface build **344 modules** (was 338); `feereport.controller` `node --check` + full
assembly OK; 6/6 wiring points; app relaunched live on :8100. Operator sign-off = log in, collect a few
fees, open the dashboard/reconciliation.

**Carved out → Phase 10b (pharmacy cleanup):** rewriting `reports.controller` off pharmacy + deleting the
dead pharmacy fns/controllers/routes + dropping the 5 plumbing DBs is a 6-file destructive surgery. Deferred
so it gets a careful, verified pass rather than a rushed phase-tail — the DBs are harmless dead plumbing.
See Phases.md Phase 10b for the exact checklist.

## Phase 9 — Roles & permissions (4 roles) ✅ framework (2026-07-18)

Added the staff role framework. **Auth reality learned:** backend permission enforcement is minimal — the
real gating is the frontend permission map (from the JWT, stored via `saveUserData`). Staff docs had no
`role`/`department`; `validateStaff` returns the doc minus password/token/permissions, so any new staff-doc
field reaches `req.user`.

**Delivered:**
- `staffRole` = `receptionist | accountant` + `department {id,name}` on the staff doc — stored by
  `staff.controller` create/edit, echoed in the **staff login response**, forwarded by `staffApi`.
- `StaffForm`: Role & Department fieldset (role dropdown, OPD department dropdown for receptionists),
  **one-click role presets** (`ROLE_PRESETS`) that overwrite the permission checkboxes, and new accountant
  permission modules `reconciliation` + `financialreports` (screens = Phase 10).
- Threaded department to the UI: `StaffLogin` saves `staffRole`+`department` → `useAuth()` exposes them →
  Fee/Lab/Health collection screens **default the OPD dropdown to the receptionist's department**.

**Role map:** admin account = MS; staff = receptionist/accountant; **Super Admin = separate account type,
its login + system screens are Phase 11** (not built here — the `admin` is the top role today).

**Honest scope:** "receptionist confined to their OPD" = reception-only modules (via preset) + department
default/labeling. **Hard data-read isolation** (only see own-OPD transactions) is deferred — the app scopes
by `adminId` hospital-wide; per-department read-scoping would touch every controller/view.

**Verified:** build **338 modules**; `staff.controller` `node --check` + full assembly OK; app relaunched
live on :8100. Operator sign-off = create an accountant + a department-scoped receptionist, log in as each.

## Phase 8 — Health Card flow ✅ (2026-07-18)

Dedicated **Health Card** (program-paid, non-cash) screen (`features/healthcard` + page `/healthcard`).
**Backend:** added a `healthCard { number, beneficiary }` field to `createTransaction` (only stored when
`paymentMethod === "health_card"`). **Frontend:** `HealthCardForm` — patient select/Walk-in/inline-register,
required health-card number + beneficiary, optional OPD, optional "amount covered", non-cash info banner →
`useFeeCollection.collectFee` with `category` = configured `health_card` category (or synthetic),
`paymentMethod = paymentStatus = "health_card"`, `healthCard` snapshot. Reuses `FeeReceipt` (now shows
card number + beneficiary). Wired: barrel, route, routePermissions (`healthcard.create`), Navbar
("Health Card Visit" in Clinic Operations), StaffForm permission module `healthcard`.

**Verified:** interface build **338 modules** (was 335); backend assembly OK; 8/8 wiring points; app
relaunched live on :8100. Reporting can split health-card from cash via `paymentMethod` (Phase 10).
**Open (PRD §9.4):** exemption vs registration fee + reimbursement — the optional "amount covered" field
covers both for now; confirm with staff. Operator sign-off = authenticated health-card record.

## Phase 7 — Laboratory flow ✅ (2026-07-18)

Dedicated **Lab Collection** screen (`features/labcollection` + page `/labcollection`) — reuses everything
from Phase 6, so **no backend change**. `LabCollectionForm`: patient search/Walk-in/inline-register, a
PrimeReact **MultiSelect** of active lab tests (chips), a selected-tests table, auto-total (sum of prices −
discount), optional OPD, payment method → `useFeeCollection.collectFee` (POST /transactions) with
`category` = the configured Laboratory visit category (code `laboratory`) or a synthetic fallback, and
`fee.tests[]` = the picked tests. Success view reuses `FeeReceipt` (renders per-test lines + total) + print.

Wired: barrel, main.jsx route, routePermissions (`labcollection.create`), Navbar ("Lab Collection" in Clinic
Operations, gated on `labcollection.create`), StaffForm permission module `labcollection` (separate from
`feecollection` so a lab-desk receptionist can be scoped to just the lab — Phase 9).

**Verified:** interface build **335 modules** (was 332); 6/6 wiring points; app killed + relaunched live on
:8100. **One-receipt-per-visit** assumed (PRD §9.3 — confirm vs per-test with staff). Operator sign-off =
authenticated lab collect (needs ≥1 active lab test in the catalog).

## Phase 6 — Fee collection: General & Emergency OPD ✅ (2026-07-18)

Built the OPD fee-collection flow + rewrote the transaction controller fee-only + receipt printing/reprint.

**Backend — `createTransaction` is now fee-only.** Replaced the ~293-line pharmacy sale (spliced via an
anchor-based node script between `const createTransaction` and `const getAllTransactions`). New doc:
`{ _id, orderNumber=receiptNumber, receiptNumber (generateTransactionRef), tokenNumber (generateTokenNumber),
patient_id + patient snapshot, category, opd, doctor, fee{base,tests[],discount,total}, subTotal, discount,
grandTotal, paidAmount, paymentMethod, paymentStatus, status:"paid", adminId, createdBy, createdByUser,
createdAt, updatedAt }`. No stock/product/history. `getAllTransactions`/report/status readers untouched.

**Frontend — new `features/feecollection`:** `feeCollectionApi` (POST /transactions + list), `useFeeCollection`,
`FeeCollectionForm` (patient search w/ debounced backend reload + Walk-in + inline register via `PatientForm`
dialog; category dropdown filtered to flat General/Emergency, fee auto-fills; optional OPD/doctor; discount;
payment method; live total; Collect&Print → success view with receipt + reprint/New), `FeeReceipt` (prints
into `#recipt-content`). Page `/feecollection`. Wired: barrel, main.jsx route, routePermissions
(`feecollection.create`), Navbar (inline "Fee Collection" item in Clinic Operations, gated on
`feecollection.create`), StaffForm permission module `feecollection`.

**Receipt printing reality (corrected):** the fork prints via `utils/printReceipt.js` = `window.print()` of
`#recipt-content`, NOT `electron-pos-printer` (despite Design.md's old wording — now fixed). Reprint: added
a `FeeReceipt` branch to `ViewTransactionDialog` so fee transactions reprint from the Transactions list.

**Design decisions:** (1) Fee collection is a **dedicated screen**, not an extension of the doctor
`AppointmentForm` — matches the government OPD desk flow (search patient → category → pay → print). The
appointment/visit fields added in Phase 5 remain for the doctor-appointment path. (2) Only flat categories
(General/Emergency) here; Lab (multi-test) = Phase 7, Health Card = Phase 8. (3) Dead pharmacy fns
(`createPendingTransaction` etc.) left for the Phase 10 cleanup.

**Verified:** interface build **332 modules** (was 327); full `index.js` app assembly OK (all transaction
exports intact, 0 pharmacy refs inside new `createTransaction`); 10/10 feecollection wiring points present;
**app killed + relaunched — live on :8100** (401 = auth active). Operator sign-off = authenticated
collect-a-fee in the UI.

## Phase 5 — OPD visit rewire & receipt/token numbering ✅ (2026-07-18)

Repurposed the inherited `appointment` into an **OPD visit** and added server-side numbering; stripped the
live pharmacy coupling. Scope was trimmed vs the original plan (see re-scope note below).

**Visit model** — `appointment.controller.createAppointment` now accepts + stores (all additive/optional,
existing booking still works): `category {id,name,code,billingType}`, `opd {id,name}`, `doctor` (snapshot,
falls back to `referedDoctor`), `fee {base, tests[], discount, total}` (via new `normalizeFee` helper),
`paymentMethod` (default cash), `paymentStatus` (default unpaid), `collectedBy` (who-registered snapshot,
mirrors `completedBy`), `receiptNumber`, `tokenNumber`.

**Server-side numbering** (`utils/helpers.js`):
- `receiptNumber` reuses existing `generateTransactionRef` → `T-<n>-<year>`, monotonic, 409-retry.
- New `generateTokenNumber(key, opdId, dateStr)` → integer that **restarts daily per OPD**; counter docs
  live in `dbTransactionsRef` with id `token-<key>-<opdId>-<date>` (field `count`, distinct from the
  `last_transaction_ref` the transaction_ref view keys on), 409-retry for cross-desk safety.

**Pharmacy coupling stripped (live path only):** removed `dbProducts`/`dbStock` from `appointment.controller`
imports; deleted the `getAppointments` medicine-enrichment block and the `updateAppointment` medicines
resolution block + the `medicines` field on the completed doc. (A commented-out old `getAppointments`
still has pharmacy refs in comments — harmless.)

**Re-scoped during build (documented in Phases.md):**
- `transaction.controller` **fee-only rewrite → Phase 6** — built with the fee-collection UI so the
  fee-transaction shape is defined once and testable. `createTransaction` is dead code now (no UI caller),
  so "no pharmacy sale is generated" already holds without rewriting it.
- **Dropping `products/stock/stockHistory/refund/refundRef` DBs + design docs + deleting refund/stockHistory
  controllers → Phase 10** — still referenced by `reports.controller`'s dead Daily-Inventory-Ledger
  endpoints; dropping now would leave dangling refs. Keeping the app runnable took priority.

**Verified:** all edited server modules `node --check` clean; `generateTokenNumber` exported; appointment
controller has no active `dbProducts`/`dbStock` refs; full `index.js` app assembly OK. No frontend change
needed (visit fields are optional; the fee-collection UI is Phase 6). Operator sign-off = live authenticated
register-a-visit → confirm receipt/token generated + fee snapshot stored.

**Design note:** the VISIT (appointment) is the primary record carrying the fee snapshot + numbers. A
separate fee-only *transaction* record (for revenue reporting) is created in Phase 6's collection flow.

## Phase 4 — Location hierarchy & patient registration ✅ (2026-07-18)

Built the location hierarchy + extended patient registration for the government-hospital model.

**Location hierarchy** — new `locations` DB (base name, `hrms_` prefixed). A location is one node in a
4-level tree: `{ _id, name, type: district|tehsil|uc|village, parentId ("" for district), status }`.
- Backend: `controllers/location.controller.js` (CRUD + `getLocationChildren` cascade + idempotent
  `seedLocations`), `routes/location.routes.js` (`GET /locations?type=&parentId=` = level lookup;
  `POST /locations/seed`), `designDocs/location.design.js` (standard views + compound `byAdminTypeParent`
  keyed `[owner, type, parentId]`). Wired into couch/config/index/setupDesignDocs.
- Cascade endpoint semantics: `parentId` present (incl. "") → children of that exact parent (patient
  cascade); `parentId` absent → all nodes of that type (admin parent-picker). Delete is blocked if a node
  still has children.
- **Seed** inserts only user-confirmed data — District "Bagh" → Tehsil "Bagh"; admin adds UCs/villages.
  Avoided fabricating deeper AJK administrative geography.
- Frontend: `features/locations` (api/hooks + Form/DataTable/Edit/Delete + **`LocationCascade`** reusable
  4-dropdown selector) + create/index pages; new "Location" item in the Hospital Configuration navbar
  group; `locations` permission module; routePermissions + main.jsx routes. DataTable has a "Seed starter
  (Bagh)" button and resolves parent names via a full-fetch id→name map.

**Patient registration extended** — `patient.controller` create/update now capture `fatherHusbandName`,
`gender`, `age`, and a denormalized `location` snapshot; `patientApi` forwards them; `PatientForm`
rewritten with those fields + `<LocationCascade>`. Phone-duplicate detection already existed server-side
(kept). Update still cascades the embedded patient into appointments.

**Verified:** interface `vite build` passes (**327 modules**, was 318); location route + controller
`require()` clean; full `index.js` app assembly registers the new route; wiring audit consistent
(`locations` moduleKey across couch/config/index/setupDesignDocs/routePermissions/StaffForm/Navbar/main).
Operator sign-off pending = live authenticated register-in-UI (needs admin login).

**Data model note:** patient `location` stored as `{ districtId, district, tehsilId, tehsil, ucId,
unionCouncil, villageId, village }` — names for display/receipts, ids for edit re-hydration.

## Phase 3 — OPDs, Categories & Fee configuration ✅ (2026-07-17)

Built the Admin/MS configuration layer for the government-hospital model: three new admin-managed CRUD
entities, each mirroring the existing `doctor` feature end-to-end, plus a doctor→OPD assignment.

**New entities / DBs** (base names, `hrms_` prefixed): `opds`, `visitcategories`, `labtests`.
- **OPD** — `{ name, kind: general|emergency|laboratory|other, status }`.
- **Visit Category** — `{ name, code: general|emergency|laboratory|health_card, billingType: flat|lab|program,
  fee, status }`. `billingType` is derived from `code` server-side; `fee` only stored for flat categories
  (lab = sum of tests, health_card = program-paid — both keep fee 0).
- **Lab Test** — `{ name, price, status }`.
- **Doctor extended** — added `opd: { id, name } | null` (denormalized snapshot) to
  `doctor.controller` create/edit + a department dropdown in `DoctorForm` + an OPD column in the table.

**Backend files added:** `controllers/{opd,visitcategory,labtest}.controller.js`,
`routes/{opd,visitcategory,labtest}.routes.js`, `designDocs/{opd,visitcategory,labtest}.design.js`.
**Backend files wired:** `couch.js` (+3 DBs), `db/config.js` (+3 pouch instances, sync calls, exports),
`index.js` (+3 route modules), `utils/setupDesignDocs.js` (+3 design docs). Auth stays global; routes are
auth-only like `doctor` (no per-route permission mw); validation is inline in the controller.

**Frontend features added** (each = api/ + hooks/ + Form/DataTable/Edit/Delete components + create+index
pages): `features/opds`, `features/visitcategories`, `features/labtests`. **Wired:** `pages/index.js`
barrel, `main.jsx` (+6 routes), `conf/routePermissions.js` (+6), `components/Navbar.jsx` (new
"Hospital Configuration" group + `getPlural` entries), `features/staff/components/StaffForm.jsx`
(+3 permission modules: `opds`, `visitcategories`, `labtests`).

**Naming locked:** moduleKeys `opds` / `visitcategories` / `labtests` used identically across
routePermissions, StaffForm, Navbar section, and DataTable `userPermissions.<key>?.edit`. Collection
routes plural (`/opds`), item routes singular (`/opd/:id`).

**Verified:** interface `vite build` passes (318 modules, was 293); all new server modules `node --check`
clean; new route + `setupDesignDocs` modules `require()` without throwing; **full `index.js` app assembly
runs the route-mounting loop without error → routes registered.** Wiring audit: all files present,
moduleKeys (`opds`/`visitcategories`/`labtests`) consistent across couch/config/index/setupDesignDocs and
routePermissions/StaffForm/Navbar/DataTable.
**Verification caveat (corrected):** `authenticateToken` is a GLOBAL middleware mounted before routing, so a
token-less request returns **401 for *any* path — including non-existent ones** (confirmed: a random
`/definitely-not-a-route-xyz` also 401s). So a 401 proves *auth is live*, NOT that a route exists — the real
proof of route mounting is the app-assembly test above, not the 401. **Left for the operator:** authenticated
create-in-UI round trip (log in as admin → add an OPD/category/test → confirm persist+sync); code mirrors the
working `doctor` feature exactly. CouchDB reachable at the shared VPS (`vps.barqibazar.org`, 200).

## Requirements pivot — government district-hospital model (2026-07-17)

Clarified with the owner that this is a **Government District Hospital OPD & Revenue Management System**
(reference: **DHQ Hospital, Bagh, AJK**), *not* the private-clinic model the inherited docs assumed.
Re-aligned all `development-utils` docs (no code yet — phases 3+ not started):

- **Roles: two → four.** Super Admin (IT/Logicexer, system-level), Admin/MS (Medical Superintendent),
  Accountant, Receptionist (one per OPD, department-scoped). Supersedes the "two roles only" decision.
- **Categorized billing** added: General OPD · Emergency OPD · Laboratory · Health Card.
- **Fee model corrected:** category-driven — flat OPD fee (General/Emergency), sum of test prices (Lab),
  program-paid non-cash (Health Card). *Not* per-doctor `doctorFee + hospitalFee` (the old private model).
  Doctor is assignment/referral data, not a price driver.
- **Labs & Health Card moved from out-of-scope → in-scope.** Lab = test catalog + multi-test select +
  auto-total (we bill tests, we don't record results). Health Card = non-cash program visit.
- **Location hierarchy** District→Tehsil→Union Council→Village replaces the free-text location field.
- New target DBs noted: `opds`, `visitcategories`, `labtests`, `locations`.
- **Phases re-planned 3→12:** 3 OPD/category/fee config · 4 location + registration · 5 visit rewire +
  server-side receipt/token numbering · 6 General/Emergency collection · 7 Lab · 8 Health Card ·
  9 four-role permissions · 10 reporting + accountant reconciliation · 11 super-admin/system admin ·
  12 packaging.
- **Open business rules to confirm** (kept explicit, not guessed) — see `PRD.md §9`: doctor selection,
  emergency fee, lab receipt granularity (1 vs many), health-card exemption + reimbursement, accountant
  powers (view / verify / approve / refund / author fees).

Docs edited: `PRD.md`, `Phases.md`, `Architecture.md`, `Rules.md`, `Project-Status.md`, `Design.md`.
Phases 0–2 (fork, strip, env-isolation) are unaffected and stay ✅.

## Phase 2 — Environment isolation ✅ (2026-07-17)

The desktop was byte-identical to the clinic on every collision surface (PORT 8000, same remote CouchDB,
same generic DB names, same `clinic-management-system` local/logs paths). Isolated HRMS on all of them:

- **PORT:** `server/.env` + `.env.example` → **8100** (clinic = 8000). **Also `main.js` `SERVER_PORT` default
  → 8100** — main.js does NOT read `.env`; it presets `process.env.PORT` before the backend loads (so dotenv
  can't override it). *These two must stay in sync.* This was the bug that first launched the Electron server
  on 8000; fixed.
- **Local PouchDB:** `server/db/config.js` appDataPath `clinic-management-system` → `hospital-reception-management-system`.
- **Remote CouchDB:** all database names namespaced with `DB_PREFIX = "hrms_"` — applied centrally in
  `db/config.js` (`syncDatabase` remote target) and `couch.js` (creation list). Same shared CouchDB, separate data.
- **Logs / Electron store:** `server/utils/logger.js`, root `logger.js`, and `main.js` client store path all
  moved off `clinic-management-system*`.

**Verified running:** server boots standalone AND under Electron on `http://localhost:8100` (401 on protected
routes = auth live), port 8000 stays free, 4 electron procs, clean startup log.

### Run notes (dev on this machine)
- Deps installed at all three roots (`root`, `interface/`, `server/`); interface built to `interface/dist`.
- **Launch quirk:** the host shell sets `ELECTRON_RUN_AS_NODE=1` (VSCode/Claude Code runs under Electron-as-Node);
  child Electron inherits it and runs as plain Node (`require("electron")` returns a path string → `app` undefined,
  crash at `requestSingleInstanceLock`). **Fix:** `unset ELECTRON_RUN_AS_NODE ELECTRON_NO_ATTACH_CONSOLE` before
  `npm run start`. This is an environment quirk, not a code issue.
- Migration scripts under `server/scripts/` still reference the old path/deleted DBs — dead, left as-is.


## Phase 1 — Strip pharmacy / inventory ✅ (2026-07-17)

**Approach chosen:** *surgical* (not aggressive). UI fully stripped; backend stripped only where nothing
kept depends on it; the rest left as dead-code plumbing for Phase 4/5 to remove. This avoided pulling the
Phase 4 (appointment rewire) and Phase 5 (transaction rewrite) work forward.

### Backend
- **Deleted (no kept importer):** controllers `category, product, distributor, stock, procedure, disease`;
  routes `category, product, distributor, stock, stockHistory, procedure, disease`; design docs
  `category, distributor, procedure, disease`.
- **Dropped DBs (config + couch + setupDesignDocs):** `categories, distributors, procedures, disease`.
- **Kept as plumbing (referenced by not-yet-rewritten controllers):** `transaction.controller`,
  `refund.controller`, `stockHistory.controller`; DBs `products, stock, stockHistory, refund, refundRef` +
  their design docs. `transaction.controller` still imports `createStockHistoryEntry`; `transaction.routes`
  still registers refund routes; `appointment.controller.getAppointments/updateAppointment` and
  `reports.controller` still query products/stock/refund. **No controller bodies were rewritten.**
- Wiring edited: `index.js` (routes array), `couch.js`, `db/config.js`, `utils/setupDesignDocs.js`.

### Frontend
- **Deleted feature dirs:** `products, stock, categories, distributor, procedures, diseases, refund`;
  `features/reports/inventoryLedgerReport`; appointments `TreatmentDialog/` subtree + `TreatmentDialoguehooks/`
  + `Performancehooks/useFormValidation.js`.
- **Deleted page dirs:** `pos, products, stock, categories, distributor, procedures, diseases, refunds`;
  `pages/reports/DailyInventoryLedger.jsx`.
- **Edited:** `pages/index.js` (barrel), `main.jsx` (imports + routes), `components/Navbar.jsx`
  (removed Inventory group, POS button, procedures/diseases items, Daily Inventory Ledger),
  `conf/routePermissions.js`, `features/staff/components/StaffForm.jsx` (permission module list + blurb),
  `pages/Home.jsx` (replaced pharmacy dashboard with a reception placeholder — real dashboard = Phase 7),
  appointments `ViewAppointments.jsx` + `AppointmentTable.jsx` + `AppointmentTableColumns.jsx`
  (removed the "Suggest Treatment" flow that opened the deleted medicine/procedure dialog),
  `features/transaction/components/TransactionsDataTable.jsx` (removed RefundDialog + refund button/state).

### Left dead (unused, but still resolve — remove during Phase 5/7)
- `useTransaction.createPendingTransaction`, `useReports.getDailyInventoryLedger` /
  `exportDailyInventoryLedger` — call still-live backend endpoints; no callers remain.

### Follow-ups for later phases
- **Phase 2 (next):** env isolation — `server/.env` still shares the clinic's PORT + CouchDB; also
  `db/config.js` appDataPath is still `clinic-management-system`.
- **Phase 4:** remove appointment↔stock/products coupling in `appointment.controller`.
- **Phase 5:** rewrite `transaction.controller` fee-only; then delete the leftover
  `products/stock/stockHistory/refund/refundRef` DBs + design docs and the `refund`/`stockHistory` controllers.

---

## Patient categories & per-service billing (Hospital Setup → reception desks)

**What changed**
- `server/utils/patientBilling.js` (new, mirrored on the client at
  `interface/src/features/settings/utils/patientBilling.js`) is now the single definition of a patient
  category: `{ name, requiresCard, cardLabel, billing }`, where `billing` prices the category
  separately for **General OPD · Specialist OPD · Laboratory** —
  `{ mode: charge|free|percent|fixed, value, method: cash|health_card|bank_transfer|digital_wallet }`.
  Emergency stays free by hospital rule and is deliberately absent from the matrix.
- **"Free" is no longer a category** — an exemption is a billing *mode*. Legacy "Free" types are
  dropped on read (`withFeeDefaults`) and rejected on write (`updateFeeConfig`), which also enforces
  unique names and at least one category. Seeds updated.
- **Hospital Setup** gained a full-width "Patient Categories & Billing" section: per category, a card
  toggle + card-field label, and a 3-tile matrix (mode + amount + payment method) with a live preview
  of the General OPD fee. Specialist/Lab lists moved to a 2-column grid.
- **Reception desks** apply the rule: `fee = applyBilling(listPrice, ruleFor(type, deskService))`;
  the difference is recorded as `fee.discount`, and `paymentMethod`/`paymentStatus` come from the
  rule (program-paid visits also carry `healthCard: { number, beneficiary }`).
- **Specialist & Laboratory now capture the patient type** (previously General/Emergency only). It is
  auto-selected from the patient's stored record — as are the card number/holder/relation — and any
  correction is written back to the patient doc, so a card entered once follows the patient.
  A retired category on an old record falls back to the default instead of silently sticking.

**Watch out**
- The server still trusts the client's `fee.total`; the billing matrix is applied client-side only.
  Server-side re-derivation is still an open item.

---

## Service Card merged into Government Employee (one category, not two)

**What changed**
- "Service Card" is **no longer a patient category**. A service-card holder *is* a government employee,
  so the card moved onto **Government Employee**: that category now has `requiresCard: true` +
  `cardLabel: "Service Card No."`, and the desk asks for the card number / holder / relation there.
  Defaults are now **Civil · Government Employee · Health Card** (three, matching the desk's 3-col grid).
- `defaultRuleFor` treats government employees as **entitled** like card programmes — a *new* Government
  Employee category defaults to `free` + `health_card` on every service (the Super Admin can override
  per service in Hospital Setup). Civil still defaults to full fee in cash.
- **Migration on read** — `normalizePatientTypes` folds a legacy "Service Card" into Government Employee.
  The card is what entitles the holder, so the surviving category inherits the service card's card
  requirement, label **and billing matrix**: an install that had Service Card free while Government
  Employee paid keeps the exemption instead of silently starting to charge every government employee.
  If no Government Employee category exists, the legacy one is *renamed* into it. Since
  `getSettings` normalizes, existing installs migrate with no script and persist on the next save.
  `updateFeeConfig`'s unique-name check runs *after* the fold, so a payload holding both no longer 400s.
- **Legacy patient records** keep `patientType: "Service Card"` on their doc, so
  `resolvePatientTypeName(types, stored)` (server + client mirror) maps a stored name onto today's list:
  case-insensitive exact match → legacy Service Card reads as Government Employee → otherwise `""`.
  Used at the reception desk (category auto-select, "from patient record" badge, card carry-over) and in
  `PatientForm`, which also saves the resolved name back, so records self-heal as patients return.
- Seeds (`seed-massive`, `seed-stress`) drop the Service Card type; Government Employee now gets an
  `SC-…` number.

**Watch out**
- `isGovEmployee` matches `/^gov/i`, so any custom category starting with "Gov" inherits the entitled
  default and absorbs a legacy Service Card fold.
- Historical transactions keep the `patient_type: "Service Card"` snapshot they were printed with —
  reports over past days will still show that label. That is deliberate (a receipt is a record).

### Follow-up: Service Card merged into Government Employee + one-view Hospital Setup

- **"Service Card" is no longer a category.** A service-card holder *is* a government employee, so the
  card moved onto **Government Employee** (`requiresCard: true`, label "Service Card No."). Legacy docs
  migrate in `mergeServiceCardIntoGov` — the surviving category inherits the service card's card
  requirement, label **and billing matrix**, so a hospital that had Service Card free does not silently
  start charging government employees. `resolvePatientTypeName()` maps a *patient record's* stored
  category onto today's list, so an old "Service Card" patient reads as "Government Employee".
- **Default entitlement** (`isEntitled` = card programme *or* government employee): Civil pays the full
  fee on General OPD / Specialist / Laboratory; Government Employee and Health Card are free and
  program-paid on all three. Emergency stays free for everyone.
- **Hospital Setup is now a single view that never scrolls the page** (`useFillViewport`): fee tiles on
  top (General OPD fee editable, Emergency FREE, closing time, plus a "who pays the OPD fee" preview),
  then three equal columns that scroll inside themselves — Specialist fees · Laboratory prices ·
  Patient categories. **All editing happens in dialogs**: one for specialty/test (name + amount), one
  for a category (name, card requirement + label, and the 3-service mode/amount/method matrix with
  "All full fee" / "All free" presets). A new category re-derives its defaults from the name as it is
  typed, until the admin sets something explicitly.

### Follow-up: per-item exceptions inside a category

A category can now be free *overall* and still take money for named items.

- `billing.specialist.items` / `billing.laboratory.items` — `{ "<item name>": { mode, value, method } }`.
  General OPD has a single fee, so it takes no exceptions. An exception's fallback is **charge/cash**
  (that is why one gets added), unlike a service rule whose fallback follows the category.
- Helpers (both mirrors): `ruleForItem(type, service, item)` — exception wins, else the service rule;
  `priceItems()` prices a picked list line by line; `methodForLines()` collapses a mixed lab bill to the
  ONE method a transaction can record (charged lines win; ties → cash; nothing payable → the service's
  method, so it still reads as programme-paid); `exceptionsOf()` / `exceptionCount()` for the UI.
- **Laboratory is priced per test**, not as one total — so "free except the X-Ray = Rs 300 cash" bills
  Rs 300 and records `paid`/`cash`, while the waived tests stay on the slip at Rs 0.
- Desk UI shows the effective price per test/specialty (list price struck through, "Free" in green,
  a reduced/charged amount in amber) and, when a lab bill is mixed, names the tests being charged.
- Hospital Setup's category dialog gained an **Exceptions** panel: pick service → item (searchable,
  already-excepted items filtered out) → mode/amount/method → Add; existing exceptions are editable
  in place. Counts show on the service tiles and on the category row in the main column.

### Follow-up: the eight logic/flow defects, fixed

**1. Exempt vs programme-paid are now different things.** A rule's `mode` says HOW MUCH is due; its
`method` says WHO settles it. "Full fee + card programme" = the patient pays nothing and the scheme
OWES the fee; "Free" = nothing is due and nobody is billed. Before, both recorded Rs 0, so the Health
Card receivable was invisible in every report. Transactions carry `fee.programme` / `fee.collected`,
`paidAmount` = collected, and status `paid | health_card | partial | free`. Defaults changed
accordingly: Health Card → charge + programme; Government Employee → free (waived); Civil → charge/cash.
A legacy `free + health_card` rule migrates to `charge + health_card` (a programme cannot be billed
nothing); `free` always pins method to cash so the split stays unambiguous.

**2. Settings are live.** `SettingsProvider` refetches on the `settings` SSE topic (broadcast from every
settings write) and on window focus. It used to fetch once at mount — a desk opened in the morning kept
yesterday's prices until the app was restarted, which after the billing matrix landed was a money bug.

**3. The server prices the visit.** New `server/utils/feeEngine.js` `computeBill(settings, patient,
{deskCode, specialtyName, testNames, isNewPatient})` recomputes everything from the server's own
settings; `transaction.controller` no longer reads `fee.total` / `paymentMethod` / `paymentStatus` from
the request. Unknown test/specialty names are dropped with a warning rather than silently priced at 0.
`isNewPatient` (private registration fee) is decided by the ledger via `transactions/byPatient`, not by
the client. 12 tests in `server/test/feeEngine.test.js`.

**4. Exceptions survive catalogue edits.** Renaming a specialty/test carries its exceptions across
(`remapExceptions`, with a toast saying how many moved); deleting one removes them and says so in the
confirm dialog. Exceptions whose item no longer exists are flagged red in the dialog — they can never
fire, so they are no longer silently inert.

**5.** Covered by 1 — a mixed lab bill (scheme-covered tests + a charged exception) reports as
programme 400 / collected 300 / `partial` instead of collapsing to one method.

**6.** Specialist & Laboratory can register a walk-in / outside referral in place ("Register a new
patient" ⇄ "Back to patient search") instead of sending them to the General OPD queue first.

**7.** The Configuration screen's "Categories" and "Lab Tests" tabs are gone — they edited collections
nothing charges against, so a price set there never reached a desk; a Message now points at Hospital
Setup. `/hospital-setup` no longer sits behind the unrelated `visitcategories.view`; like `/settings` it
is absent from the route map (Super Admin bypasses it).

**8.** Every transaction stores `billing: { category, service, rules[] }` — the list price, the amount
due, the rule and whether it came from the category or an exception, per line. Card numbers are checked
for reuse on patient create/update (409 naming the existing holder), since one card number on two
patients means the scheme is billed twice for one beneficiary.

**Still open:** the `visitcategories` / `labtests` collections and their routes still exist (only
un-tabbed); catalogue items still have no stable ids, so exceptions are name-keyed and only survive
edits made through Hospital Setup.

### Ledger filtering: patient type, desk, date range (and two scalability bugs)

**UI.** The Transactions toolbar is now search + ONE "Filters · N" button. Everything else lives in an
OverlayPanel: quick ranges (Today / Yesterday / 7d / 30d / This month), an exact range picker, and
desk / patient type / status / handover. Applied filters read back as removable chips above the table,
so what is narrowing the ledger is visible without opening anything. A new **Patient Type** column shows
the category the visit was BILLED under, its card number, and `programme billed Rs N` when a scheme was
charged — a waiver and a programme claim both collect Rs 0, and only this tells them apart.

**Two real bugs found by probing the live 249k ledger, not by reading:**
- `category` was **silently ignored**: the plain fast path never excluded it, so every desk filter
  returned all 249,764 rows. Predates this work.
- A date range **crashed the request** ("Failed to load Transactions"): the date branch read every
  matching row into memory, and 30 days here is ~120k rows.

**Fix — one bounded rule instead of a branch per combination.** Each active narrowing contributes a
candidate key-range (`byPatientTypeDate`, `byCategoryDate`, `facets`, or `listByDate` for a bare date
window). The narrowest drives an early-stopping walk and the rest become in-memory predicates, so
adding a filter can only make the read smaller — and a filter can no longer be dropped because no
branch mentioned it. `countFacetRange`/`scanFacetRange`/`sendFacetPage` now take a view name and an
`emitsDoc` flag (`listByDate`/`byCategoryDate` emit the doc; asking for include_docs too fetched
everything twice). Whatever still reaches the legacy in-memory path is hard-capped at 20k rows and
reports `totalIsCapped`.

**Patient type got its OWN view, not another `facets` prefix** — a new prefix would rebuild the index
every ledger page depends on. Measured: the new view costs ~3 MINUTES to build cold on 250k rows, so it
is warmed at startup in `index.js` alongside the other heavy views; the first person to pick a patient
type must never trigger it.

Verified live (249,764 rows): default 45ms · Yesterday 42ms · Last 30 days 1.3s · Health Card 895ms ·
Civil+30d 593ms · Lab+Civil+30d 22ms · page 3 of 30d 15ms. No errors.

**Note for running the apps from a VS Code terminal:** `ELECTRON_RUN_AS_NODE=1` is inherited from the
extension host and makes Electron boot as plain Node (`app` undefined → `requestSingleInstanceLock` of
undefined). Clear it before `npm start`.

### The real cause of "slow" + "Failed to load" + "bounced to the login screen"

`middlewares/auth.js` validated every authenticated request by making an **HTTP round trip to the
server itself** (`axios.get(SERVER + '/admin/validate' | '/staff/validate')`, 10s timeout). So every
query carried a second full request plus its own DB lookup, and those loopback calls competed for
sockets with the requests that spawned them. Under ordinary use — two desks, open SSE streams, a report
running — the self-call stalled, and a stall was returned as **401**, which the client correctly treats
as a dead session and sends the user back to **login mid-session**. Same root cause for all three
symptoms.

**Fix:** `resolveAdminFromToken()` / `resolveStaffFromToken()` extracted from the two validate
controllers (logic unchanged) and called **in-process** by the middleware, plus a 3s success-only token
cache so the burst of parallel calls one screen makes costs a single account lookup. Failures are never
cached, so revocation and permission changes still take effect immediately.

Measured on the 249,764-row ledger, before → after (warm):
`default 45ms → 8ms · Last 30 days 1345ms → 26ms · Health Card 895ms → 28ms`.

Paginator counts: `COUNT_CAP` 5000 → 1500 and `COUNT_TTL_MS` 20s → 120s. Counting to 5000 cost ~900ms,
and every recorded fee clears the cache (invalidateRollup), so a busy desk paid it on every filter
change. 1500 is 100+ pages; the page itself stays index-exact, so all that is lost past the cap is
whether "1500+" means 1600 or 90,000.

Verified end to end for BOTH role paths (MS sees the hospital, receptionist sees only their own):
every filter and combination returns in 4–800ms cold, tens of ms warm, no errors.

**Careful when probing the API during a session:** admin/staff accounts hold ONE active token
(`adminDoc.token !== token` → 401), so logging in over HTTP as the same account the app is using
silently kicks that session to the login screen. Probe with a different account (`ms` / `Ms@12345`,
`reception_general` / `Reception@123`).

### Hospital Setup: bulk price tools + a display bug worth remembering

**Bug fixed — the "Who pays the OPD fee" tile printed the amount DUE, not what the patient hands over.**
With Health Card and Government Employee both on `charge + health_card`, all three categories read
"Rs 20.00", i.e. exactly the confusion the exempt/programme split exists to remove. It now uses
`priceLine()` and shows `Rs 20.00` / `Rs 0 · prog.` / `Free` — the patient's figure, with programme-billed
called out. **Rule: anywhere a category's money is shown to a human, show `collected` (and `programme`
separately); `applyBilling` alone is the amount due and is not a patient-facing number.**

**Price tools** (Specialist fees · Laboratory prices): tick rows (or take the whole search-filtered
list) → Set every price to / Increase by % / Decrease by % / Round to nearest. A live preview lists
every row that actually changes (old → new, plus the catalogue total), and the confirmation repeats the
real figures rather than a bare count. Bulk remove takes each item's billing exceptions with it, exactly
as a single delete does. Repricing 16 tests was 16 edits and 16 chances to mistype.

**Category dialog** gained "Copy from…" (adopt another category's whole billing matrix) and a third
preset, so the three real cases are one click each: all full fee · cash / all billed to programme /
all waived.

Note on the current data: Government Employee is `charge + health_card` (programme-billed) because the
Service Card merge inherited that card's billing. If nobody actually reimburses government employees,
set that category to "All waived" — one click now.

### User Management: multi-desk was never saved, and never enforced

**Two compounding bugs, both silent.**

1. `interface/.../staff/api/staffApi.js` destructured a fixed field list that **omitted `allowedOpds`**.
   The form collected it and the server stored it, but the API layer dropped it in between — so picking
   several desks looked saved and wasn't. (Same class of bug as the patient card fields before it: an
   allow-list in the API layer that silently discards anything not named in it.)
2. `utils/opdScope.js` matched `allowedOpds` entries by `o.id`, i.e. legacy OPD *documents*. The form
   produces desk **codes** (`["general","laboratory"]`), for which `o.id` is undefined — the id list came
   out empty and every receptionist fell through to "unrestricted". The restriction enforced nothing.

Fixed: the API sends the whole payload (and drops a blank password on edit rather than saving one);
`opdScope` understands BOTH vocabularies — desk codes take priority, legacy `{id,name}` still matches by
id, `opdType`-only and `department` accounts still resolve, and no assignment still means unrestricted.
`isOpdAllowed(user, opdId, deskCode)` now takes the transaction's `category.code`. 5 new tests.

**Errors now name the field.** `staff.controller` returns `{message, field}`: "The username “x” is
already taken." / "This CNIC is already registered to another user." instead of one combined
"Username, CNIC, or Contact Number already exists" that forced the admin to guess. Required-field and
password-length checks return the same shape.

**StaffForm** validates everything before the request (so one pass fixes the whole form, not one problem
per round trip), highlights the offending input, shows a banner, and translates API failures properly —
`error?.response?.data?.message` alone rendered the literal string "undefined" on a network error.
Re-seeds cleanly when the dialog switches user (keyed on `_id`), and switching Multiple→Single keeps the
first desk instead of emptying the assignment. Dialogs widened to 96rem with a `78vh` content cap.

**Left alone deliberately:** `canManageStaff` is Super-Admin-only although the comment above it says
"Super Admin + Medical Superintendent may manage staff" — the MS gets 403 on every staff call. Widening
who may create accounts is a security decision, not a cleanup; flagged for the user.

### "Error editing staff details" — a design-doc view that was never created

`updateStaffMember` checked username/CNIC/contact uniqueness against
**`staff/byUsernameCnicAndContactNumber`, a view that does not exist** in `designDocs/staff.design.js`
(which defines only `byUsername`, `byAdminIdUsernameCnicAndContactNumber`, `byAdminId`,
`byUserIdAndId`). PouchDB throws on a missing named view, the catch-all turned it into
`500 {message: "Error editing staff details"}`, and the real reason sat in the server log.

So **editing a username, CNIC or contact number always failed**, while editing only the name, role,
desks or permissions worked — the conflict list stayed empty and the broken query never ran. That is
why it looked intermittent, and why my earlier round-trip probe missed it: I re-sent the same username.

Fixed by using the admin-scoped index create already uses, one indexed lookup per changed field (which
also keeps uniqueness inside the hospital's own accounts). The 500 fallback now returns the underlying
message instead of a label that names nothing.

**Confirmations, only where they earn their place.** Saving an edit lists the actual before/after —
name, username ("they must sign in with the new one"), role, desks, which permission groups moved,
"Password will be reset" — and warns that a role/permission/username change signs the user out. An
unchanged form says "No changes" rather than confirming nothing. Creating an account with zero
permissions confirms once. Routine creates are not interrupted.

Verified live: change username **and** password in one save → 200, new credentials log in; renaming onto
a taken username → `{"message":"The username “accountant” is already taken.","field":"username"}`.

### Registration desk empty on first login (patient types missing until a reload)

`SettingsProvider` wraps the router in `main.jsx`, so on a cold start it mounts **before anyone has
signed in**. `GET /settings` answered `401 "Bearer token is required."`, `settings` stayed null, and the
fetch was mount-only (`useEffect(..., [])`) — so nothing ever tried again. The registration desk had no
`patientTypes`, no fees, nothing. Reloading "fixed" it only because by then a token existed at mount.

Two independent recoveries, because relying on the login screen to remember is how this breaks again:
- **Explicit:** `AUTH_CHANGED_EVENT` ("hrms:auth-changed") is dispatched after `saveUserData` +
  `clearAuthCache` on BOTH login paths (Super Admin and staff) and on logout in `AuthLayout`, so the
  next session's settings load immediately and a different user never inherits the previous one's.
- **Self-healing:** while settings are still null the provider retries every 2s (max 20 attempts) and
  stops the instant they arrive — a normal start costs nothing, and any sign-in path that forgets to
  announce itself still recovers on its own.

A pre-login 401 is now expected and no longer logged as an error. Same class of bug as the desks running
on stale prices: state fetched once, at the wrong moment, with no path back.

### Plain words instead of "programme"

The billing screens spoke in scheme/programme jargon that reception staff do not use. Renamed
throughout the UI — **display text only; the stored field names (`fee.programme`, method
`health_card`) are unchanged**, so no data or API contract moved:

| was | now |
|---|---|
| Card programme (billed) | **Card pays (no cash)** |
| Full fee · programme | **Card pays** |
| Rs 0 · prog. | **Card pays** |
| Programme (row label) | **Card pays** |
| programme billed Rs 20 | **card pays Rs 20** |
| Billed to the Health Card programme | **Health Card pays this — take no cash · Card 1234** |
| All billed to programme | **Card pays for everything** |
| All waived / Free (waived) | **Free for everything / Free** |
| Exceptions | **Special prices** |
| concession applied | **discount applied** |
| Paid by | **Who pays** |
| Fixed | **Fixed price** |

The "Who pays" chip at the desk no longer repeats the method after the rule ("Card pays · Card pays").
Keep new copy in these terms: the patient either **pays cash**, or the **card pays**, or it is **free**.

### Remembering how a patient pays

The desk had no payment choice at all — the method came entirely from the category's rule. Now the two
questions are separated properly:

- **How much, and whether the CARD owes it** — still the category's rules, still priced on the server.
- **How the patient hands over THEIR share** — the desk's choice: Cash · Card machine · Bank transfer ·
  Digital wallet. `TENDER_METHODS` excludes `health_card` on purpose: that is not a way of paying, it
  means the scheme owes the money.

`settle(lines, tender)` and `computeBill(..., {tender})` accept the choice; the server validates it
against `isTenderMethod` and **ignores anything else**, so a bad or crafted value falls back to the
rule rather than reaching the ledger. Verified: a Health Card visit sent with `tender: "card"` still
records `health_card / health_card` with `collected: 0` — a tender cannot turn a scheme-owed visit into
a cash one.

Stored on the patient as `lastPaymentMethod` + `lastPaymentRef`, and pre-selected the moment that
patient is picked (with an "as last time" hint). New transactions carry `paymentRef` for non-cash
tenders. Reports need no change: any non-cash tender buckets as "digital", `health_card` stays the
scheme's receivable.

`patientApi`'s field allow-list had to be extended again — that layer has now silently dropped fields
three times (CNIC/card-holder, `allowedOpds`, and these). **Anything added to a patient or staff record
must be added there too, or it vanishes without an error.**

Note on card numbers: the desk asks for a **slip / approval reference (last 4 digits)** for a card
machine payment, not the full card number — storing a full PAN is a real compliance problem and buys
nothing here. The Health Card / Service Card NUMBER is different: that is the entitlement, and it is
stored in full as before.

### Card amount made visible + per-employee daily closing (and a ledger bug it exposed)

**Bug found while doing this.** When the programme/cash split landed I updated the TOP-LEVEL totals in
`feereport.controller` and `rollup.js` but not their `bump()` helpers — which build
byReceptionist / byDesk / byCategory / byMethod. `bump` still bucketed by payment method alone, so a
mixed bill (card owes 400, cash 300, method "cash") added the **whole 700** to that receptionist's
`cash`. Reconciliation reads `r.cash` as "expected in hand", so the daily closing would have written a
Rs 400 shortage into someone's ledger as a debt they never owed. Both `bump`s now take `programAmt` /
`collected` (falling back to the method for pre-split rows), and **ROLLUP_VERSION 2 → 3** so every
cached day rebuilds instead of serving the wrong split. Verified: per-staff cash sums exactly to
totals.cash (6,870 on 2026-07-29).

**The amount is now on screen.** Transactions gained **Total · Cash taken · Card pays** columns — a card
visit used to read Total 20 / Paid 0 with the missing 20 explained nowhere. `cardOwed()` falls back to
the method for older rows so historic entries are not blank.

**Daily closing drill-down.** Clicking a staff row still opens Count cash, but it now shows their day:
Visits · Cash collected · Card pays · Non-cash taken · Handed in earlier · **Should be holding**, then
the actual visit list (time, patient, desk, and per-visit `card Rs N` / cash / free / tender tag) with a
cash subtotal. The point is that a shortage can be argued about with the visits open rather than from a
single total. The staff table gained a "Card pays" column and the summary strip a "Card pays" KPI,
both labelled as NOT cash to hand over.

### Registration history per employee on Daily Closing (+ a zero-width report window)

The staff row's Action column gained a second button, **Registration history**, beside Count cash. It
opens that employee's own registrations over a period they choose (this day · +6 before · +29 before ·
from the 1st), anchored on the DAY BEING CLOSED rather than today — reviewing last Tuesday means that
Tuesday's week. Shows Registrations · Cash · Non-cash · Card pays · Free visits, then the visits
themselves (when, receipt, patient + category, desk, cash, card pays). Available even after the day is
closed: looking up what someone registered is not part of counting cash.

**Bug found doing it — `/transactions/report` returned nothing for a same-day window.** It did
`parseISO(endDate)`, and a plain "YYYY-MM-DD" parses to MIDNIGHT, so start and end were the same
instant and every transaction fell outside. Callers passing a full date-TIME worked, which is why it
survived. Now a bare date means the whole day (`startOfDay`/`endOfDay`) while an explicit date-time is
still honoured to the second.

Verified against live data: summary `visits=2 cash=20 cardPays=20` vs drill-down `rows=2 cash=20
cardPays=20` — MATCHES, per row (`Ahmed Satti card=20`, `Fahad Mughal cash=20`).

**Note to self on verifying:** a PowerShell ParserError aborts the ENTIRE script before any statement
runs. A restart block that fails to parse leaves the old server running, and the next probe then
"disproves" a fix that was never loaded. Check the restart actually happened before trusting a result.

### The gap list, closed

**1. Tests where the bugs actually are.** 68 → 103, and the controller layer is no longer untested.
- `test/helpers/fakeDb.js` — an in-memory PouchDB stand-in (per-db view functions, real 409 on a
  revision clash, an unknown view THROWS like the real thing). Controllers are now testable with no
  database, server or login.
- `designDocContracts.test.js` — requires the design docs and asserts every `db.query("doc/view")` in
  the server resolves. **This one test kills the whole class of bug** that produced "Error editing
  staff details". No exemptions: everything referenced today resolves, so the bar stays "all of them".
- `staffController` (9) · `patientController` (7) · `transactionController` (10) — each pins a bug that
  actually happened, including "an inflated total in the request is ignored" and "a tender cannot turn
  a card-owed visit into a cash sale".
- `apiPayloadContracts.test.js` — fails if either record API goes back to re-listing fields.

**2. The client hand-copy is gone.** `scripts/sync-client.js` mirrors `interface/src` (delete included);
`build:client` runs it first, so the client cannot be built from stale source, and `npm test` runs
`--check` which fails on drift. It caught 28 unsynced files on its first real run.

**3. API allow-lists removed.** `patientApi`/`staffApi` spread the payload and strip only genuinely
client-side keys. Adding a field to a record needs no change there — the pattern that silently ate
CNIC, the card block, `allowedOpds` and the payment method is gone.

**4. Dead catalogues removed** — visitcategory/labtest routes, controllers, pages, features, permission
entries and the `/labcollection` + `/healthcard` legacy screens. The databases and design docs are kept
(data preserved, still backed up). `/visitcategories` and `/labtests` now 404.

**5. Stable catalogue ids.** Items carry `id` (stamped on read AND write, so old data gets one on first
load); special prices key by it, with name lookup kept as a fallback. Renaming a test no longer detaches
its price — proven by test, including the legacy name-keyed path.

**6. MS access.** `canManageStaff` now includes staffRole "admin" (creating/altering an MS stays
Super-Admin-only). Hospital Setup is gated on `staff.view` — only the MS preset grants it — and the
navbar shows it to them, so the day-end closing time they alone may set is finally reachable.

**7. Multiple sessions.** The admin doc keeps up to 5 live tokens instead of one, so signing in on a
second machine no longer throws the first to the login screen. Staff were already multi-session.

**8. Staff audit trail.** Every edit appends `{at, by, changes[]}` to the account's `changeLog`
(newest first, capped at 50), recording name/username/CNIC/contact/role/desks/permissions changes and
password resets.

**9. Card numbers are claimed atomically.** A `cardclaim:<owner>:<card>` document — whose _id the
database will only allow once — decides it, so two desks registering the same card concurrently produce
one 201 and one 409. Claims live in the id-counter database, NOT among the patients, because
`getAllPatients` takes its total from that database's `doc_count`.

Verified live: two concurrent admin sessions both valid · MS lists 23 staff · 16/16 lab tests carry ids
· retired endpoints 404.

### Patient Type: tick list instead of a row of buttons

The SelectButton rendered three full-width buttons on their own row (`grid-cols-3`, `py-3`) — a lot of
vertical space on a desk that must fit one screen, and it said nothing about what each choice costs.

Now a wrapping tick list: a check box, the name, a card icon when the category needs a card number, and
a chip showing what THAT option costs at THIS desk (`Full fee` / `Card pays` / `Free`). The per-desk
summary chip that used to sit beside the label is gone — it is on every option now, so the price is
visible while choosing rather than after.

**Still single-select.** It looks like a tick list because that reads as "pick the one that applies",
but a patient has exactly one category: `patientType` is a single string on the patient record, on the
transaction snapshot, in the billing lookup, in the `byPatientTypeDate` index and in every report.
Multi-select would break all of it.

**Keyboard flow preserved.** A hand-rolled list is invisible to the desk's Enter/↓ navigation, which
only looked for inputs, dropdowns and `.p-selectbutton .p-button`. `focusOrder()` and `move()` now also
recognise `[data-navgroup]`, treating the whole group as ONE stop (as a SelectButton was), and ← →
move between options — that is what the SelectButton gave for free, and this desk is worked by keyboard.

### Patient Type tiles: bigger, and driveable by number

Enlarged to proper tiles — 22px check box, name at 0.95rem, the price for THIS desk on a second line,
a card icon when the category needs a card number, and an even grid so they are the same size. This is
chosen on every single registration, so the room is earned.

**Number shortcuts.** Each tile shows its position; pressing 1-9 while the group has focus picks it
outright, ← → still step through. The label says so: "press 1-3 or ←/→".

**A trap worth remembering:** Enter both activates the focused button AND advances to the next field.
Navigation used to land on the FIRST option of a group, so pressing Enter to move on would silently
re-select option 1 over the category that came from the patient's own record. `focusOrder()` now lands
on the tile with `aria-checked="true"` — arriving on the chosen option makes Enter a no-op, as intended.
Any future hand-rolled option group needs the same treatment.

---

## Health Card claims, card status, and the OPD fee rule

**The fee policy**
- **Everyone pays the General OPD fee.** `settings.opdFeeUniversal` (default true) forces General to
  charge/cash in `feeEngine` regardless of the category's own rule, so it also holds for categories
  saved under the older defaults — no migration. Turning it off in Setup → Fees hands General back to
  the per-category rule. The audit line for a policy-priced visit reads `source: "policy"`.
- Category defaults are now **per service**: General = pay cash for everyone; Specialist/Laboratory =
  free for a Government Employee (their service card entitles them), programme-billed for a Health Card,
  cash for Civil. Defaults only fill rules that were never set.

**Card status — the three-way money split**
- A patient carries `cardStatus: active | inactive | unknown` (+ `cardStatusAt` / `cardStatusBy`). The
  desk confirms it when it takes the card; the answer is saved and offered again next visit.
- `splitDue` now returns **three** numbers. An inactive card cannot be billed, so the patient pays and
  the amount is recorded as `fee.recovery`: cash IN that the hospital owes back once the scheme pays.
  **`recovery` is part of `collected`, never added to `total`** — counting it as both cash and a scheme
  receivable would double every such visit in revenue. There are tests pinning exactly this.
- `unknown` reads as honoured, so patients registered before this keep behaving as they did; the desk
  refuses to take a Health Card visit without an explicit answer.

**The claim ledger** (`claims` DB · `utils/claims.js` · `claim.controller.js`)
- Claims are raised **server-side** inside transaction create (`raiseClaim`), idempotent on
  `transactionId`, and voided when the visit is voided. There is deliberately no create route: a claim
  is a demand for public money.
- `fundedBy` is the whole point — `"programme"` (card was active; money received is income → `settled`)
  vs `"patient"` (card was inactive; money received is theirs → `refund_due` → `refunded`).
- Lifecycle guarded by `TRANSITIONS`; receiving does not rest on `received`, it resolves straight to
  settled/refund_due depending on who funded it. Every change appends a history line.
- A short payment refunds **what was received**; `refundInFull` absorbs the shortfall and records it as
  `refund.absorbed` rather than hiding it.

**Screens**
- **Health Card Claims** (accountant, `/health-card`, `healthcard` permission): tiles → Claims tab with
  bulk submit (batch ref required) / receive / reject / write-off (reason required), Refunds due tab
  paying cash against a printed `RefundSlip`.
- **Daily Closing** shows refunds paid today as its own hospital-level cash-out strip — they belong to
  no receptionist's desk, so they are NOT in anyone's expected cash. Also flags cash collected against
  inactive cards. **Revenue Dashboard** gained a "Card Scheme Position" strip (a position, not a period —
  it ignores the date filter).
- **Hospital Setup** is now four tabs (Fees · Services · Categories · Health Card). The per-service rule
  collapsed from mode+amount+method into ONE choice — **Patient pays / Free / Card pays** — with
  percentages, fixed prices and other tenders behind an Advanced drawer that auto-opens when a saved
  rule needs it.

**Watch out**
- `claims` must stay in the CouchDB sync list (`db/config.js`) or LAN desks diverge.
- The client project's `main.jsx` had gone stale at HEAD (imported pages its own barrel no longer
  exported, so the client interface build was broken before this work). It is now the same file as the
  desktop one again — they are meant to be byte-identical.
- The client project still routes a legacy `/healthcard` path; both it and `/health-card` now render the
  claims screen.

## Hospital Setup rebuilt around fee categories (2026-08-03)

**The change**: the screen's tabs used to be the *system's* concerns — Fees · Services · Categories ·
Health Card. Answering "what does a Health Card patient pay for a CBC?" meant visiting three of them.
The tabs are now **Base Prices, then one tab per fee category, then `+`**.

- `features/settings/components/setup/CategoryPricing.jsx` (new) — one category, one screen. Every
  billable service is a row: **Service · Standard · <Category> pays · Settled by · reset**. Typing a
  price sets it for that category only; typing **0** makes that one service free; the reset arrow puts
  it back on the standard price.
- **Base Prices** merges the old Fees + Services tabs (OPD/consultation/registration, Emergency, closing
  time, the universal-OPD switch, and both priced catalogues with search + bulk price tools).
- A category is billed one of four ways (`categoryModeOf`, read back from the rules, never stored):
  `standard` · `custom` · `free` · `card`. **`free` shows no price list at all** — just a green panel,
  which is what "Service Card holders are completely free" should look like.
- The **Health Card flow** (card active vs inactive, link to claims, "this bills a scheme but never asks
  for a card number") renders inside a category tab, and only when that category actually bills a
  scheme. Civil never sees a "Settled by" column.

**No data or server change.** A per-category price is the existing `{mode:"fixed", value}` rule, and a
per-item one is the existing `billing[service].items[itemId]` entry — so `feeEngine.computeBill`,
receipts and reports are untouched. All 137 server tests still pass.

**Watch out**
- A `free` category still pays the General OPD fee while `opdFeeUniversal` is on — the hospital rule
  outranks the category. The green panel says so explicitly and offers the switch; do not let that
  caveat be edited out, it is the difference between "free" and "free except the Rs 20 they hand over".
- The `+` tab is a real `TabPanel` that is never selected: `onTabChange` intercepts its index, opens the
  add dialog and leaves `activeIndex` alone. Deleting a category clamps `tab` in an effect.
- The seeded "Government Employee" reads as `custom` (free at specialist/lab, cash at general), not
  `free`. That is accurate; one click on **Completely free** converts it.

**Verified in the running app** (Electron driven via playwright-core `_electron`, Super Admin): opens on
Base Prices; tabs render `Base Prices · Civil · Government Employee · Health Card · Add category`.

- `categoryModeOf(type, opdUniversal)` **ignores the General OPD rule while the universal OPD rule is
  on** — that rule cannot fire, so it is not evidence. Without the flag the seeded Government Employee
  read as "Custom prices" over a table of zeros; with it, it reads **Completely free** and shows the
  green panel (plus the "the desk still takes Rs 20 at the counter" caveat), and Health Card reads
  **Card scheme pays**. Pass the flag at every call site or the verdict regresses.
- A row is badged FREE whenever the patient pays 0, whether that came from a per-row override or from
  the whole service being free. The reset arrow still appears only for genuine overrides.

**Every category tab renders the SAME layout** (follow-up pass). There is deliberately no per-category
UI: no green "this one is free" panel, no Health-Card-only explainer or claims link, no column that
appears on one tab and not another. Only the numbers differ between Civil and Health Card.

- Fixed shape on every tab: name + card chip + Rename/Delete → one row of billing buttons + card toggle
  → the price table `Service · Standard · Pays · Settled by · reset`.
- **Settled by shows on every category**, not just card ones — a column that comes and goes is what made
  the tabs feel like different screens. Rows that cost nothing show `—`.
- An overridden price is tinted amber instead of badged, so an edited row is the same height and shape
  as an untouched one.
- The per-row search belongs in the **Service** header cell. Its own trailing cell (2rem) pushed it off
  the right edge of the card — caught only by running the app, not by the build.

**Scope split + the scroll bug (follow-up 2).**

- **Hospital type (government/private) and the private-only consultation & registration fees moved to
  System Config → Hospital Type** (`features/settings/components/setup/HospitalTypePanel.jsx`, new
  section in `SystemAdmin.jsx`). It is commissioning configuration, not day-to-day pricing, and it was
  the most destructive control on the fee screen. Hospital Setup no longer calls `updateNiche` at all —
  echoing it back on every save would let a stale copy there undo a change made in System Config.
  Base Prices shows the consultation fee READ-ONLY for a private hospital so the figure is still visible.
- **General OPD + Emergency OPD are set on Base Prices**; they are the two desks whose price is a
  single number rather than a list.
- **No health-card functionality on this screen.** The "Settled by" (Patient/Card) column, the "Card
  scheme pays" mode and the card-number toggle are gone; Health Card is edited exactly like Civil.
  `categoryModeOf` now judges on the AMOUNT only (free | standard | custom) — who settles a line is a
  per-visit question answered at the registration desk (is the card active?), not a category setting.
  **The stored `method: health_card` is preserved**: `commitPrice` keeps it, and "Pays full price"
  spreads over the existing rule instead of replacing it, so claims still raise. Only "Completely free"
  drops it, which is correct — nothing due means nothing for a scheme to owe.

**`useFillViewport` was silently dead on any screen whose ref sits behind a guard.** It began with
`const el = ref.current; if (!el) return;` and its deps never change, so that one run was its only
chance to attach. `HospitalSetup` renders a read-only tree (no ref) while `isAdmin` is false during
auth load — the effect bailed, the hook returned `undefined` forever, and the screen grew the page
instead of filling the viewport. No error, just an unexplained scrollbar. Fixed: listeners attach
unconditionally, `measure` re-reads the ref, and the ResizeObserver watches **`document.body`** (which
always exists) so a late-mounting element still triggers a measure. Verified: `documentElement.scrollHeight
== innerHeight` on all four tabs, root exactly 814px. Also `.hms-tabs-nogrow` sets
`overflow: hidden` on `.p-tabview-panels` so only the lists scroll.

**Testing note:** `.p-tabview-nav li:has-text("X")` is unreliable for clicking tabs — substring
matching hits the wrong `li`. Click `.p-tabview-nav .p-tabview-nav-link` by `nth(i)` instead. Two
"bugs" I chased were this locator, not the app.

**Boxed layout, no dialogs, one Save (follow-up 3).**

- `features/settings/components/setup/Box.jsx` (new) — the single container the whole screen is built
  from: header + scrolling body + optional footer. Every tab is the SAME four boxes: General OPD ·
  Emergency OPD · Specialist list · Laboratory list. Base Prices holds the hospital's own prices;
  each category tab holds what that category pays.
- **Nothing on this screen opens a dialog any more.** The item editor, category add/rename, bulk
  "price tools" and every `confirmDialog` are gone. Names and prices are typed in place, rows are added
  with **Add** and removed with the bin, a category is renamed by typing in the header field, and the
  `+` tab appends one.
- **One Save.** All edits are local; `snapshot()` (a JSON of opdFee/opdUniversal/closingTime/the three
  lists) drives both the dirty check and the payload. Save is disabled until dirty, an "Unsaved changes"
  chip appears, and `beforeunload` warns on leaving. Because nothing persists until Save, deleting a row
  or a category needs no confirmation — leaving the screen discards it.
- New catalogue rows get a local `id` immediately (`newId()`). A category price points at an item BY id,
  so a row without one would detach its price the moment it was renamed in the same session.

**`Box` needs `h-full` — this is load-bearing, do not "simplify" it away.** As a bare grid item the box
did not stretch to its row: measured 501.5px inside a 529.5px row while the box beside it filled the row,
so the two columns ended at different heights and their footers sat on different lines (`align-items`
computed as `normal`, `align-self: auto`, both heights auto — it still would not stretch). The grids also
carry `xl:grid-rows-1` / `auto-rows-fr`. Verified: every box row now reports equal heights.

**Mistake worth not repeating:** a UI driver script typed into the Base Prices catalogue instead of the
category tab and saved it, dropping Medical Specialist from Rs 100 to Rs 20 in the REAL config. Caught
by reading the screenshot's total (Rs 1,220 where 13x100 should be Rs 1,300) and restored. When driving
this screen against live data, read values back and diff them — the boxes look alike, and the base
catalogue is one tab away from the per-category prices.

## Release preflight — no installer without the printer & scanner tests (2026-08-03)

`hospital-reception-management-desktop/scripts/preflight.js` runs four gates and **exits non-zero, so
no artifact is produced**:

1. **Server, billing & ledger** — the existing 137 `server/test` tests.
2. **Printer (ESC/POS)** — `interface/test/escpos.test.js`, 12 tests on the actual bytes: `ESC @` init,
   `GS V` cut, the receipt QR's `GS ( k` **pL/pH length header** (including a >252-char payload so pH
   is exercised), `ascii()` stripping non-printable/Urdu, `wrap()` never exceeding the paper, and the
   42/12/24 Font A geometry the slip layouts count on.
3. **Scanner** — `interface/test/scannerBurst.test.js`, 13 tests: machine-vs-human at real timings,
   the GRACE leak accounting, minLength, mid-burst pause, buffer clearing, the 35ms boundary.
4. **Reception client in sync** — `sync-client.js --check`, so the desks can never ship built from
   stale interface source.

Wiring: `build-installer.js` runs it BEFORE `build-interface` (fail ⇒ nothing on disk to sign by
mistake); `--skip-tests` exists for throwaway local builds and warns loudly. `desktop: dist` and root
`dist:client` also gate on it. Scripts: `interface: test`, `desktop: test:ui / test:all / preflight`,
root `preflight` + `test`.

**Verified the gate really blocks**: broke `Escpos.cut()` on purpose → preflight failed 1 of 3, exit
code 1, no new .exe (existing artifact's mtime unchanged). It also caught genuine client drift from the
scanner refactor on its first real run.

**`interface/src/hooks/scannerBurst.js` (new)** — the machine-vs-human decision lifted out of
`useScannerCapture` so it can be tested without a DOM. The hook keeps the DOM half (which field leaked,
how to repair it) and delegates the decision. Faithful 1:1 extraction; `interface` is `type: module`
and `utils/escpos.js` is dependency-free, so both import straight into `node --test`.

**Verification boundary — a real scanner has NOT been exercised.** Synthetic input cannot imitate one:
Playwright/CDP keystrokes measured **15-63ms apart** (threshold is 35ms, so the hook correctly read
them as human typing — an early "leak" result was my test being too slow, not a regression), and
in-page `dispatchEvent` keydowns fire at ~5ms but insert no text, so the field-leak repair cannot be
observed that way. The registration desk loads clean (0 console errors). **Worth one manual scan with
the real USB scanner after this change.**

## Accountant: Health Card + Patient Flow, and the client-side render bugs (2026-08-03)

**`/patient-flow` no longer borrows `staff.view`.** That key also opens `/staff`, `/staff-overview` and
`/hospital-setup`, so the only way to give an accountant the arrival graphs was to hand them user
management too. It now carries `["patientflow.view", "staff.view"]` — `allows()` accepts an ARRAY as
any-of, so existing MS accounts keep access with no migration while new grants use the narrow key.
`LIVE_MODULES` needs `.flat()` or `k.split` throws on the array. Navbar's Patient Flow entry moved from
a role check to `hasPermission("patientflow","view")` (role kept as fallback).

**Accountant now has `healthcard: {create,view}` + `patientflow: {view}`** in `build-base.js`, plus
`bootstrap.ensureAccountantPermissions()` (called from `server/index.js`) which adds ONLY those two keys
to `staffRole === "accountant"` docs on existing installs — changing the seed alone does nothing for a
hospital already running. **Verified live**: both accountant accounts (`usmanarif`, `accountant`) came
back from `/staff` with both flags true. Note: permissions are in the JWT and compared per request, so
those accountants get one `PERMISSIONS_CHANGED` 401 and must sign in again — expected, not a bug.

**Revenue Dashboard printed `NaN undefined – NaN`.** `useFeeReport`'s failure fallback had
`window: {}` — and `{}` is TRUTHY, so `win ? formatDates(win) : ""` walked past its own guard into
`new Date(undefined)`. Fallback is now `window: null` + `failed: true`; the period label is derived from
the range the screen already holds (never depends on a reply); `dayLabel` returns "" for an invalid date.

**Worse than the NaN: a failed report read as a quiet day.** The fallback is all zeros, so a dead
connection rendered "Rs 0 collected · 0 visits" on the accountant's money screen with nothing to
distinguish it from real takings. There is now a red "these figures could not be loaded" banner + Retry,
driven by the new `failed` flag.

**`interface/test/routePermissions.test.js` (11 tests, in preflight)** pins the access matrix: accountant
reaches health-card + patient-flow but NOT /staff, /staff-overview, /hospital-setup, /system; an MS with
only `staff.view` still reaches patient-flow; every role's landing route is one it can open; the map's
key shapes stay valid. Preflight now runs 36 interface tests.

**Corrected a wrong theory of my own:** I suspected staff accounts received empty settings (no hospital
name / no patient types) because `getSettings` computes `key = req.user.role !== "admin" ? adminId : _id`
and staff docs have `staffRole`, not `role`. **That path is fine** — verified against the live API that a
staff token returns clinicName, opdFee, all 3 patient types, 13 specialties, 16 lab tests. The blank name
I saw was my probe sampling before the async settings load finished. Do not "fix" that scoping.

**Still unreproduced:** the user's report of "types not showing" and card layout problems on the client.
Registration renders its patient-type chips correctly and settings arrive intact. Needs the specific
screen + role before changing anything.

**Driver gotcha:** the client keeps its session across runs, so a driver that only fills the login form
when it sees `#identifier` silently tests whatever account was left signed in. Clear cookies +
localStorage and reload FIRST — two of my "findings" were actually the previous account.

## Upgrading an EXISTING install — tested, not assumed (2026-08-03)

Run against a throwaway server (`APPDATA=<temp> PORT=8199 node isoserver.js`, which calls the real
`server/index.js.startServer()` — `node server/index.js` alone initialises but never listens, Electron
normally calls it). Redirecting `APPDATA` moves the PouchDB dir AND the envConfig override, giving a
fully isolated install. **This is the safe way to test the write path — never against hospital data.**

**Verified safe on legacy data:**
- Legacy `"Service Card"` category folds into `Government Employee`, carrying `requiresCard` + card label.
- A bogus `"Free"` category is dropped (it is a billing mode, not a category).
- Catalogue items saved before stable ids get ids back-filled (`i-legacy-specialist`).
- **A fee Save preserves `hospitalType` / `consultationFee` / `registrationFee` / print / closingTime** —
  `updateFeeConfig` fetches the doc and mutates only fee fields. This matters because Hospital Setup no
  longer sends `updateNiche`; if it had replaced the doc, every private hospital would have lost its fees.
- Accountant created by the OLD build (no healthcard/patientflow) → boot migration granted both, and did
  NOT gain `staff.view`. MS keeps `staff.view` and still reaches patient-flow via the any-of route key.
- Billing on the upgraded install: General/Emergency/Specialist/Lab/Health Card all correct.
- Private mode: first visit Rs 600 (Rs 500 consultation + Rs 100 registration), returning visit Rs 500 —
  the registration fee is new-patient-only. A writeflow "failure" here was the TEST asserting the
  government `opdFee`; the app was right.

**Expected behaviour changes to warn users about (not faults):**
1. Accountants are signed out once — permissions live in the JWT and are compared per request.
2. `ensureAccountantPermissions` only ADDS. A deliberately revoked healthcard/patientflow on an
   accountant comes back on the next boot.
3. Hospital Setup now needs an explicit **Save** (was save-on-click). Unsaved chip + leave warning added.
4. Government/Private moved to **System Config → Hospital Type**.
5. "Done" no longer blocks on the handover stamp (warns if it fails).
6. `npm run dist` now runs preflight; a stale client mirror fails the build with the fix printed.
7. `+ Add category` names a new one `Category N` — an accidental click plus Save puts it on the desk.

**Mixed versions on a LAN are safe**: no API shape changed and no schema migration is required, so an
un-upgraded reception client keeps working against the new server — it just won't show the accountant's
new screens until it is upgraded too.

## Backward compatibility is now a TESTED guarantee, not a memory (2026-08-03)

`server/test/upgradeCompat.test.js` (18 tests, in preflight → gates every installer). It exists because
every failure it covers is SILENT — no error, the desk just starts charging the wrong amount:

- legacy `"Service Card"` folds into Government Employee **and inherits its billing** (losing that
  re-charges a category the hospital had made free);
- the retired `"Free"` pseudo-category is dropped, and a patient doc still naming it resolves to "";
- a patient doc naming `"Service Card"` still maps to Government Employee;
- a category with NO billing matrix (pre-matrix data) still prices;
- catalogue items get ids back-filled, existing ids are NEVER rewritten, and a special price stored
  under the item's NAME still applies after ids arrive;
- **a fee save preserves hospitalType / consultationFee / registrationFee / print / closingTime** —
  the one that would cost money, since Hospital Setup stopped writing the niche fields.

**Verified the tests can actually fail**: injecting `delete doc.hospitalType` into `updateFeeConfig`
turned two of them red ("hospital type was lost"); reverted and confirmed 0 injected lines remain.
A first mutation attempt patched the wrong function — always anchor a mutation test on a line unique
to the function under test, then confirm the failure message names the right thing.

**`ensureAccountantPermissions` now runs ONCE per account**, stamping
`permissionMigrations: ["accountant-healthcard-patientflow-v1"]`. Previously it re-granted on every
boot, so an admin who deliberately revoked Health Card from an accountant would find it back the next
morning, for ever. The decision is a pure exported function (`accountantPermissionUpgrade`) so the
"do not overturn a revocation" rule is unit-tested.

Preflight is now 155 server + 36 interface tests.

## Release build — 2026-08-03 (v1.0.0 Production)

Built with `npm run dist:prod --prefix hospital-reception-management-desktop` (server) and
`npm run dist:client` (client). Both are gated by preflight — 155 server + 36 interface tests + the
client-mirror check — so a failing test produces no artifact at all.

Release layout (existing convention, matched exactly):
```
Software Release Windows/
  HRMS-1.0.0-Windows-Production-2026-08-03.zip   190.6 MB, 5 entries
  Production/
    HRMS-Server-Setup-1.0.0.exe                  113.1 MB  (from dist/HRMS-Production-Setup-1.0.0.exe)
    HRMS-Client-setup 1.0.0.exe                   87.5 MB  (from "…Client Setup 1.0.0.exe")
    README - Install (PRODUCTION).pdf
```
The zip carries both installers + the PRODUCTION readme + `README - Install & LAN Setup.txt` +
`Patient Flow and Fees - Staff Guide.pdf`. **electron-builder's artifact names do NOT match the release
names** — the server is emitted as `HRMS-Production-Setup-1.0.0.exe` and the client as
`Hospital Reception Management System Client Setup 1.0.0.exe`; both are renamed on the way into
`Production/`. The previous zip (2026-08-02) is left in place.

Verified after building: zip CRC-checked (all 5 entries readable), both .exe start with `MZ`.
NOTE: neither installer is code-signed (`no signing info identified, signing is skipped`) — use
`npm run dist:signed` when a certificate is available.

**Watch out when building:** piping the build through `tail -N` discards the preflight output, which
makes it look like the gate never ran. It did — `build-installer.js` exits before packaging on failure.

## System Config — the selected section is now visible (2026-08-04)

`features/system/components/SystemAdmin.jsx`. Two real defects in the side nav, both invisible in code
review and obvious on screen:

- the selected row was tinted **`#eff6ff`** — a blue so faint that on a white card you could not tell
  which of seven sections you were on;
- **hover never worked**, because the inline `style={{ background: on ? … : "transparent" }}` beat any
  Tailwind `hover:` class. Unselected rows now carry NO inline background, so `hover:bg-slate-100`
  actually applies.

Selected state is now: `bg-blue-100` + a solid 3px left accent bar (`boxShadow: inset 3px 0 0 #2563eb`)
+ label at weight 800 in `#1e3a8a` + hint in `#1d4ed8` + a filled blue icon chip with a soft shadow.
Also `aria-current="page"` (which is what the UI test asserts against), `title` tooltips for the hints
that truncate at 15rem, a "SETTINGS" caption, and the content header now repeats the same blue icon
chip plus an "N of 7" chip so both ends of the screen agree on where you are.

**The 2026-08-03 release zip predates this change** — rebuild the installers if it should ship.

## Hospital Setup — tab order, selected-tab highlight, add-category dialog (2026-08-04)

- **Tab order is now: categories · "+" · Base Prices**, with Base Prices pushed to the far RIGHT via
  `TabPanel headerClassName="hms-tab-right"` + `.hms-setup-tabs .p-tabview-nav li.hms-tab-right
  { margin-left:auto }`. Do NOT use `li:last-child` for this — PrimeReact's **ink bar is the last li**,
  so it would target the wrong element. Index math changed with it: categories `0…N-1`, "+" at `N`
  (intercepted in `onTabChange`), Base Prices at `N+1`; the clamp effect uses `patientTypes.length + 1`.
- **Selected tab is filled**, not just underlined: `.hms-setup-tabs .p-tabview-nav li.p-highlight
  .p-tabview-nav-link { background:#dbeafe; color:#1e3a8a; font-weight:800;
  box-shadow: inset 0 -3px 0 #2563eb }`, plus a hover for unselected tabs. Verified by computed style
  (`rgb(219,234,254)`, weight `800`) and a 2× zoomed screenshot of the nav strip.
- **"+ Add category" now opens a dialog** (name + "Pays full price" / "Completely free"), the only
  dialog on this screen. `addCategory(name, mode)` returns `{error}` / `{ok}` and the dialog shows the
  reason inline — duplicate name, empty, or "Free". Verified: clicking "+" creates NOTHING (5 tabs
  before and after), and Cancel leaves nothing behind. This is the fix for the stray "Category 4" that
  a single stray click used to create.

**Testing gotcha:** setting `document.body.style.zoom` before a Playwright click shifts hit-testing, so
clicks land on a neighbouring tab. Zoom only for screenshots, never before interacting.

**The 2026-08-03 release zip predates this AND the System Config change** — rebuild before shipping.

## Per-row Save on Hospital Setup (2026-08-04)

Every price row now carries its own ✓ Save (`RowSave` in `setup/Box.jsx`) beside the global Save. It
occupies its slot whether dirty or not, so a row never changes width mid-edit.

`saveOne(key, label, mutate)` applies the row's change to a deep clone of **`savedState` (the last saved
state), never to the screen** — so committing one row can never push a half-typed edit from a different
row out to the reception desks. Helpers: `itemDirty` / `saveItemRow` (Base Prices catalogue rows) and
`categoryRuleDirty` / `saveCategoryRule` (a category's price for one service, matched by category NAME
not index).

**Data-loss bug found by testing, then fixed.** First attempt used a one-shot `skipResetRef` to stop the
settings effect rebuilding the screen after a partial save. It did not work: saving broadcasts a
`settings` event, `SettingsProvider` refetches, and that SECOND update wiped the other pending edit
(verified: row B reverted 77 → 100). The effect now **merges per field** — a field untouched since the
last save takes the incoming value; a field the admin has edited is left alone. This also stops another
desk's save, or a focus refetch, from swallowing work in progress. Verified: edit two rows, save one →
the other still reads 77 and the "Unsaved changes" chip stays.

**Also fixed a real trap:** `commitPrice` wrote a `fixed` override even when the typed number equalled
the standard price, so the row silently stopped following the hospital's price list — raise the standard
fee later and that one category keeps the old amount. It now compares against
`applyBilling(base, ruleFor(type, service))` and CLEARS the override when the number matches what the
row would inherit anyway. (Cleaning up after this left two `fixed 100` overrides on Civil in live data;
removed.)

**Testing notes:** UI drivers here must be idempotent — a failed run leaves the edit saved, so re-typing
the same value is a no-op and no Save button appears. Always restore in a `finally`. `win.reload()`
raises the beforeunload prompt when edits are pending; attach `win.on("dialog", d => d.accept())` first.

## Laboratory "Referred By" (2026-11-21)

Added a **Referred By** section to the Laboratory registration form (`ReceptionRegistration.jsx`, laboratory desk only), saved as `referredBy`
on the HMS transaction and copied to the LM order, and shown in the Admin Laboratory Reports, the patient record and the technician screens.

- **Shape:** `{ type: "internal"|"external"|"self", doctorId, doctorName, specialization, hospitalName }`. No field = "not recorded" (old orders / old clients), never defaulted to self.
- **Internal** = a doctor from this hospital's doctor list; the server re-reads the doctor record (tenant-scoped, `doctors/byUserIdAndId`) and snapshots name + specialty, refusing any other id.
  **External** = typed text, two optional toggles (Hospital, Doctor), at least one required; nothing is created for the other hospital. **Self** = walk-in. The form opens on Self.
- **Server:** `server/utils/referral.js` (`normalizeReferral`, `referralOf`); `createTransaction` validates it up front for `category.code === "laboratory"` only (before pricing/numbering, so a bad referral consumes nothing); `buildOrder` copies it; `reportService` adds it to the desk/admin rows and admin detail plus `referredBy` / `referralType` filters. The reception *published-report list* (`receptionRow`) keeps its pinned minimal keys and does NOT carry it.
- **Deliberately unchanged:** `fingerprintOf` (adding the field would re-flag every existing order), the printed report PDF, the thermal receipt, billing.
- **UI:** `interface/src/features/lm/utils/referredBy.js` (display + form helpers), `AdminLabReports`, `ReceptionReports`, `LabOrders`, `OrderDetailDialog`, `ReportsWorklist`, `PatientRecordPanel`, `TransactionsDataTable`, `PageSlip` (A4/A5 "Referred by" cell). Client mirrored with `npm run sync:client`; `hospital-laboratory-desktop/src` copies edited by hand.
- **Tests:** `server/test/referralController.test.js` (12), `server/test/lm/referral.test.js` (10), `interface/test/referredBy.test.js` (9). Live (isolated app on port 18100): API 37/37, Electron UI 36/36.

### Referral on the laboratory token (2026-11-21)

The lab token now prints the referring doctor's name and (outside referral) the hospital name, on screen (live preview + receipt dialog) and printed (thermal HTML/graphics, raw ESC/POS, A4/A5): `LabTicket.jsx`, `escposSlips.js labReceiptEscpos`, helper `tokenReferralLines` in `features/lm/utils/referredBy.js`. Verified: unit tests, the real components rendered in Node for every case, and live in the isolated app (12/12). Not yet built: the shared referral HISTORY database and smart hospital/doctor dropdowns.

### Shorter laboratory workflow (2026-11-21)

Kept the five lab pages and removed the hopping: register = received + processing (`startNow`, order dialog pre-ticks tests), Enter result inside the order dialog, Results page opens on a live Ready-for-result-entry list (`GET /lms/results/waiting`), Submit and release (one approval tick-box; approval only RECORDED), release banner after a plain submit, Reports = two tabs (Waiting approval / Approved via worklist stage `approved_all`), dashboard tiles are links. Chain lives in `interface/src/features/lm/utils/releaseReport.js` (approve -> generate -> publish, stops at first failure, "Finish release" for half-released rows). Both apps updated (standalone lab app by hand). Verified: server 697/697, interface 169/169, lab app 18/18, live 31/31 (7 clicks, no page change). Not committed.

### Laboratory role split and report access (2026-11-22)

Technician = lab work plus generate / print reports (new **Print** button on the Reports worklist rows, both apps). Receptionist = automatic view / download / print of their own patients' reports; root cause of "not automatic": receptionists had no `labreports.view`, so the Laboratory Reports page never appeared unless the Super Admin ticked it per account (now preset + seeded + one-time upgrade). Super Admin = no Lab Orders / Samples / Results / Reports worklist (menu, route guard and server 403 via `work: true` in `access.js`). Tests: server 705, interface 172, lab app 18; live isolated run API 69/69 and Electron UI 40/40 across the three roles. Not committed (as asked). Details: LM-Operations.md, section "Who does what in the laboratory".

### Technician UI consistency pass (2026-11-22)

Found by driving the technician screens in the isolated live harness; fixed in the desktop interface only (`hospital-laboratory-desktop` is an older diverged copy and was not touched). One shared frame: `features/lm/components/LabPage.jsx` (`LabPage`, `LabPageHeader` = icon + Title Case "Laboratory X" title + subtitle + actions, `RefreshButton`, `LabTabs`); the Printer page uses it too. Order status is now derived from the tests' sample progress (`orderStatusInfo` in `utils/templateHelpers.js`: Awaiting sample / Collected / Received / Processing / Completed / Partly sampled / Cancelled in HMS), so it uses the Samples page's words; the stored `received|in_progress` flag is only the list filter (labels "Awaiting sample" / "Sample registered"). One date format (`utils/labFormat.js` `fmtDateTime`, "22 Nov 2026, 05:13 am"; `fmtTime` and the dashboard `formatTime` delegate to it). Plain tables use `.lab-table` (index.css) to match the PrimeReact DataTable; Reports worklist is now a DataTable with icon-only secondary actions. `pi-flask` does not exist in PrimeIcons 7.0.0: index.css draws it as an SVG mask so every flask icon (Lab Orders nav, headers, reception) renders. Order popup: payment moved below the samples and collapsed to one summary line (`PaymentSummary` "Show details"). Test: `interface/test/labConsistency.test.js`. Known and deliberately left: the sample stays "Processing" after the report is published (no server change), so a published order shows Processing.

### Laboratory dashboard rebuilt; Results cards aligned (2026-11-22)

Why it showed zeros: it counted samples only in Collected / Received / Processing, but technicians mark samples Completed before entering results, so the main queue (tests ready for result entry) and orders still waiting for a sample were not counted anywhere. `server/lm/dashboard/dashboardService.js` now returns `queues.work` { awaitingSample, readyForResult (result not started; drafts and corrections are the next step, so no test is in two steps), readyOrders }, `trend` (last 7 days, every laboratory user) and `recent` (latest 8 orders, technician only: the Super Admin gets `[]` because patient names are technician work); `results` is passed in from `lm/index.js`. Interface: `pipelineStages` / `attentionTotal` / `trendDelta` / `weekdayLabel` in `utils/dashboardHelpers.js`; `LabDashboard.jsx` = attention banner, 7-step Work pipeline (each card is a deep link: `/lms/orders?status=received`, `/lms/samples?status=collected`, `/lms/results`, `/lms/reports[?tab=approved]`), today-vs-yesterday figures, 7-day chart, latest orders (click opens `/lms/orders?q=<no>`), activity. Orders and Samples read `?status=` / `?q=` on load. Results order cards use a fixed column layout (`.lab-fixed`) so Samples / Result / action columns line up between cards. Tests: `server/test/lm/phase6.test.js` (+1), `interface/test/dashboardPipeline.test.js`; verified live (23 checks) in the isolated harness: every number equals the data and every card opens the right filtered screen.

### Laboratory screens restyled to match the reception screens (2026-11-22)

User: the receptionist screens (Patients, Transactions) look good, the technician screens did not match, and the receptionist's new "Laboratory Reports" tab looked unrelated to its sibling tabs. The shared look is now in `features/lm/components/LabPage.jsx`: `TABLE_PROPS` (gridlines, paginator 10/25/50, `lab-dt` for horizontal scroll), `LabTableHeader` (title + subtitle + actions + filters + count inside the table header), `withSerial` (S. No), `IconAction` (round outlined icon buttons), `AttributeChips` (first 4 + "+N more"). Applied to Lab Orders, Samples, Results (now ONE table, one row per test), Reports worklist, the reception `ReceptionReports` and the administrator `AdminLabReports`; Dashboard cards use the `.card` class; `LabPage` no longer adds its own padding (the app layout already does). Search on Orders is the shared `DebouncedSearch`. PrimeReact Dropdown shows blank for value "": give such dropdowns a `placeholder` equal to the "All" label. Test ids kept (`reception-lab-reports`, `admin-lab-reports`, `admin-reports-table`, `admin-report-row`, `row-attributes`, `status-counts`, `tab-*`); removed: `waiting-heading`. Reception client: `npm run build:client` (sync + build); its folder had no node_modules, installed once with `npm ci`. Verified live in the isolated harness as technician, receptionist and Super Admin (no console errors; 19 dashboard link checks).

### Result entry form: no allowed-value limits, calm "required", more dropdowns (2026-11-22)

User: the Administrator's "Lowest / Highest allowed value" were blocking entry and the form flashed red "This field is required"; wanted an easier form, dropdowns wherever a field has a few values. Server: `results/validator.js` no longer enforces `validation.min/max`; a percentage outside 0-100 is only a warning (`unusual_percentage`); a missing required value is tagged `kind: "required"`. `config/tests.js` accepts and ignores a legacy `validation` (never stored) and accepts numeric `quickValues` (the few usual values, e.g. urine pH and specific gravity). `defaults/defaultPackage.json`: all 334 `validation` entries stripped (round-trip checked, nothing else changed). `config/resultPresets.js` PRESET_VERSION 2: also PBF, KOH, CSF/FLUID/STOOL/THROAT/SPUTUM/HVS culture count and organism, urine SG/PH quick values; it is applied from Laboratory Configuration > "Suggested result dropdowns" (Super Admin, dry run first, never overwrites Administrator edits). Interface: `groupMessages` keeps required-empty as `missing` (no red line); `FormRenderer` gets `highlightMissing` (amber "Please fill this in to submit." only after Review and submit), a quick-values editable dropdown for numeric fields, and fixes two real bugs in the earlier quick entry: (1) `focusField` focused the hidden read-only helper input of an editable dropdown, so typed "Other" values could not be entered after moving on; (2) every keystroke in an editable dropdown auto-advanced to the next field (now only a click / Enter on a list item does, `pickedFromList`). One Enter after typing moves on; the previous field's open list is closed. `ResultEntryDialog` counts only real problems; save toast says how many required values are left. Admin editor: boxes replaced by "Quick values". Tests: server 514, interface 186 (`resultEntryForm.test.js`, `phase6`, `validator`, `config`, `resultOptions`); live 23/23 in the isolated harness (script `_live-test/review_entry.js`). Critical-value flags and reference ranges are unchanged (clinical information, not limits).

### Laboratory configuration moved into Hospital Configuration (2026-11-23)

The Super Admin's "Laboratory > Configuration" menu entry is gone; the same screen is now the **Laboratory** section of the top-level Configuration page (`pages/configuration/index.jsx`, `superAdminOnly`, rendered as `<LabConfiguration embedded />`, wide layout, scrollable tab row). `/lms/config` redirects to `/configuration?section=laboratory`; the page picks its section on every render (the account is not loaded on the first one). Laboratory menu keeps Dashboard and Lab Backup. `pages/lm/config/index.jsx` removed. Verified live as Super Admin (menu, section, redirect, last tab reachable). The standalone lab build (`interface/src/lab`) keeps its own /lms/config route.

### Laboratory configuration section: shared look, working first view (2026-11-23)

The Laboratory section of Hospital Configuration opened blank until the Tests tab was clicked (PrimeReact `TabView scrollable` did not render the first panel). `LabConfiguration.jsx` now uses the same `LabTabs` pills as the other laboratory screens (they wrap onto a second row) and builds only the open section, so Tests shows at once. Tests, Categories, Templates, Sample types, Rejection reasons and Hospital Setup tests are paged tables in the shared style (`TABLE_PROPS`, S. No, gridlines, `IconAction` buttons, the old toolbar moved into the table header with a title). Price list is now ONE paged table grouped by department (group header = count and total) instead of nested mini-tables; its filters, "no price" alert and the "not configured yet" list are kept. Verified live as Super Admin: 33 checks (every tab, paging, S. No, gridlines, no page errors).

### Removed "Price all tests by field" and "Suggested result dropdowns" buttons (2026-11-23)

User asked for both buttons (and their confirm dialogs and handlers) to be removed from Laboratory Configuration > Tests (`TestsTab.jsx`). The server endpoints (`POST /lms/config/tests/price-all-by-field`, `/result-options`) and `resultPresets.js` are still in place but have no screen; existing hospitals therefore no longer get the suggested result dropdowns / quick values unless the presets are applied another way (new hospitals still start from `defaultPackage.json`, which does not contain them yet). Open question left to the user: bake the presets into the default package and/or apply them once automatically.

### Remove laboratory tests that are no longer in Hospital Setup (2026-11-23)

User's real Price list showed four active tests (Dengue NS1, Malaria ICT, Typhoid Widal, Thyroid Profile) flagged "Hospital Setup test missing": configured in the laboratory but their billing test was deleted in Hospital Setup, so they cannot be ordered. The laboratory never deletes tests (old orders and reports reference them), so "remove" = DEACTIVATE (`setActive false`), reversible. `config/useRemoveTests.js` (confirm dialog, then deactivate, then reload); a "Remove the N that are not in Hospital Setup" button on the Price list warning and in the Tests toolbar, plus a trash icon per such row. `priceListHelpers.js`: `notInHospitalSetup`, `removable`; an inactive test that is gone from Hospital Setup is hidden from the "All tests" view and still listed under "Draft / inactive" so it can be restored via Edit. Verified live in the isolated app by deleting the same four billing tests from its Hospital Setup (`_live-test/setup_orphans.js`, `review_remove.js`). Interface tests 189.

### Laboratory prices moved out of Hospital Setup into Configuration > Laboratory (2026-11-23)

User: everything laboratory (tests, prices, what each patient category pays) belongs in Configuration > Laboratory; nothing lab-related stays in Hospital Setup; the lab screens must edit, delete and update test prices. Decided with the user: per-category lab prices MOVE to Laboratory Configuration (not dropped).
- **Storage unchanged**: `settings.labTests` (price list) and `patientTypes[].billing.laboratory` (+ per-test `items`) stay where the fee engine reads them, so reception, receipts and reports bill exactly as before; only the editing screens moved.
- **Hospital Setup** (`HospitalSetup.jsx`, `setup/CategoryPricing.jsx`): Laboratory Prices box, the per-category laboratory box and the "Lab catalogue" tab are gone; it no longer sends `labTests` (so it can never overwrite the price list). Its category "Full price / All free" still sets every service incl. laboratory.
- **Price list** (`config/PriceListTab.jsx`): a "Prices for" selector: Standard price (everyone) or one patient category; per category: price box per test (own prices tinted; typing the standard price follows the standard; 0 = free), reset arrow, Full price / All free for the whole laboratory. Pure logic + tests: `utils/categoryLabPrices.js`, `test/categoryLabPrices.test.js`. Saves through `settingsApi.updateFeeConfig({ patientTypes })`.
- **Delete a test**: `DELETE /lms/config/catalogue/:id` -> `catalogue.removeTest` -> `removeCatalogueItem` in `lm/index.js` (removes it from `labTests` and every category's own price for it in ONE save; the laboratory setup is DEACTIVATED, not erased; orders and reports keep their own snapshot). Trash buttons on Tests, Price list and Billable tests; `config/useRemoveTests.js`. Guard `lmGuards.test.js` now expects 4 saveCatalogue callers. Server `catalogueRemove.test.js`.
- The read-only catalogue tree is the "Catalogue" tab of Laboratory Configuration; the old "Hospital Setup tests" tab is "Billable tests"; user-facing wording no longer sends people to Hospital Setup for lab things.
- Fixed on the way: pressing Enter in a price box (`PriceField`) did not save (the box takes its typed value after the key handler): blur is now one tick later; affects Hospital Setup too.
- Verified live in the isolated app (18 checks): Civil price 600 -> reception bills a Civil patient 600, other categories unchanged, All free -> 0, Full price -> standard, delete removes it from reception. Server 712, interface 196.

### Permanent delete of an unused laboratory test (2026-11-23)

User: the four old tests (Dengue NS1, Malaria ICT, Widal, Thyroid Profile) were already deactivated and off the price list, so the previous trash button (only for active / on-the-list tests) did not show on them. Now every test row has a trash button, and "Delete" does, in order: take it off the price list (if on it), switch its setup off, then delete its setup FOR GOOD if the test was never used on any order; if it was used, it is KEPT hidden and the server says how many orders used it (`LMS_TEST_IN_USE`). Why not always: a started result is pinned to its test VERSION (`resultService.pinned`), so a used test's versions must stay for old results and reports.
- Server: `config/tests.js` `purge()` (needs inactive + off the price list + `ordersUsing` proof), `config/testUsage.js` (scans orders by `hmsTestId`, or name for old lines), `database/lmStore.js` `removeTestDefinition` (the ONLY store removal besides the recovery journal; refuses anything but `lms_test` / `lms_test_version`), `DELETE /lms/config/tests/:code`. Tests `testPurge.test.js` (5). Audit `tests.purge`.
- Interface: `lmApi.config.deleteTest`, `config/useRemoveTests.js` (confirmation says it is deleted for good if never used and that a not-yet-started result for an old order can no longer be started once the test is switched off).
- Also fixed: `phase6.test.js` "no result values" assertion was flaky (a timestamp like ":29.005Z" contains "9.00"); timestamps are stripped first.
- Lesson: through the Bash tool a backslash in a regex inside `node -` script text can be lost (`\d` became `d`): use the Edit tool for regexes.
- Verified live (11 checks) reproducing the user's state: two already-deactivated + two active orphans all deleted for good; a used test (CBC) deleted from the price list and kept hidden. Server 717, interface 196.

## 2026-11-23 - Report header / status / signature / design default
- Hospital name printed on every lab report (big letterhead line + footer) now comes from the system configuration (`settings.clinicName`) via `hospitalNameOf` in `createReportConfigService`; removed from Report header tab and no longer stored (old clients sending it are ignored). Long names shrink to fit between the emblems.
- Status label is just "Approved" (no "manual approval recorded"); every design ends with a blank "Doctor's signature" line (`signature()` in reportDesigns.js).
- Report design: with no explicit design the Administrator's current default is ALWAYS used (a design saved earlier for an order is ignored; `orderDesign.needsChoice` is always false). Already published reports keep the design they were made with.
- Tests updated (reportDesigns, reports, flagsAndText, routesPhase5, sharedConfig, deskSearch); server 718 pass, interface 196 pass. Desktop app rebuilt and restarted. Nothing committed.

## 2026-11-26 - QR report download on laboratory receipts + laboratory balances
- Every lab receipt (thermal, raw ESC/POS, A5/A4, View receipt) has a second QR to `GET /r/:txId/:token`; the patient ID QR stays. Payment checked, then every report released, then the stored PDF (combined for several tests). Public listener `127.0.0.1:8180` serves only that route. Address: Configuration > Receipt Text (empty = server LAN address). Operations: LM-Operations.md sections 7 and 8.
- Decided with the user: scan from anywhere (needs their domain / tunnel to 8180); ADD balance billing for lab fees; one combined PDF when all tests are ready.
- Money: `paidAmount` / `fee.collected` = at billing only; later payments in `collections[]`; `balance` marker; reports add them by receipt date and receiver (`collections/byDate`).
- Verified: server 753, interface 200, lint 0 errors on changed files, all three interfaces build, desks synced; isolated live runs 42 + 17 checks (QR decoded from the screen, scanned after each step, combined PDF opened with pdf.js). NOT done: a real phone scan of a printed slip, a public tunnel, a real thermal printer. Nothing committed.
- Known, not changed: `getTransactionsReport` formats `refunds[].createdAt`, but the refund stamp stores `at` (a window containing a refunded visit would throw). Predates this work.
- Test trap: never junction a test copy's node_modules to the repository (an npm command run in the copy writes through it). `_live-test/start-qr.ps1` copies them.

## 2026-11-27 - ONE QR on the laboratory receipt, chosen by the Super Admin
- User: the lab receipt had two codes; wanted one, in the old place. Super Admin toggle (Configuration > Receipt Text): "Report QR" (default) or "Patient ID QR" (`settings.labReceiptQr`). Supersedes the "second QR" note of 2026-11-26.
- Report link made compact (`/R/<52 base32>`; long form still accepted) so it fits the old space. Extra QR blocks removed. Other desks unchanged.
- Verified: patient choice byte-identical to the original receipts (thermal, ESC/POS 42/32 cols, A5, A4, View; 152 comparison checks incl. report choice); live isolated run 37 pass + 2 expected diffs (the A5/A4 line under the code: REPORT vs patient ID). NOT done: real phone scan, real printer.
- A second Claude session edited the repo at the same time (external referral "Referral ID"): at 00:12 on 2026-11-27 its unfinished change left 3 interface and 7 server referral tests failing (they pass with its files reverted). Also `lm/phase6.test.js` "today is the last bar" fails when run just after local midnight.

## 2026-11-27 - External referral: Referral ID, hospital and doctor, all optional
- Supersedes the Hospital / Doctor toggles of 2026-11-21: External Hospital now shows three optional boxes at once; all blank is accepted. New `referredBy.referralId` (max 60, external records only). Internal and Walk-in / Self unchanged.
- User chose: the ID shows wherever the referral shows (screens, text filter, A4/A5, token, raw receipt text).
- The test failures noted above were this change half done. Finished: server 755/756 (only the phase6 midnight test; 8/8 with TZ=UTC), interface 204/204, check:sync clean, live isolated run 31/31 (`_live-test/t_ref3_ui.js`). The server app must be restarted to load it (an old server drops the ID and refuses an all-blank external referral). Nothing committed.

## 2026-11-27 - QR code on every laboratory report PDF
- Request: offline QR on the report holding hospital, report ID, patient ID, patient name, test, report date, approval status. No website. `server/lm/reports/reportQr.js`, first drawn beside the signature line, then moved the same day (user screenshot) to the top right of page 1 beside the title; `qrcode@1.5.4` added to `server/package.json`.
- Report date = approval date (submission date before approval), so every copy matches. Already released PDFs are immutable and have no code.
- Verified after the move: server 760/760; 1800 reports compared with the original code (same words; ordinary Classic/Premium identical apart from the code; Corporate 2 and Clinical 8 of 360 gain a page); 96/96 rendered-page decodes at 150/200/300 dpi plus 5 watermarked samples; Electron's Node loads the library. NOT done: real printout, real Android / iPhone scan (iPhone plain-text display unconfirmed).

## 2026-11-27 - Security fixes and auto-update (Windows and Linux)
- Fixed: the template `JWT_SECRET` in `.env.example` was accepted as a real secret (Linux builds 1.0.0/1.0.1 shipped it); `POST /admin/register` let any LAN device make itself administrator (now: first administrator only, from the server PC). Builds 1.0.2 carry both fixes.
- Auto-update built (version 1.1.0): website -> server PC -> desks, signed `release.json`, Super Admin screen System > Updates. Guide: `Auto-Update.md`. Updater source `shared/updater/` (mirrored by `sync-client.js`).
- Changed behaviour: `.env` / `system-config.json` now in the data folder; settings never packaged; `build-installer.js` / `dist:prod` removed; server appId is `com.doonkhav.hrms.production`; Windows zip targets removed.
- Verified: server 824, interface 211; real electron-updater check+download in Electron; trial release (throwaway keys) built 9 files; packaged server run headless on Windows and WSL (version, data copy, shutdown, settings carry-over script).
- NOT done: installing any build or update, installer.nsh on real Windows, Linux pkexec/AppImage replace on a desktop, new screens clicked through. Needs signing keys + website address. Nothing committed.
- Note: `lm/results.test.js` AUDIT test is flaky (looks for "3.6", which a timestamp can contain).

## 2026-11-30 - Patient ID THQ-KH-AAA-0001
- New patients: `THQ-KH-AAA-0001` to `AAA-9999`, then `AAB-0001`. `THQ-KH` is fixed (user's choice). Earlier patients keep `P-######`; nothing is migrated. Receipt, sample, claim and refund numbers unchanged.
- Rules in `server/utils/patientId.js` (screen mirror `interface/src/utils/patientId.js`, parity test). Counter `patients_id` / `series_counter:THQ-KH` (old `id_counter` untouched); an ID already on a patient is never reissued.
- Search: full ID, no hyphens, `AAA1`; `P5` in reception/patient/ledger boxes (lab screens: full old ID only). A bare number that fits several patients is never auto-loaded: the scan box shows a pick list. The fixed prefix is never search text. New view `patients/byIdNumber`; `patients/search` rebuilds once at first start.
- Also fixed: a health-card claim is released when the registration fails to save.
- All three apps must be updated together. Two server PCs that cannot sync could issue the same ID (as before).

## 2026-11-30 - CNIC check after the laboratory token's QR scan
- Request: scanning the token's QR code asks for the CNIC; after a correct one a Download report button (or the payment / not ready message). Before this the PDF opened directly.
- User's choices: CNIC compulsory at laboratory registration (child: parent's); only a Download button; the token keeps printing the CNIC (so a token holder can pass the check).
- `publicReport.controller.js`: GET form, POST compare (5 wrong tries lock that order 15 minutes, in memory), 303 to a 15-minute signed pass, `&download=1` sends an attachment. Compared with the patient's record, else the visit's copy; none saved = visit reception.
- `createTransaction` refuses a laboratory visit without 13 digits (`LAB_CNIC_REQUIRED`), walk-in included. Screens: registration requires it, same-phone pick saves it, Patients create/edit has a CNIC box. `server/utils/cnic.js` mirrored in `interface/src/utils/cnic.js`.
- The server app must be restarted and all desks updated together. Details: LM-Operations.md section 7. Nothing committed.

## 2026-11-30 - CNIC compulsory for every patient registration
- Extends the laboratory rule of the same day to all desks. User's choices: Emergency too, even Unknown / Unidentified; no exception (child: parent's CNIC).
- Server: `createPatient` (before card claim and patient ID), `createTransaction` (every category, so no walk-in), `updatePatient` (a changed CNIC must be whole). Code `CNIC_REQUIRED` replaces `LAB_CNIC_REQUIRED`.
- Screens: registration CNIC required on all desks, Patients create/edit required, the unlinked `/feecollection` page lost its Walk-in choice.
- The server app must be restarted and all desks updated together. Nothing committed.
