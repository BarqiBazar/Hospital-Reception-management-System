# User Guide — Hospital Reception Management System (HRMS)

> **Who this is for:** hospital staff who use the software every day — receptionists, the laboratory
> technician, the accountant, the Medical Superintendent (MS), and the Super Admin. No technical
> background needed. For developer-facing docs (architecture, code, API) see the other files in this
> folder; this one is written for the people actually sitting at the desk.

---

## 1. What this system does

HRMS is the computer system used at the hospital's reception and fee desks. In plain terms, it replaces
the paper registers and hand-written receipt books. It lets staff:

- Register a patient once and find them again by name, phone, or patient ID.
- Record which OPD (department) a patient visited — **General, Specialist, Emergency, or Laboratory** —
  and collect the correct fee for it.
- Print an official receipt/slip for every visit.
- Track the day's cash so the Accountant can close the day and the hospital's revenue is visible to
  management.
- Run the laboratory's test ordering, sample collection, result entry, and report printing.

It does **not** process card/online payments itself (it only *records* how a patient paid) and it is not
a clinical records system — doctors don't log in to it.

---

## 2. Who uses it (the four roles)

| Role | Who they are | What they do day to day |
|------|---------------|---------------------------|
| **Super Admin** | IT / system owner (DoonKhav Technologies) | Creates staff accounts, sets up the hospital's fees, manages backups, almost never does daily reception work. Logs in with an **email**. |
| **Medical Superintendent (MS)** | Hospital administrator | Configures OPDs, doctors, fees, laboratory tests, and watches all collections/reports. Logs in with a **username**. |
| **Accountant** | Finance desk | Closes each day's cash, manages expenses, views revenue reports. Logs in with a **username**. |
| **Receptionist** | Reception / fee desk(s) | Registers patients, collects fees, prints receipts. Each receptionist is assigned to one or more specific desks (General / Specialist / Emergency / Laboratory). Logs in with a **username**. |

A fifth, optional account — the **Laboratory Technician** — only exists if the hospital has turned on the
full Laboratory module (sample collection + results + reports). The Super Admin creates this account; it
has no desk, it works only inside the Laboratory screens.

---

## 3. Signing in

1. Open the application. On the login screen you'll see a field for **Server** — on the reception desk
   computers this is usually filled in automatically ("This machine is the server" or the server's
   network address given to you by IT).
2. Type your **username** (or, for the Super Admin only, your **email**) and your **password**.
3. Press **Sign In**.
4. You will land straight on **your own workspace** — the screen is different for each role, and it is
   always the first thing you see after logging in.

> **Forgot your password?** Ask the Super Admin to reset it from User Management. You cannot reset it
> yourself.
>
> **Only sign in once per person.** If the same account is used on two computers at the same time, the
> first one gets signed out automatically. Give every desk its own account.

---

## 4. Your daily screen — the Workspace

No matter your role, the home screen after login always has the same three parts, top to bottom:

1. **Quick actions (top)** — big buttons for the two or three things you do most ("Register Patient",
   "Collect Fee", "Laboratory", "Daily Closing", etc.). One click starts the job.
2. **Today's list (middle)** — a table of what you (or your desk, or the hospital) did *today*, with a
   **+ New** button to start another one.
3. **Today at a glance (bottom)** — small numbers and a chart showing totals for today.

Everything else — patient search, reports, settings — is reachable from the menu bar at the top, but your
actual day-to-day job lives on this one screen.

---

## 5. Receptionist guide

Your menu bar is simple: **Home · Collections · Patients · Appointments**. If you're assigned to more
than one desk, a small switcher lets you pick which desk you're working at right now.

### 5.1 Registering a new patient (General OPD)
This is normally the patient's *first* stop.

1. From your workspace, click **Register Patient** (or **Collections → OPD Fee** if General OPD is your
   desk — registration and the first visit happen together).
2. Fill in: name, father/husband's name, CNIC, gender, age, phone (optional), patient type/card (if
   any), and the district/tehsil/union council/village if asked.
3. The system gives the patient a permanent ID automatically, like `P-000123`. Write this on anything you
   hand the patient, or let the printed slip show it.
4. Confirm the fixed **General OPD fee** and collect the money (cash, by default).
5. Click **Save / Collect**, then **Print** — the printer produces the **Out-Door Patient Ticket**.
6. Click **Done** to return to your workspace; the patient's visit now appears in today's list.

### 5.2 Specialist OPD visit
Used when a patient (already registered at General OPD) needs to see a specialist.

1. Go to **Collections → Specialist** (or your Specialist desk home screen).
2. **Search** for the patient by name, phone, or patient ID — you do **not** register them again.
3. Pick the **specialty** (the fee fills in automatically — you cannot change it) and the **doctor's
   name**.
