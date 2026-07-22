# Hospital Reception Management System (HRMS)

A Windows desktop **OPD & revenue management system for a government district hospital**
(reference deployment: DHQ Hospital, Bagh AJK). Reception registers patients, collects **categorized
OPD fees** (General / Emergency / Laboratory / Health Card), prints receipts, manages an **OPD patient
queue**, books **appointments**, and the accountant reconciles cash — all over a hospital LAN.

Built by **DoonKhav Pvt Ltd**, Islamabad (branch: Kotli). _Developed by Muhammad Sameer · msameer.vercel.app_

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

## Default accounts (seed / demo)
Each receptionist works **one OPD desk**, set on their account by the Super Admin (User Management).
A receptionist lands straight on their desk's registration screen.

| Login | Password | Role · desk |
|-------|----------|-------------|
| `admin@hospital.test` | `Admin@123` | Super Admin (email login) |
| `ms` | `Ms@12345` | Medical Superintendent |
| `accountant` | `Accounts@123` | Accountant |
| `reception` | `Reception@123` | Receptionist · **General OPD** |
| `reception_emergency` | `Reception@123` | Receptionist · **Emergency OPD** (free, Patient History Sheet) |
| `reception_specialist` | `Reception@123` | Receptionist · **Specialist OPD** (specialty + doctor name) |

> Add/remove receptionists any time in **User Management → Add Staff → Receptionist → OPD Desk**. To (re)create
> the per-desk receptionists on an existing database without wiping data, run
> `node scripts/add-desk-receptionists.js` in `hospital-reception-management-desktop/server` (app stopped).

## Tech stack
Electron 32 · React 18 + Vite · PrimeReact 10 · TailwindCSS · Express · PouchDB (local) ⇄ CouchDB (optional sync) · JWT auth.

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
cp server/.env.example server/.env      # then edit — set a strong JWT_SECRET, PORT=8100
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

© 2026 **DoonKhav Pvt Ltd**, Islamabad · Branch: Kotli — _Developed by Muhammad Sameer · msameer.vercel.app_
