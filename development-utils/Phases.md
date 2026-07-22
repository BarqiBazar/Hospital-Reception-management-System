# Phases — HRMS build plan

> ⚠️ **Superseded in part (2026-07-21).** The client requested a major simplification toward the
> paper-slip workflow. The **active plan is now [`Simplification-Roadmap.md`](Simplification-Roadmap.md)**
> (Phases 1–6 there). Phases 0–2 below still hold; the government-hospital build in Phases 3–12 is being
> simplified — treat the roadmap as the source of truth where they conflict. This file is kept as the
> historical build log.

> The project is built in small, verifiable steps. Each phase should leave the app running.
> Status: ✅ done · 🔄 in progress · ⬜ not started.
>
> **Scope note:** this is a *government district hospital* OPD & revenue system (DHQ Bagh AJK), not a
> private clinic. Four roles (Super Admin, Admin/MS, Accountant, Receptionist), categorized OPD billing
> (General / Emergency / Laboratory / Health Card), and a District→Tehsil→UC→Village location hierarchy.
> See `PRD.md`. Phases 3+ were re-planned to cover these; open business rules live in `PRD.md §9`.

## Phase 0 — Fork & rebrand ✅
- Fork the full clinic app into `hospital-reception-management-desktop`.
- Rebrand identity (package.json name/appId/productName, README).
- **Done.**

## Phase 1 — Strip pharmacy / inventory ✅
Remove the entire POS/inventory subsystem so only reception modules remain.
- ✅ Deleted routes/controllers/designDocs (where nothing kept depends): `category`, `product`, `distributor`, `stock`, `procedure`, `disease` controllers+routes, `stockHistory` route, and `category`/`distributor`/`procedure`/`disease` design docs.
- ✅ Dropped those DBs from `server/couch.js` + `config.js` (`categories`, `distributors`, `procedures`, `disease`).
- ✅ Deleted frontend features + pages: categories, products, distributor, stock, procedures, diseases, pos, refunds (+ appointments TreatmentDialog subtree, inventory ledger report).
- ✅ Removed "Inventory" + "POS" from the Navbar and unused routes in `main.jsx`; trimmed `routePermissions` + `StaffForm`.
- ✅ **Acceptance met:** interface build passes (293 modules) and all 10 backend routes load with only reception modules.
- **Note (surgical):** `transaction`/`refund`/`stockHistory` controllers + `products`/`stock`/`stockHistory`/`refund`/`refundRef` DBs are kept as dead-code plumbing — the not-yet-rewritten `transaction`/`appointment`/`reports` controllers still query them. Removed in Phase 5. See `Memory.md`.

## Phase 2 — Environment isolation ✅
- ✅ New `PORT=8100` in `server/.env`/`.env.example` **and** `main.js` `SERVER_PORT` default (main.js presets PORT before the backend loads, so both must match).
- ✅ Distinct CouchDB database set via `DB_PREFIX = "hrms_"` applied centrally in `db/config.js` + `couch.js`.
- ✅ Local PouchDB + logs + Electron store paths moved off `clinic-management-system` → `hospital-reception-management-system`.
- ✅ **Acceptance met:** HRMS boots standalone and under Electron on `http://localhost:8100`, port 8000 stays free, no collision with the clinic's data.

---
> **Phases 3–12 below are the re-planned government-hospital build.** Order favors: get *configuration*
> in first (OPDs, categories, fees, tests), then registration, then each billing flow, then roles,
> then reporting/reconciliation, then system admin and packaging.

## Phase 3 — OPDs, Categories & Fee configuration (Admin/MS) ✅
The MS configures the hospital structure and prices; reception later only *selects* these.
- ✅ Model **OPD/department** (`name`, `kind: general | emergency | laboratory | other`, `status`).
- ✅ Model **visit category** (`name`, `code`, `billingType`, `fee`, `status`) with a **flat configurable
  fee** for General/Emergency; lab = sum of tests, health_card = program-paid (fee not stored).
- ✅ Model **laboratory test catalog** (`name`, `price`, `status`) — e.g. CBC 400, LFT 800, Sugar 200.
- ✅ Extend the `doctor` model with an **`opd` assignment** (`{ id, name }`); `specialty`/`schedule`/
  `status`/`doctorFee` already existed. Doctor is assignment data, not a price driver.
