# CLAUDE.md — Hospital Reception Management System (HRMS)

Project instructions and context for Claude Code. **Read `development-utils/README.md` first** — it
indexes the full documentation set that governs this project.

## What this is
A Windows desktop **Hospital Reception Management System** for a **government district hospital**
(reference deployment: DHQ Hospital, Bagh AJK), forked from the Logicexer Clinic Management System.
Reception & fee-desk focus: patient registration (with a District→Tehsil→UC→Village location hierarchy),
**categorized OPD visits** (General / Emergency / Laboratory / Health Card), category-driven **fee
collection**, receipts, revenue reporting, and accountant reconciliation over a LAN.

## Source of truth — always consult before non-trivial work
| Doc | When to read |
|-----|--------------|
| `development-utils/PRD.md` | Requirements, users, scope in/out |
| `development-utils/Architecture.md` | Stack, data flow, folders, databases, auth |
| `development-utils/Rules.md` | **Guardrails the code must respect** |
| `development-utils/Phases.md` | The ordered build plan + acceptance criteria |
| `development-utils/Design.md` | Theme, typography, components, receipt layout |
| `development-utils/Architecture-Review.md` | Known strengths/risks |
| `development-utils/Enhancements.md` | Productivity/efficiency backlog |
| `development-utils/Project-Status.md` | Current state, setup, phase status |
| `development-utils/LAN-Server-Client-Setup.md` | **Deploy guide:** connect the server & reception-desk clients over the LAN |
| `development-utils/Memory.md` | *(created once coding starts)* running progress log — **update it as you work** |

## Hard rules (see Rules.md for the full list)
- **Four roles:** Super Admin (IT/Logicexer), Admin/MS (single), Accountant, Receptionist (multiple, one
  per OPD/department). No doctor login — doctor is admin-managed data. *(Supersedes the old "two roles".)*
- **Categorized billing:** General OPD · Emergency OPD · Laboratory · Health Card. **Fee is
  category-driven** — flat OPD fee (General/Emergency), sum of test prices (Lab), program-paid non-cash
  (Health Card). Reception *selects* configured fees/prices but never edits them.
- **Fee collection is record-only** — no payment gateway. Methods: `cash | bank_transfer | digital_wallet
  | health_card`; status `paid | unpaid | partial | health_card`.
- **Pharmacy module** (separate client, LAN-connected to this server; see
  `development-utils/Pharmacy-Module-Plan.md`): driven by `settings.hospitalType`. Government hospital =
  medicines/injections entirely free, **no money field at all**. Private hospital = full retail sale
  (sale price, no purchase/trade price visible to the pharmacist). No walk-ins — every dispense/sale
  requires a real, already-registered HRMS patient found by ID/name; no digitized prescription entity,
  the paper prescription stays with the doctor. Catalogue/stock (categories, medicines, suppliers,
  batches, and — in a private hospital — the sale price) is entered by the **pharmacist**, never the
  Super Admin; purchase price/trade price/tax and the supplier ledger are **Super-Admin-only** and never
  gate the pharmacist's work. This replaces an older rule that forbade pharmacy/inventory/stock/POS
  entirely — that rule described the pre-fork clinic POS, which is still out; this module is new.
- **Scope every DB query by** `key = role === "admin" ? user._id : user.adminId` (multi-tenant isolation).
- **Do NOT modify the sibling clinic project** (`Imran clinic POS/`) — it's the untouched original.
- Prefer **DB-side pagination** (CouchDB views) over the inherited fetch-all-then-filter pattern.
- **Open business rules** (doctor selection, emergency fee, lab receipt granularity, health-card
  exemption, accountant powers) are unconfirmed — see `development-utils/PRD.md §9`; don't hardcode a guess.

## Stack
Electron 32 · React 18 + Vite · PrimeReact 10 (`lara-light-blue`) · TailwindCSS · Overpass font ·
Express · PouchDB (local) ⇄ CouchDB (sync) · JWT auth · react-router `HashRouter`.

## Layout
```
Hospital Management System/
├── hospital-reception-management-desktop/         ← THIS repo (server/admin app)
│   ├── development-utils/   # all project docs
│   ├── server/  interface/  main.js  preload.js
└── hospital-reception-management-desktop-client/  ← reception desk client (sibling)
```

## Run / setup
- `npm install` in root, `interface/`, and `server/` (client: root + `interface/`).
- **Environment isolation (required, Phase 2):** the copied `server/.env` still uses the clinic's `PORT`
  and CouchDB database set — change both before running or HRMS and the clinic will collide.
- Start the server, then `npm run build-interface` and `npm run start` from the desktop root.

## Working style
- Follow `Phases.md` order; keep the app runnable after each phase.
- Update `development-utils/Memory.md` and `Project-Status.md` as phases complete.
- Match existing patterns (feature = `api/` + `components/` + `hooks/`); reuse `apiClient`, `hasPermission`.
