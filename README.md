# Hospital Reception Management System (HRMS)

A Windows desktop **OPD & revenue management system for a government district hospital**
(reference deployment: DHQ Hospital, Bagh AJK). Reception registers patients, collects **categorized
OPD fees** (General / Emergency / Laboratory / Health Card), prints receipts, manages an **OPD patient
queue**, books **appointments**, and the accountant reconciles cash — all over a hospital LAN.

Built by **DoonKhav Technologies**, Islamabad (branch: Kotli) · [doonkhav.com](https://doonkhav.com) · 0316-9284259

---

## Repository layout (monorepo)

```
Hospital Management System/
├── hospital-reception-management-desktop/         # SERVER app — UI + Express API + PouchDB (the main PC)
│   ├── server/        # Express + PouchDB, controllers, routes, design docs
│   ├── interface/     # React + Vite + PrimeReact UI
│   ├── main.js  preload.js
│   └── test/          # `npm test` (node:test)
├── hospital-reception-management-desktop-client/  # CLIENT app — UI only, connects to the server over LAN
│   ├── interface/     # same UI, synced from the server app
│   └── scripts/sync-interface.js
├── development-utils/                             # project docs (PRD, Architecture, LAN setup, etc.)
└── Software Release/                              # user guides (PDF) + install README (installers built locally)
```

- **Only the Server PC holds the database.** Client desks are thin UIs that connect over the LAN.
- The two apps **share the same React interface**; the client is kept in sync via `npm run sync-interface`.

## Roles
Super Admin (owner/IT) · Medical Superintendent · Accountant · Receptionist. The client app shows only
Accountant + Receptionist; Super Admin & MS sign in on the server PC. **Login has no role selector** —
the role is derived from the credential (an **email** signs in the Super Admin, a **username** signs in staff).
The login screen (and navbar) identify the machine: **Server Station** (blue) vs **Reception Desk / client** (amber).

## Core features & OPD desks
Four OPD desks, each with its own official slip (full A4, govt emblems, header/content/footer):

| Desk | Flow | Slip | Fee |
|------|------|------|-----|
| **General OPD** | Register a new patient (minimum fields, auto `THQ-KH-AAA-0001` ID, CNIC, patient type/card) | Out-Door Patient Ticket | Fixed OPD fee (Super Admin) |
| **Specialist OPD** | **Search & select** an existing patient (already registered at General) → pick a specialty (fee auto) → doctor name | Out-Door Patient Ticket | Per-specialty fee (Super Admin) |
| **Laboratory OPD** | **Search & select** an existing patient → tick one or more **tests** (searchable box) → total auto-computes | **Laboratory Test Slip** (tests + prices + total) | Sum of selected test prices (Super Admin) |
| **Emergency OPD** | Free registration, triage **P1–P5**, arrival (auto), mode of arrival, brought-by, **MLC** (police station/ref), Unknown-patient toggle | Patient History Sheet | Free |

Other core capabilities:
- **Super Admin config (Hospital Setup):** hospital type **Government / Private** (drives consultation + registration fees), fixed General fee, **Specialist types + fees**, **Laboratory tests + prices**, patient types, and the **day-end closing time**.
- **Multi-OPD access:** a user may be assigned a **single desk** or **multiple desks** (an *All OPDs* shortcut). With more than one, a desk switcher appears at registration. The **MS** can register/collect when granted the permission.
- **Accountant:** one-by-one **Daily Closing** (confirm each desk, explain every cash shortfall with a reason + resolution, close the day — early close needs a reason), Expenses & Categories CRUD with period totals, Revenue Dashboard, and the **Emergency Daily Progress Report** (Day or **Date-range**).
- **Patients:** searched by ID / name / phone; full visit history; **CNIC** captured and printed on every slip. One-click **token reprint** from Transactions.

## Default accounts (seed / demo)
Each receptionist works one or more OPD desks, set on their account by the Super Admin (User Management → OPD Desk Access → **Single desk / Multiple desks**). A receptionist lands straight on their desk's registration screen.

| Login | Password | Role · desk |
|-------|----------|-------------|
| `usmanarif` | `usmanarif` | **Primary login for this deployment** |
| `admin@hospital.test` | `Admin@123` | Super Admin (email login) |
| `ms` | `Ms@12345` | Medical Superintendent |
| `accountant` | `Accounts@123` | Accountant |
| `reception` | `Reception@123` | Receptionist · **General OPD** |
| `reception_emergency` | `Reception@123` | Receptionist · **Emergency OPD** (free, Patient History Sheet) |
| `reception_specialist` | `Reception@123` | Receptionist · **Specialist OPD** (specialty + doctor name) |
| `reception_laboratory` | `Reception@123` | Receptionist · **Laboratory OPD** (search patient, pick tests, auto total) |

> ⚠️ These are setup/demo credentials — **change them after first login** and don't reuse them in production.
> Add/remove staff any time in **User Management → Add Staff**. To create any missing per-desk receptionist
> accounts on an existing database without wiping data, run `node scripts/add-desk-receptionists.js` in
> `hospital-reception-management-desktop/server` on the **Server PC**, under the same Windows account, with
> the app stopped. Existing accounts and passwords are left
> unchanged unless you explicitly add `--reset-laboratory-password`, which resets only that account to the
> starter password. To seed laboratory tests, run
> `node scripts/seed-lab-tests.js` (or add them in Hospital Setup).

## Tech stack
Electron 32 · React 18 + Vite · PrimeReact 10 · TailwindCSS · Express · PouchDB (local) ⇄ CouchDB (optional sync) · JWT auth.

## Data & optional sync
All data lives in **local PouchDB** on the Server PC (`%APPDATA%\hospital-reception-management-system\server\databases`)
— the app runs fully **offline** by default. To replicate to **CouchDB** (LAN/cloud, multi-site backup), set
`COUCH_DB_URI` in `server/.env`; HRMS namespaces its databases with the **`hrms_`** prefix so they never collide with
other apps on the same CouchDB. Reports and searches are **index-backed** (date-range + per-patient views), so the
system stays fast into hundreds of thousands of transactions. _(Sync credentials live only in `server/.env`, which is
git-ignored — never commit them.)_

---

## Quick start — run the whole system from the repo root

The root `package.json` orchestrates **both apps** (server + client) with one command each. Run these
from `Hospital Management System/`:

```bash
npm install            # once — installs the root tooling (concurrently)
npm run install:all    # install deps for BOTH apps (roots + interfaces + server)

npm run dev            # DEV — both apps at once with live HMR: each Vite dev server runs and
                       #       Electron loads it, so editing React hot-reloads the window instantly.
npm start              # RUN  — build both interfaces, then launch both Electron apps (prod-like)
npm test               # TEST — server unit test suite (node:test)
npm run dist:all       # PACKAGE — build Windows installers for both apps
```

Per-app variants exist too: `install:desktop` / `install:client`, `dev:desktop` / `dev:client`,
`start:desktop` / `start:client`, `dist:desktop` / `dist:client`, `build:all`.

> Dev note: `npm run dev` starts each Vite dev server (desktop UI on **:5173**, client UI on **:5174**)
> and points Electron at it via the `VITE_DEV_SERVER_URL` env var — so you get real hot-reload. In
> packaged/`npm start` builds that variable is unset, so `main.js` loads the built `interface/dist` and
> `webSecurity` stays on, exactly as before. Set up `server/.env` (below) before running the server app.

---

## Getting started (development)

**Server app**
```bash
cd hospital-reception-management-desktop
npm install
cd server && npm install && cd ..
cd interface && npm install && cd ..
cp server/.env.example server/.env      # then edit as needed; leave JWT_SECRET blank (the app makes its own)
# On an installed app the .env belongs in the data folder, see development-utils/Auto-Update.md
npm run build-interface
npm run start                           # launches Electron; API + DB start in-process on :8100
npm test                                # run the test suite
```

**Client app**
```bash
cd hospital-reception-management-desktop-client
npm install && (cd interface && npm install)
npm run build-interface
npm run start
```

## Building installers
```bash
npm run dist          # Windows (.exe)      — run in each app folder
npm run dist:mac      # macOS (.dmg)        — must be run ON macOS
npm run dist:linux    # Linux (.AppImage/.deb) — must be run ON Linux
```
Each platform's installer must be built **on that platform** (electron-builder needs the OS's own
packaging tools; the server app also has a native DB module that compiles per-OS). Installer binaries
are **not** committed (see `.gitignore`). See `Software Release/` for the user setup + working guides,
and `development-utils/LAN-Server-Client-Setup.md` for LAN deployment.

## Docs
See **`development-utils/`** (start with its `README.md`): PRD, Architecture, Rules, Phases, Design,
and the LAN server↔client setup guide.

---

© 2026 **DoonKhav Technologies**, Islamabad · Branch: Kotli · [doonkhav.com](https://doonkhav.com) · 0316-9284259
