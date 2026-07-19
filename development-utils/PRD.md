# PRD — Hospital Reception Management System (HRMS)

> Project Requirements Document. What we're building, for whom, and the feature set.
> Forked from Clinic Management System v2.4.2. Pharmacy / inventory / POS removed.

## 1. Purpose
A Windows desktop application that digitizes the **reception & fee desk of a government district
hospital** — reference deployment: **District Headquarter (DHQ) Hospital, Bagh, AJK**. It handles
patient registration, OPD visit categorization, fee **recording/collection**, receipt printing, and
revenue reporting/reconciliation over a local network with one server (admin) and multiple reception
desks (one per OPD).

> **This is a Government Hospital OPD & Revenue Management System**, not a clinical/EMR system like
> Epic or Cerner. Its job is *front-desk registration, categorized fee collection, and revenue
> visibility* — not diagnosis, prescriptions, or beds.

## 2. Organization model (reference: DHQ Hospital Bagh)
The hospital is organized into OPDs / departments, each with its own reception desk:
```
District Headquarter Hospital
├── General OPD          (receptionist)
├── Emergency OPD        (receptionist)
├── Laboratory           (receptionist)
└── Accountant Office     (accountant)
```
Each receptionist works only in their assigned department. Fees and test prices are set centrally by
the Admin (MS); reception **selects** them but cannot edit them.

## 3. Target users / roles
| User | Count | Machine | Role summary |
|------|-------|---------|--------------|
| **Super Admin** | Single (external — IT / Logicexer) | Server | System owner, **not a hospital employee**. Installs, creates users, manages roles/permissions, backup/restore, updates, server + printer config, sync. Almost never does hospital operations. |
| **Admin (MS)** | Single (Medical Superintendent) | Server / office | Hospital administrator. Configures OPDs, categories, fees, test prices, doctors; views all collections/patients/reports; monitors reception activity. Manages the hospital, not the software. |
| **Accountant** | Single/few (Accountant Office) | Office desk | Financial verification. Verifies daily collections against physical cash, views/exports financial reports, prints cash summaries. *(Exact powers — refunds, approvals — TBD, see §9.)* |
| **Receptionist** | Multiple (one per OPD) | Reception desks | Primary software user. Registers patients, categorizes the visit, selects fees/tests, collects payment, prints receipt. Scoped to their own department. |

**Implemented auth mapping (single-scope model):** the four roles map onto the two account types without
breaking the single-`adminId`-per-hospital scoping:
- **Super Admin** = the **admin account** (email login) with `isSuperAdmin: true`. It is the top account
  that owns the data scope and exclusively manages **users, permissions, system config (backup/restore,
  server/sync), and the hospital identity/branding** (Settings). It is the only role-`admin` account, so
  Staff Management, System Administration and Settings are Super-Admin-only automatically.
- **Admin (MS)**, **Accountant**, **Receptionist** = **staff accounts** (username login) under the Super
  Admin, distinguished by `staffRole = admin | accountant | receptionist` + their permission map (one-click
  role presets in StaffForm). The **MS runs the hospital** (OPDs, categories, fees, tests, doctors, reports)
  but does **not** manage users/system/identity. Receptionists are scoped to a `department` (OPD).

> **Doctor is NOT a system user.** The doctor is managed as *data* by the admin (name, specialty,
> OPD, schedule). No doctor login. In government OPD the fee is per-OPD/category, not per-doctor — the
> doctor is an *assignment/referral*, not a price driver.

## 4. Scope
**In scope:** patient registration with a District→Tehsil→Union Council→Village location hierarchy;
OPD visit registration categorized as **General OPD / Emergency OPD / Laboratory / Health Card**;
centrally configured OPD/category fees and laboratory test prices; laboratory multi-test selection with
auto-total; health-card (non-cash program) visits; fee recording + receipt printing; revenue reporting
by OPD / receptionist / category / date; accountant reconciliation (daily cash closing); user/role/
permission management; backup/restore; LAN multi-desk sync.