4. Collect the fee, print the **Out-Door Patient Ticket**, click **Done**.

### 5.3 Emergency OPD visit
Free of charge; used for urgent cases, including patients who were never registered before.

1. Go to **Collections → Emergency** (or your Emergency desk).
2. If the patient is brand new, you can register them right here with minimal details — there's also an
   **Unknown Patient** toggle for someone who cannot give their details.
3. Fill in the **triage level (P1–P5)**, how they arrived, who brought them, and — if it's a police/legal
   case — the **MLC** details (police station, reference).
4. Save and print — this desk prints a **Patient History Sheet**, not a payment slip, because Emergency
   OPD is free.

### 5.4 Laboratory visit
Used when a doctor has ordered lab tests for an already-registered patient.

1. Go to **Collections → Laboratory**.
2. **Search and select** the existing patient (register them at General OPD first if they're new).
3. Fill in **Referred By** — choose one:
   - **Internal** — pick one of the hospital's own doctors from the list.
   - **External** — type the referring hospital's name and/or the referring doctor's name.
   - **Self / Walk-in** — the patient came on their own, no referral.
4. **Tick the tests** the doctor ordered from the searchable test list. Some tests are broken into
   individual **fields** (for example a panel test may let you charge for just the fields actually being
   run) — tick only what applies; the price updates itself as you go.
5. The **total** is calculated automatically — you never type a price by hand.
6. Collect the fee, click **Save / Collect**, then **Print** — this produces the **Laboratory Test Slip**
   (every test, its price, and the total).
7. Click **Done**. The order now also appears automatically in the laboratory's own queue for the
   technician to collect a sample — you don't need to do anything else.

### 5.5 Health Card visit
For patients covered by the government health-card program.

1. Go to the relevant desk's Collections screen and select the patient.
2. Choose **Health Card** as the payment type and enter the card details.
3. The system checks whether the card is active **today**. If it's active, the visit is recorded as
   **program-paid** (no cash collected — the scheme is billed instead). If the card is inactive today,
   the system tells you the patient pays instead and the hospital recovers the money from the scheme
   later.
4. Print and finish as usual.

### 5.6 Collecting payment
On every desk, after the fee is shown you choose how the patient paid: **cash** (the default), **bank
transfer**, or **digital wallet**. For a non-cash payment, enter the reference number from the bank/POS
slip. The system only *records* this — it does not process the payment itself.

### 5.7 Finding a patient / reprinting a receipt
- Use **Patients** in the menu to search by name, ID, or phone, and see a patient's **full visit
  history**.
- Open any past visit under **Transactions** and click **Reprint** — a receipt can be printed again at
  any time, for example if the printer jammed the first time.

---

## 6. Laboratory Technician guide (if your hospital uses this role)

You do not register patients or handle money — your job starts once a receptionist has already billed a
laboratory visit.

1. **Collect the sample.** Open the order (search by order number, patient ID, or scan the patient's
   token/barcode), register which sample(s) were collected for which tests, and print the sample's
   barcode label.
2. **Track the sample** through its stages: *collected → received → processing → completed.* If a sample
   is unusable, **reject** it with a reason — the test automatically goes back to "awaiting sample" so a
   new one can be collected.
3. **Enter results.** Once every sample a test needs has been received, open the test's result form and
   fill in the values. You can **save a draft** and come back to it; nothing is sent anywhere until you
   **submit** it.
4. **Record the pathologist's approval.** The actual medical sign-off happens on paper/by the pathologist
   outside this software — your job is to record that it happened (who approved it, when, any note).
5. **Generate and publish the report.** Once approved, click **Generate** to produce the official PDF
   report, then **Publish** so reception can see and hand it over. A corrected result automatically makes
   the old report "replaced" and creates a new one — old reports are never silently overwritten.

Reception then sees the finished report under **Laboratory Reports**, can view/download it, and marks it
**received** once it's been handed to the patient. No test price or fee is ever shown on the lab report
itself.

---

## 7. Accountant guide

Your menu gives you **Daily Closing · Expenses · Revenue Dashboard · Transactions**.

### 7.1 Daily Closing
Done once per day, after all desks are done collecting for the day.

1. Go to **Daily Closing**.
2. The system shows every desk's expected total (what was recorded) one at a time.
3. Compare it against the **physical cash** that desk handed over.
4. If they match, **confirm** that desk and move to the next.
5. If there's a shortfall, you must **enter a reason and how it was resolved** before you can confirm —
   the system will not let a shortfall through silently.
6. Once every desk is confirmed, **close the day**. If you need to close early (before every desk is
   done), you'll be asked for a reason first.

### 7.2 Expenses
Record hospital expenses under categories (the categories themselves are pre-set, but you can view/add
them) and see period totals.

### 7.3 Revenue Dashboard & reports
See total revenue broken down by OPD, by receptionist, and by category/date — this is read-only; figures
come straight from what reception recorded, nothing is typed in by hand here.

### 7.4 Emergency Daily Progress Report
A special report just for Emergency OPD activity — pick a single day or a date range.

---

## 8. Medical Superintendent (MS) guide

Your job is to run the hospital's configuration and keep an eye on everything, but you don't manage user
accounts or system settings (that's the Super Admin).

- **Configuration** menu, tabs: **OPDs · Categories · Lab Tests · Locations · Doctors.** Add/edit doctors,
  specialties and their fees, laboratory tests and their prices.
- You can view **every** desk's collections, patients, and reports — not just one.
- If given the permission, you can also register patients / collect fees yourself (useful if a desk is
  short-staffed).
- Laboratory configuration (categories, sample types, result templates, which tests exist) is
  **Super-Admin-only** — as MS you only see prices and fee setup, not the laboratory's internal test
  catalogue.

---

## 9. Super Admin guide

You are the system owner, not a hospital employee doing daily reception work. Your menu includes
**Manage Staff · System Administration · Hospital Settings · Revenue Dashboard**.

### 9.1 Hospital Setup
Set the hospital's identity (name, logo), whether it is a **Government** or **Private** hospital (this
decides whether a registration fee applies), the fixed **General OPD fee**, every **specialist type and
its fee**, every **laboratory test and its price**, the list of patient types, and the day's closing time.

### 9.2 User Management (Manage Staff)
- **Add Staff** — create an account for the MS, Accountant, or a Receptionist. For a receptionist, assign
  **one OPD desk, several desks, or "All OPDs."**
- Create the **Laboratory Technician** account here too (role "Laboratory Technician"), and tick exactly
  which laboratory permissions they have: *view* (just look), *create* (register samples), *edit*
  (process samples, correct results). Only you can create or change this role.
- Reset anyone's password, deactivate an account, or change their desk assignment at any time.

### 9.3 System Administration
- **Backup & restore** the hospital's data. Laboratory data (samples, results, reports) is backed up
  **separately and automatically** every day, because it is never synced to the cloud like the rest of
  the hospital's data — check **Laboratory → Lab Backup** for its status.
- **LAN device monitor** — see every computer that has connected, and block a device if needed.
- **Cloud/CouchDB sync** settings, if the hospital uses multi-site sync.

### 9.4 Default accounts (for first-time setup only)
The system ships with starter accounts so you can log in on day one. **Change every one of these
passwords before using the system with real patients.** See the project's `README.md` for the current
list of starter usernames/passwords.

---

## 10. Common terms, in plain language

| Term | What it means |
|------|----------------|
| **Patient ID** | A permanent number like `P-000123` given once, at first registration. Use it to find the patient again. |
| **Token number** | A queue number given for the day/desk — not the same as the Patient ID. |
| **Receipt / Order number** | The number printed on the slip for one visit, e.g. `T-12-2026`. Needed to reprint or look up that exact visit. |
| **Void** | Cancelling a fee that was recorded by mistake. Only an Accountant or the MS can void a fee, and a reason is always required. The system keeps a record that it happened — nothing simply disappears. |
| **Reprint** | Printing the same receipt again without charging the patient a second time. |
| **Referred By** | Who sent the patient for a laboratory test — one of the hospital's own doctors, an outside hospital/doctor, or "self" if the patient came on their own. |
| **Health Card** | A government program that pays for the visit instead of the patient — the hospital checks the card is active that day before treating it as paid. |

---

## 11. Troubleshooting (for front-desk staff)

- **"Internal Server Error" or everything looks broken right after opening the app** — usually means your
  login has expired or you were logged in somewhere else. **Log out and log back in.** This is not a sign
  that patient data was lost.
- **"You are not assigned to this OPD desk"** — you tried to collect a fee at a desk you're not assigned
  to. Ask the Super Admin to add that desk to your account, or switch to the correct desk if you have more
  than one.
- **Printer didn't print / jammed** — use **Reprint** from the patient's Transactions list; it will not
  charge the patient again.
- **A fee was entered wrong** — don't try to edit it. Ask the Accountant or MS to **void** it with a
  reason, then collect it again correctly.
- **The app won't open, or says the database is locked** — only one copy of the server app can run on the
  server computer at a time. Make sure it isn't already open.
- **Anything you can't resolve yourself** — contact the Super Admin / IT support (see §12).

---

## 12. Getting help

This system was built and is supported by **DoonKhav Technologies**, Islamabad (branch: Kotli) —
[doonkhav.com](https://doonkhav.com) · 0316-9284259.

For day-to-day account/permission issues (password reset, desk reassignment, new staff), contact your own
hospital's **Super Admin** first — they manage all accounts directly from the System.
