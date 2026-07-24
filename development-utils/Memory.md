# Memory — HRMS progress log

> Running record of what was done, decided, and deferred, so context survives across sessions.
> Newest entries at the top. See `Phases.md` for the plan and `Project-Status.md` for the status table.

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