- ✅ Admin UI (new "Hospital Configuration" navbar group) to manage OPDs, categories + fees, the test
  catalog; doctor form gains an OPD dropdown. New permission modules `opds`/`visitcategories`/`labtests`.
- **Acceptance:** admin can create OPDs, set a flat OPD/category fee, add lab tests with prices, and add
  a doctor to an OPD — all without touching code. Reception-side values are read-only.
- **Status:** ✅ implemented + build/assembly-verified. Interface build 318 modules; all server modules
  load; **full app assembly runs the route-mounting loop without error → routes registered.** (Note: a
  token-less 401 only proves the global auth middleware is live, not that a route exists — see `Memory.md`.)
  Remaining for the operator: an authenticated create-in-UI round trip (log in as admin, add an
  OPD/category/test) — the code mirrors the working `doctor` feature exactly.

## Phase 4 — Location hierarchy & patient registration ✅
- ✅ Model the **District → Tehsil → Union Council → Village** hierarchy as a single `locations`
  collection (`{ name, type, parentId, status }`, tree by `parentId`); editable admin CRUD +
  idempotent **seed** endpoint/button for the Bagh starter (District Bagh → Tehsil Bagh).
- ✅ Cascading dropdown selectors (`LocationCascade`) — pick District → filters Tehsil → UC → Village;
  backed by a compound `byAdminTypeParent` view + a level-lookup endpoint (`?type=&parentId=`).
- ✅ Patient fields extended: name, **father/husband name**, phone, **gender**, **age**, and the location
  cascade (stored as a denormalized `{ district, tehsil, unionCouncil, village }` snapshot + ids).
- ✅ Duplicate detection on phone already enforced server-side (create/update reject a phone already
  assigned) — surfaced via the form toast.
- **Acceptance:** a receptionist can register a patient with cascading location in a few clicks, and an
  existing patient is blocked from creating a duplicate phone.
- **Status:** ✅ implemented + build/assembly-verified (interface build 327 modules; location modules load;
  full app assembles; wiring audit consistent). Operator sign-off = live authenticated register-in-UI.
  See `Memory.md`.

## Phase 5 — OPD visit rewire & receipt/token numbering ✅
Repurpose the inherited `appointment` record into an **OPD visit**.
- ✅ Visit fields added to `createAppointment`: `category`, `opd`, `doctor` (snapshot, falls back to
  `referedDoctor`), `fee { base, tests[], discount, total }`, `paymentMethod`, `paymentStatus`,
  `collectedBy`, `receiptNumber`, `tokenNumber` — all additive/optional so existing booking still works.
- ✅ **Server-side numbering:** `receiptNumber` reuses `generateTransactionRef` (`T-<n>-<year>`, monotonic,
  409-retry); new `generateTokenNumber(key, opdId, date)` restarts daily per OPD (counter doc in
  `dbTransactionsRef`, 409-retry) — collision-safe across desks.
- ✅ Stripped the medicines/stock coupling from the **live** `appointment.controller` path (import +
  `getAppointments` enrich block + `updateAppointment` medicines block + the `medicines` field).
- **Re-scoped (learned during build):** the `transaction.controller` **fee-only rewrite moved to Phase 6**
  (built together with the fee-collection UI so the fee-transaction shape is defined once and testable),
  and **dropping the `products/stock/stockHistory/refund/refundRef` DBs + design docs + deleting the
  refund/stockHistory controllers moved to Phase 10** (still referenced by the not-yet-rewritten
  `reports.controller` dead ledger endpoints; dropping them now would leave dangling refs). `createTransaction`
  is currently dead code (no UI caller), so "no pharmacy sale is generated" already holds.
- **Acceptance:** ✅ registering a visit captures a fee snapshot + a collision-free receipt/token number;
  no pharmacy sale is generated. Build/assembly-verified; live authenticated register = operator sign-off.

## Phase 6 — Fee collection: General & Emergency OPD ✅
- ✅ **Dedicated Fee Collection screen** (`features/feecollection`, route `/feecollection`) — not the
  doctor `AppointmentForm`. Flow: search/select patient (or **Walk-in**, or **register new** inline) →
  pick category (flat General/Emergency) → **fee auto-fills** → optional OPD/doctor → discount → payment
  method → **Collect & Print**. Matches the government OPD desk flow better than overloading booking.
