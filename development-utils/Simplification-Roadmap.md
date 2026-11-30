# Simplification Roadmap — HRMS v2 (paper-slip workflow)

> **Status: active plan (2026-07-21).** This roadmap **supersedes** the relevant parts of the earlier
> `Phases.md` (Phases 3–12). The direction: make the system *as simple as the paper slip it replaces*.
> One job per screen — register the patient, print the official slip, collect the fixed fee, and let the
> accountant balance the cash at day end. Everything a receptionist doesn't need is hidden.
>
> Reference facility: **DHQ Hospital, Bagh (AJK)**. Built from the four workflow photos supplied by the
> client (patient-flow sketch, Out-Door Patient Ticket, Emergency Daily Progress Report, Patient History
> Sheet).

## Why (the system's real job)
Track a patient's **overall history**, record **fixed-fee payments**, and produce the **end-of-day cash
balance** the accountant collects from each receptionist — plus the two official government reports. The
current build carries clinic-era complexity (fee cards, visit categories, lab/procedure catalogs, doctor
records, health-card-as-payment) that the district hospital does not use. This strips it back.

## Confirmed decisions (client, 2026-07-21)
1. **Patient types are in scope now.** Default set: **Civil · Government Employee · Health Card · Service
   Card · Free** (Super-Admin editable). Health/Service card capture a **card number**.
2. **Patient ID format: `THQ-KH-AAA-0001`** (since 2026-11-30; it replaces `P-123456`, which earlier
   patients keep) — fixed `THQ-KH`, then `AAA-0001`…`AAA-9999`, `AAB-0001`…, auto-assigned at
   registration. Printed on the slip; used to pull the patient at any desk. `P-123456` below means the ID.
3. **Slips must match the printed forms exactly** — the **Out-Door Patient Ticket** (General/Specialist)
   and the **Patient History Sheet** (Emergency). The slip **is** the receipt; no separate invoice.
4. **Specialist referral is optional.** Two valid paths:
   - General doctor examines and **refers** the patient to a specialist, **or**
   - the patient **walks directly** to a specialist desk and asks for a specific specialist (no referral).
   - If the patient arrives **without a slip**, the specialist desk **registers them as a new patient**.
5. **Old features/data are hidden, not deleted** — lab tests, procedures, doctor catalog, visit
   categories, health-card-as-payment, multi-OPD picker. We revisit them in a future phase.
6. **Paid extras deferred.** Only the fixed OPD fee, the specialty fee, and free Emergency are in scope
   now. The slip's Lab / ECG / OT / Admission services come in a **later phase**.

## The patient journey
```
                         Patient arrives
                    ┌───────────────┴───────────────┐
              GENERAL OPD desk                 EMERGENCY desk
       register / find patient              register patient
       minimum details · P-123456           patient type · level P1–P5
       patient type                         NO FEE · tests free
       » fixed OPD fee                            │
              │                                   ▼
       print OUT-DOOR PATIENT TICKET       print PATIENT HISTORY SHEET
              │                                   │
       seen by General Doctor              outcome recorded
       (writes findings on slip)           Sent home · Admitted · Referred · Expired
              │  may refer                        │
              ▼                                   ▼
       SPECIALIST OPD desk                 emitted into the
       enter P-123456 (or register new)    DAILY PROGRESS REPORT (day end)
       pick specialty type (fee)
       type doctor name (no catalog)
       » specialist fee → print slip
```
A patient may also reach the specialist desk **directly** (no General visit / no slip) — the desk finds
them by ID or registers them fresh.

## What gets simpler (before → after)
| Today | After |
|-------|-------|
| Login has a role dropdown | Role comes from the credentials — one login form |
| Receptionist assigned to specific OPD records (multi-select `allowedOpds`) | Receptionist is **one type**: General · Emergency · Specialist |
| Fee cards, visit categories, lab tests, procedures, doctor catalog, health-card payment | Fixed fees set by Super Admin + specialty types (name + fee) |
| Separate invoice + slip + swap card | One official slip = the receipt |
| Long patient form | Minimum fields + auto `P-123456` ID |
| MS & Super Admin both manage users | Super Admin manages users (MS does not, for now) |
| Busy reception dashboard | Opens on registration; collections are view-only |

## The phases
Each phase is shippable on its own and leaves the app running. Do them in order; confirm before moving on.
Status: ✅ done · 🔄 in progress · ⬜ not started.

### Phase 1 — Foundation: login, roles & settings ✅
- ✅ Remove the role selector from login; endpoint/role derived from the credential (email → Super Admin,
  username → staff). One unified sign-in form.
- ✅ Receptionist gets a single **OPD type** (`general | emergency | specialist`); StaffForm now shows one
  "OPD Desk" dropdown (replaced the multi-OPD `allowedOpds` picker + default-category). Field persisted on
  create/edit and returned at login; `useAuth` exposes `opdType`. Seeds updated.