**Out of scope (for now):** in-app payment *processing* / gateways; pharmacy / inventory / stock / POS;
doctor login; clinical EMR / prescriptions / lab *results* entry (we bill the test, we don't record its
result); radiology imaging; inpatient / beds; multi-branch hospital chains.

## 5. Modules
1. **Patient Registration** — name, father/husband name, phone (optional), gender, age, and cascading
   **District → Tehsil → Union Council → Village** location; search existing patients before creating.
2. **OPD Visit Registration** — choose department/category, assign/refer doctor, generate token.
3. **Fee Configuration (Admin/MS)** — OPDs, categories, flat OPD/category fees, laboratory test catalog
   + prices. Reception can select but never edit.
4. **Fee Collection** — record fee by category (record-only, no gateway):
   - *General / Emergency OPD:* flat configured fee.
   - *Laboratory:* select one or more tests → system totals.
   - *Health Card:* record visit as program-paid (non-cash).
5. **Receipt Printing** — thermal receipt per visit (reprint supported).
6. **Doctor / OPD data** — admin manages doctors, their OPD, specialty and schedule.
7. **Reporting** — daily revenue by OPD, receptionist, category; patient/registration counts; expenses.
8. **Accountant Reconciliation** — daily closing / cash summary; verify system totals vs physical cash.
9. **User & Permission Management (Super Admin)** — create users, assign roles/permissions, scope
   receptionists to departments.
10. **System Administration (Super Admin)** — backup, restore, printer config, server/sync config, updates.
11. **Multi-Reception / LAN sync** — one server, many desks, offline-first.

## 6. Fee & payment recording (record-only)
- **Fee source is category-driven:**
  - General / Emergency OPD → a **flat, admin-configured fee** (e.g. General Rs.20, Emergency Rs.100).
  - Laboratory → **sum of selected test prices** (e.g. CBC 400 + LFT 800).
  - Health Card → recorded as **program-paid**, typically no cash collected.
- Optional **discount** (governed by permission).
- **Payment methods:** `cash` (primary) · `bank_transfer` · `digital_wallet` · `health_card`.
- **Status:** `paid` · `unpaid` · `partial` · `health_card`.
- **No gateway / card handling** — the app only *records* what happened and prints a receipt.

## 7. Non-functional requirements
- **Offline-first:** PouchDB locally on each machine, syncing to CouchDB on the server.
- **Network:** LAN; server has a static IP; clients enter that IP at login.
- **Multi-tenant isolation:** data scoped by `adminId` (one hospital per admin/MS). Super Admin is a
  system-level account above this scope.
- **Platform:** Windows desktop (Electron), NSIS installer.

## 8. Success criteria
- A receptionist can complete Register → Categorize → Select fee/tests → Collect → Print in one flow.
- A lab receptionist can bill multiple tests on one visit with a correct auto-total.
- The admin dashboard shows daily revenue split by OPD, receptionist, and category.
- The accountant can reconcile a day's system total against physical cash and export a summary.
- Multiple OPD desks stay in sync via the server with no receipt/token collision.

## 9. Open business rules to confirm with hospital staff
These are undecided and must be pinned down before/at their phase — do **not** hardcode a guess:
1. **Doctors** — does reception pick the doctor, or is it whoever is on duty?
2. **Emergency OPD** — is there a consultation fee, is it free, or different from General?
3. **Laboratory** — one receipt for multiple tests, or one receipt per test? *(Assumed: one receipt,
   multiple tests — confirm.)*
4. **Health Card** — full exemption, or still a registration fee? Does the hospital later claim
   reimbursement from the government program? What identifiers are captured?
5. **Accountant** — view-only reports, cash verification, transaction approval, refunds, or fee-structure
   authoring? This determines the accountant's screens and permissions.
