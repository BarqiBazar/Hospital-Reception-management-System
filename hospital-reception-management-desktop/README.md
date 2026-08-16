# Hospital Reception Management System (HRMS)

A Windows desktop system for a **government district hospital** (reference: DHQ Hospital, Bagh AJK),
forked from the Logicexer Clinic Management System. It runs on a LAN: one **server/admin** machine hosts
the backend + database; multiple **reception-desk clients** connect to it.

> The pharmacy / inventory / POS subsystem from the clinic app is removed and must never be re-added.

## What it does
- **Patient registration** with a District → Tehsil → Union Council → Village location hierarchy, CNIC, DOB→age.
- **Categorized OPD desks** — General · Emergency · Specialist · Laboratory. A receptionist works one desk
  (or several via multi-desk access).
- **Category-driven fee collection** (record-only — no payment gateway): flat fee (General), free (Emergency),
  per-specialty fee (Specialist), sum of test prices (Laboratory), program-paid (Health Card). Methods:
  `cash | bank_transfer | digital_wallet | health_card`.
- **Printable A4 government slips** — Out-Door Patient Ticket, Lab Test Slip, Emergency History Sheet — with logos.
- **OPD queue / token board**, **accountant daily cash closing** (one desk at a time + variance reasons).
- **Reports** (filter-left / report-right, printable in the official slip theme): **Financial Report**
  (Daily/Monthly/Yearly/Custom), **Emergency Report** (patient search + outcome/level filters), **Daily Closing**.
- **Dashboards** — role homes for MS / Super Admin / Accountant with 7-day revenue trend, payment-mix donut,
  by-desk & by-user breakdowns, and staff presence.
- **Live cross-desk updates** — a change on one desk appears on the others in real time (Server-Sent Events).

## Roles
- **Super Admin** (IT / DoonKhav) — users & permissions, system config, hospital identity, go-live checklist.
- **Medical Superintendent (MS)** — hospital command-centre (staff presence, revenue, OPD activity).
- **Accountant** — daily closing, financial reports, transactions, expenses.
- **Receptionist** (multiple, one per OPD desk) — registration + fee collection at their desk.

## Environments & data
- **Local / Production** are chosen in-app (**System → Server & Sync**) or via `HMS_ENV` in `server/.env`.
  Each keeps a **separate local data folder** so data never mixes. Switching env restarts the app.
- Data is **local-first** (PouchDB); when a CouchDB target is set for the environment it **syncs live**
  (System → Server & Sync shows active/target/progress). A **first-boot bootstrap** seeds base accounts + setup
  (accounts, OPD desks, fees, lab tests) on any fresh install.
- Backup: on-demand **Download Backup** (JSON) + Restore; CouchDB sync is the off-machine copy.

### Sync status (2026-08-16)
- **Production** CouchDB is `hms-couchdb-test` on VPS `156.67.221.183:5986` — the former Test instance,
  wiped and promoted to be the single Production target after the old `hms-couchdb-prod` (port 5987)
  turned out to be unreachable externally (blocked by the hosting provider's own firewall, separate
  from `ufw`, which was never opened for 5987). The old container + volume were removed. See
  `development-utils/Project-Status.md`.

## Default accounts (change before production — System → Go-Live Checklist)
| Role | Login | Password |
|---|---|---|
| Super Admin | `admin@hospital.test` (email) | `Admin@123` |
| Medical Superintendent | `ms` | `Ms@12345` |
| Reception (per desk) | `reception_general` / `_emergency` / `_specialist` / `_laboratory` | `Reception@123` |
| Accountant | `accountant` | `Accounts@123` |

Danger-zone actions (env switch / copy / reset) and login-unlock now only require confirming in the
UI — no passkey.

## Stack
Electron 32 · React 18 + Vite · PrimeReact 10 (`lara-light-blue`) · TailwindCSS · Express ·
PouchDB (local) ⇄ CouchDB (sync) · JWT auth · react-router `HashRouter`.

## Run / setup
1. `npm install` in the repo root, `interface/`, and `server/` (client: root + `interface/`).
2. Configure `server/.env` — `PORT=8100` (clinic uses 8000), `HMS_ENV` (`local` | `production`), `COUCH_DB_URI_PROD`.
   Use a **different port + `hrms_`-prefixed CouchDB** than the clinic app, or the two will collide.
3. `npm run build-interface`, then `npm run start` from the repo root. On the client, `npm run sync-interface`
   first (it copies the server app's `interface/src`), then build + start.

Full docs: `development-utils/` (PRD, Architecture, Rules, Phases, Project-Status, LAN-Server-Client-Setup).