- ✅ Move all user management to the **Super Admin**; hidden from the MS (navbar + server `canManageStaff`
  = admin only). MS keeps Staff Overview (monitoring).
- ✅ Super-Admin settings (Hospital Setup screen, Super-Admin-only): fixed **General OPD fee**,
  **Specialty types + fees**, **Patient types** (+ card-number flag). Server: `POST /settings/feeconfig`
  + `getSettings` back-fills defaults. Facility identity stays on the existing Settings screen.
- **Done:** a receptionist logs in scoped to their desk type; the Super Admin sets every fee and type
  from Hospital Setup.

### Phase 2 — General OPD: minimal registration & the ticket ✅
- ✅ Auto-assign **`P-######`** (6-digit) patient IDs (`generatePatientId` → padStart 6).
- ✅ Patient **type** on registration (dropdown from configured types) + **card number** when the type
  needs one. Persisted on patient create/edit + snapshotted onto the transaction.
- ✅ General OPD is now a single **fixed fee** (settings.opdFee) — the fee cards + second OPD pick are
  gone; the department auto-resolves to the general-kind OPD (shown read-only).
- ✅ **Out-Door Patient Ticket** (`OutDoorTicket.jsx`) is the only printout after a collection
  (ReceiptModal rewritten) — the invoice/prescription swap is retired.
- **Done when:** registering a General patient prints the official ticket with all fields, the monthly OPD
  serial, the `P-######` ID and the fee.

### Phase 3 — Specialist OPD: referral optional ✅
- Specialist desk: type the **`P-123456`** ID → load the patient; **or register a new patient** if they
  arrive without a slip.
- Choose a **specialty type** (fee auto-fills); **type the doctor's name** (no doctor records).
- Optionally mark "referred from General"; print the specialist slip with doctor + fee.
- **Done when:** a specialist receptionist can serve both a referred patient (by ID) and a walk-in (new
  registration), and prints a specialist slip showing specialty, fee and doctor name.

### Phase 4 — Emergency OPD: free registration & history sheet ✅ (registration + slip; daily report pending)
- Register with **no fee**; capture patient type and **emergency level P1–P5**.
- Print the **Patient History Sheet** (B.No, name, S/O–D/O–W/O, age/sex, address, complaint & treatment).
- Record the outcome: Sent home · Admitted · Referred · Expired.
- **Done when:** an emergency patient is registered free, the history sheet prints, and an outcome can be
  set for the day's report.

### Phase 5 — Simple reception home & accountant day-close ⬜
- Reception opens on **registration**; a "My Collections" list is **view-only** — no edit, no void.
- Accountant end-of-day: collect each receptionist's cash, reconcile, produce the **daily balance sheet**.
- **Done when:** a receptionist cannot alter a recorded collection, and the accountant can close the day
  and hand over a balanced sheet per desk.

### Phase 6 — Reports, patient history & cleanup ⬜
- **Daily Progress Report — Free Emergency Medical Services** (P1–P5 × outcomes with totals).
- **Patient history:** search a `P-123456` ID → every visit and payment across all desks.
- **Hide** the retired screens/data: lab tests, procedures, doctor catalog, visit categories,
  health-card-as-payment, multi-OPD picker (data kept for future use).
- **Done when:** both official reports print, any patient's full history opens from their ID, and the
  menus show only what's in use.

## Official documents to reproduce
Layout follows the printed forms. These replace the app's current receipts.

- **Out-Door Patient Ticket** (General & Specialist; the receipt): District/Facility · CRP No · Patient ID
  (`P-123456`) · Name · Father/Husband · Age · Sex · Monthly OPD Serial No · Patient type + Card # ·
  Provisional diagnosis / referral area · Fee · Date.
- **Patient History Sheet** (Emergency; free): B.No · Date · PT Name · S/O–D/O–W/O · Age/Sex · Address ·
  Emergency level (P1–P5) · Complaint/Diagnosis · Treatment.
- **Emergency Daily Progress Report**: Hospital · Date · rows P1–P5 with Number of Patients and outcomes
  (Sent home / Admitted / Referred / Expired) · Totals · Signature/Name/Designation. Generated at day end.

## Deferred (future phases)
Paid extras on the OPD slip (Lab, ECG, OT, Admission, etc.), and the currently-hidden clinic features
(lab-test catalog, procedures, doctor records, visit categories, health-card payment method). Data is
retained so these can be re-enabled later.

## Impact on recent work
The multi-OPD `allowedOpds` model and the invoice/slip system added earlier collapse into (a) a single
receptionist **OPD type** and (b) one **official slip**. This is expected and folded into Phases 1–2.