- ✅ **Rewrote `transaction.controller.createTransaction` fee-only** (moved from Phase 5): dropped all
  inventory side-effects; writes a fee-only transaction (patient snapshot, category/opd/doctor, fee
  snapshot, paymentMethod/status, `receiptNumber` via `generateTransactionRef`, `tokenNumber` via
  `generateTokenNumber`). Verified: zero stock/product refs inside the function.
- ✅ **Receipt printing + reprint:** `FeeReceipt` component rendered into `#recipt-content`; printed via
  the existing `utils/printReceipt.js` (**`window.print()`** — the fork does *not* use `electron-pos-printer`
  despite Design.md's old wording). Reprint works from the Transactions list — `ViewTransactionDialog`
  now branches to `FeeReceipt` for fee transactions.
- **Deferred (unchanged):** trimming the dead pharmacy fns (`createPendingTransaction`/`getPendingOrders`/
  `removePendingTransaction`, stock-revert in `deleteTransaction`) → Phase 10 cleanup with the DB-drop.
- **Acceptance:** ✅ a General/Emergency OPD fee is collected with a method + printed; reprint works.
  Build (332 modules) + full app-assembly verified; app relaunched live on :8100. Operator sign-off =
  authenticated collect-a-fee in the UI.

## Phase 7 — Laboratory flow ✅
- ✅ **Dedicated Lab Collection screen** (`features/labcollection`, route `/labcollection`): search/select
  patient (or Walk-in / register inline) → **MultiSelect one or more tests** from the catalog → **total
  auto-computes** (sum of prices − discount) → optional OPD → payment method → Collect & Print.
- ✅ Uses the configured **Laboratory** visit category if present, else a synthetic
  `{ name:"Laboratory", code:"laboratory", billingType:"lab" }`. Reuses the Phase 6 fee-only
  `createTransaction` (already accepts `fee.tests[]`) + `FeeReceipt` (already renders per-test lines).
- ✅ **One receipt per visit** listing each test + price and the total (assumption per `PRD.md §9.3` —
  still to confirm with staff whether they want one-receipt-per-test instead).
- **No backend change needed** — the Phase 5/6 numbering + fee-only transaction already cover lab.
- **Acceptance:** ✅ a lab visit with multiple tests bills the correct sum on one receipt; build (335
  modules) + assembly verified; app relaunched live on :8100. Operator sign-off = authenticated lab collect.

## Phase 8 — Health Card flow ✅
- ✅ **Dedicated Health Card screen** (`features/healthcard`, route `/healthcard`): patient select
  (or Walk-in / register inline) → **health card number** (required) + beneficiary → optional OPD →
  optional "amount covered" → **Record & Print**. A non-cash info banner is shown.
- ✅ Records a transaction with `category = Health Card` (configured `health_card` category or synthetic),
  `paymentMethod = paymentStatus = "health_card"`, and a new **`healthCard { number, beneficiary }`**
  snapshot added to `createTransaction`. `FeeReceipt` shows the card/beneficiary + non-cash status.
- ✅ Separable in reporting via `paymentMethod = "health_card"` (Phase 10 splits it from cash).
- **Acceptance:** ✅ a health-card visit is recorded and printed without cash; distinguishable by
  `paymentMethod`. Build (338 modules) + assembly verified; app relaunched live on :8100.
- **Still to confirm (`PRD.md §9.4`):** full exemption vs a registration fee, and whether the hospital
  later claims reimbursement — the optional "amount covered" field supports either interpretation for now.

## Phase 9 — Roles & permissions (4 roles) ✅ (finalized in Phase 14)
- ✅ **Staff role types**: `staffRole = admin (Medical Superintendent) | accountant | receptionist` on the
  staff doc. **Super Admin** = the top **admin account** (`isSuperAdmin` flag) — see Phase 14 for the
  finalized 4-role auth mapping and why this keeps the single-scope model intact.
- ✅ **Department (OPD) assignment** for receptionists (`department {id,name}` on staff) — threaded through
  staff login → `useAuth().department` → the Fee/Lab/Health collection screens **default the OPD to the
  receptionist's department**.
- ✅ **Role presets** in `StaffForm` (one-click sensible permission map per role) + a Role & Department
  fieldset; new **accountant permission modules** `reconciliation` + `financialreports` (screens = Phase 10).
- ✅ Backend `staff.controller` (create/edit/login) + `staffApi` carry `staffRole` + `department`.
- **Acceptance:** ✅ each role sees/uses only its permitted modules (permission-driven nav/routes + presets),
  and a receptionist is assigned + defaulted to their OPD.
- **Honest scope note:** "confined to OPD" here = reception-only modules + department default/labeling. **Hard
  data-read isolation** (a receptionist seeing *only* their OPD's transactions) is a larger change — the app
  currently scopes by `adminId` hospital-wide — deferred as a follow-up. Super Admin login/screens = Phase 11.
- **Verified:** build (338 modules) + assembly; app relaunched live on :8100.

## Phase 10 — Reporting & Accountant reconciliation ✅ (reporting; cleanup carved out → Phase 10b)
- ✅ **Backend fee-report endpoint** `GET /reports/fees?startDate=&endDate=` (`feereport.controller`) —
  aggregates fee transactions by **category / OPD / receptionist / payment method** over a date window;
  splits cash vs digital vs health-card (program). Clean new controller (does NOT touch pharmacy code).
- ✅ **Revenue Dashboard** (`/dashboard`, `financialreports.view`): date-range picker, stat cards
  (Revenue/Cash/Digital/Health-Card/Visits), and breakdown tables by category, OPD, and receptionist.
- ✅ **Accountant Cash Reconciliation** (`/reconciliation`, `reconciliation.create`): per-day, per-receptionist
  **system cash vs counted cash → variance**, digital/health-card shown separately, **CSV export**.
- ✅ Nav items in Reports; admin sees both, accountant sees them via preset permissions.
- **Acceptance (reporting):** ✅ admin sees daily revenue split by OPD/receptionist/category; accountant
  reconciles a day and exports a cash CSV. Build (344 modules) + assembly verified; app live on :8100.
- *(Accountant powers still per `PRD.md §9.5` — current build = view reports + reconcile + export.)*

## Phase 10b — Pharmacy plumbing cleanup ⬜ (carved out of Phase 10)
Non-user-facing hygiene, deferred so it gets a careful, verified pass (not rushed at a phase tail):
- Rewrite `reports.controller` off pharmacy (drop the dead Daily Inventory Ledger + `dbStock/dbProducts/dbRefund`).
- Delete dead pharmacy fns in `transaction.controller` (`createPendingTransaction`/`getPendingOrders`/
  `removePendingTransaction` + stock-revert in `deleteTransaction`) and their routes.
- Delete `refund.controller`, `stockHistory.controller`, refund routes.
- Drop `products`, `stock`, `stockHistory`, `refund`, `refundRef` DBs + design docs (`couch.js`,
  `db/config.js`, `setupDesignDocs.js`) and the dead `helpers` (`getProductById`, `combineProductsAndStock`).
- **Acceptance:** no pharmacy DBs/controllers remain; app still builds, assembles, and runs.

## Phase 11 — System administration (Super Admin) ✅
- ✅ **System Administration page** (`/system`, `system.view`; admin/super_admin only, enforced in the
  controller) with:
  - **System info** — app version, DB prefix, CouchDB configured flag, and live per-DB document counts.
  - **Backup & Restore** — `GET /system/backup` dumps all HRMS core DBs (design docs excluded) as a JSON
    file the browser downloads; **Restore** uploads that JSON and upserts it back (`POST /system/restore`,
    per-doc `_rev`-preserving upsert, skips bad docs). New `system.controller` + `system.routes`.
  - **Server / Sync configuration** — view + edit the server URL via the existing Electron IPC
    (`getServerUrl`/`saveServerUrl`).
  - **Users & Roles / Printer** — points to Staff Management (Phase 9 role/department/permission UI); printing
    uses the OS print dialog (the fork's `window.print` mechanism, Phase 6).
- **Acceptance:** ✅ create a user + assign role/department (Staff Management, Phase 9); run a **backup** and
  **restore**; configure the server. Printer = OS dialog. Build (348 modules) + assembly verified; live on :8100.
- **Note:** a *distinct* super-admin login account isn't added — the `admin` (MS) account carries these
  privileges (`isPrivileged` also accepts `super_admin` if such an account is introduced later).

## Phase 13 — Hospital documents: A4 OPD prescription slip ✅
- ✅ **A4 OPD slip** (`OpdSlip` + `utils/printA4.js`, `@page size:A4`): a full-page sheet whose **header**
  carries the hospital identity + patient/visit details (name, father/husband, age, gender, patient ID,
  phone, address, category, doctor, token, receipt no, date, fee) and whose **body is intentionally blank**
  for the doctor — printed sections Complaints/History, Examination/Diagnosis, **Rx (Prescription)**,
  Investigations/Tests, Advice/Follow-up, + a signature line.
- ✅ Wired into Fee Collection success as **"Print OPD Slip (A4)"** (the small thermal fee receipt stays as
  the payment receipt). Reuses the configured hospital branding.
- **Next (backlog):** offer the A4 slip from the Lab & Health-Card flows too; a separate lab-report form.
- **Acceptance:** ✅ booking a General/Emergency OPD visit prints an A4 slip with patient header + empty
  doctor body. Build-verified; live on :8100.

## Phase 14 — 4-role finalization, hospital identity from config, Docker CouchDB + AJK data ✅
- ✅ **Four roles finalized** (see `PRD.md §3`): **Super Admin** = admin account (`isSuperAdmin`, email login,
  owns scope + manages users/permissions/system/identity); **MS / Accountant / Receptionist** = staff
  (username login, `staffRole` + presets). Login screen shows **4 role buttons** (2×2). `useAuth` exposes
  `isSuperAdmin`. StaffForm gained the **Medical Superintendent** role + preset.
- ✅ **Hospital identity from config, not hardcoded:** public no-auth `GET /public/hospital` (name/location/
  logo from Settings) → the **login header shows the real hospital name** ("District Headquarter Hospital,
  Bagh"). In-app receipts/nav already read Settings.
- ✅ **Local Docker CouchDB** (`hrms-couchdb`, port 5985) replaces the shared VPS; `server/.env` repointed.
- ✅ **Demo seed** (`server/scripts/seed-demo.js`): super admin + 3 staff, OPDs/categories/tests/doctors,
  **all AJK districts with Bagh fully expanded** (tehsils→UCs→villages, 33 location nodes), patients,
  settings (branding), and sample fee transactions. See `Memory.md` for credentials.
- **Acceptance:** ✅ 4 roles log in; login shows the configured hospital name; Bagh-area locations seeded;
  runs on a local dockerized CouchDB.

## Backlog (post-12) — enhancement plan
- **Role gating hardening:** enforce Super-Admin-only routes on the backend too (not just UI); consider a
  real `super_admin` role value if a distinct system account (separate from the hospital scope) is ever needed.
- **Hard OPD data isolation** (receptionist sees only their OPD's records) — deferred from Phase 9.
- **A4 documents everywhere:** lab report sheet, health-card slip, daily-closing printout.
- **Phase 10b cleanup** (drop pharmacy DBs) and **installer build** (needs the hospital's logo → .ico).
- **Location UX:** bulk import for UCs/villages; richer cascade seeded per tehsil.

## Phase 12 — Branding & packaging 🔄 (hospital branding ✅; installer build pending an icon asset)
- ✅ **Hospital identity is a single source of truth (Settings):** relabeled Clinic→Hospital (Name,
  Location, Contact ×2), added a configurable **Receipt Footer Line**, kept the **logo upload** (base64).
  `settings.controller` + `settingApi` persist `receiptFooter`.
- ✅ **Flows everywhere efficiently:** `ReportHeader` (centered logo + hospital name/location/contacts,
  no more broken `<img>` when logo unset) and `ReportFooter` (renders the configurable footer line) are
  used by **every receipt** — General/Emergency (`FeeReceipt`), Lab, and Health Card all inherit them.
  Navbar brand fallback "Clinic" → `settings.clinicName || "Hospital"`.
- ✅ **Installer already branded** (Phase 0): `productName` "Hospital Reception Management System",
  `appId com.logicexer.…`, NSIS shortcut name set.
- **Pending (needs the hospital's actual logo/icon file):** a real Windows app **.ico** for the installer +
  running `npm run dist` (electron-builder) to produce the NSIS installer, and an optional splash image.
- **Acceptance:** ✅ hospital name/location/contacts/footer + logo appear on all receipts and the UI from
  one Settings screen. ⬜ installable build = run once an icon asset is provided.
