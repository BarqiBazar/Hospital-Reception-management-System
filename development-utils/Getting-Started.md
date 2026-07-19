# Getting Started — HRMS

> Quick reference: what it is, how to run it, and the default login credentials.
> For depth see `PRD.md` (scope), `Phases.md` (build plan), `UX-Flow.md` (screens/flow), `Memory.md` (log).

## What it is
A Windows desktop **Hospital Reception Management System** for a **government district hospital**
(reference: **District Headquarter Hospital, Bagh, AJK**). It digitizes the reception & fee desk:
patient registration, categorized OPD visits (General / Emergency / Laboratory / Health Card),
fee collection + receipts, revenue reporting, accountant reconciliation, and system administration —
over a LAN with one server and multiple reception desks. Offline-first (PouchDB → CouchDB sync).

## 🔑 Default login credentials (demo seed)

| Role | Login type | Username / Email | Password |
|------|-----------|------------------|----------|
| **Super Admin** (IT) | Email | `admin@hospital.test` | `Admin@123` |
| **Medical Superintendent** | Username | `ms` | `Ms@12345` |
| **Accountant** | Username | `accountant` | `Accounts@123` |
| **Receptionist** | Username | `reception` | `Reception@123` |

- On the login screen: pick the **role button**. Super Admin uses **Email**; the other three use **Username**
  (the **Server** field auto-detects to this machine — "This machine is the server").
- **Who does what:** Super Admin = users, permissions, system config, hospital identity. MS = hospital ops
  (OPDs, categories, fees, tests, doctors, reports). Accountant = reconciliation + reports. Receptionist =
  fee/lab/health collection + patients (auto-lands on their workspace).

## Stack & key coordinates
| Thing | Value |
|-------|-------|
| App URL (server + UI) | `http://localhost:8100` |
| CouchDB (Docker) — **optional** | `http://admin:password@127.0.0.1:5985` · Fauxton UI: `http://127.0.0.1:5985/_utils` (only if sync enabled) |
| CouchDB container | `hrms-couchdb` (image `couchdb:3`, volume `hrms_couch_data`) — only for multi-machine sync |
| Remote DB names | `hrms_`-prefixed (e.g. `hrms_patients`) — used only when sync is enabled |
| Local PouchDB (per machine) | `%APPDATA%\hospital-reception-management-system\server\databases` |
| Server env | `server/.env` (`PORT=8100`, `COUCH_DB_URI`, `JWT_SECRET`) |
| Stack | Electron 32 · React 18 + Vite · PrimeReact 10 · Tailwind · Express · PouchDB⇄CouchDB · JWT |

## CouchDB is optional
The app is **offline-first and runs standalone on the local PouchDB — Docker/CouchDB is NOT required**.
This is the **default**: with `COUCH_DB_URI` unset in `server/.env`, the app stores everything on this
machine's local PouchDB. Enable CouchDB only when you want **multi-desk LAN sync** or **cloud backup**;
setting `COUCH_DB_URI` turns sync on automatically (see "Optional: enable sync" below).

## Prerequisites
- Node.js (18+), npm
- Repo: `hospital-reception-management-desktop/` (server + admin app)
- Docker Desktop — **only** if you want multi-machine sync (optional)

## First-time setup (standalone, no Docker)
```bash
# 1) Install deps (three places)
npm install                 # in repo root
cd interface && npm install && cd ..
cd server   && npm install && cd ..

# 2) Leave server/.env with COUCH_DB_URI unset (that's the shipped default = local-only).

# 3) Seed demo data straight into the LOCAL PouchDB (super admin + 3 staff + OPDs/categories/
#    tests/AJK locations + patients + sample fees). Stop the app first (PouchDB is single-writer).
cd server && node scripts/seed-local.js && cd ..
```

## Optional: enable multi-machine sync (Docker CouchDB)
```bash
# 1) Start CouchDB in Docker (host port 5985 → container 5984)
docker run -d --name hrms-couchdb -p 5985:5984 \
  -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=password \
  -v hrms_couch_data:/opt/couchdb/data couchdb:3
docker update --restart unless-stopped hrms-couchdb   # auto-start with Docker
for db in _users _replicator _global_changes; do \
  curl -s -X PUT http://admin:password@127.0.0.1:5985/$db; done

# 2) Enable it in server/.env (uncomment ONE line):
#    COUCH_DB_URI=http://admin:password@127.0.0.1:5985
# 3) Seed CouchDB (skip if the local DB already has data — it will sync up on first connect):
cd server && node scripts/seed-demo.js && cd ..
```
> **Cloud sync without a local CouchDB:** even in local-only mode, Super Admin → System Config →
> Cloud Sync pushes the local PouchDB straight to a VPS CouchDB on demand — no local Docker needed.

## Run the app
```bash
# build the UI, then launch Electron (server boots inside it on :8100)
npm run build-interface
# IMPORTANT: this shell may export ELECTRON_RUN_AS_NODE=1 (VSCode/Claude Code); unset it or Electron
# runs as plain Node and crashes at startup:
unset ELECTRON_RUN_AS_NODE ELECTRON_NO_ATTACH_CONSOLE
npm run start
```
Health check: `curl http://127.0.0.1:8100/` → `401` (auth live) means the server is up.

## Common commands
```bash
cd server && node scripts/seed-local.js  # (re)seed the LOCAL PouchDB (standalone, no Docker) — stop the app first
cd server && node scripts/seed-massive.js # ADD a large test dataset (≈28 doctors w/ schedules, 350 patients,
                                          #   ~2800 transactions over 45 days) — stop the app first, run once
# --- the below only apply when sync is enabled (COUCH_DB_URI set) ---
docker start hrms-couchdb        # start DB
docker stop  hrms-couchdb        # stop DB
cd server && node scripts/seed-demo.js   # (re)seed CouchDB — drop hrms_ DBs first for a clean state
# clean re-seed:
for db in admin staff appointments patients patients_id settings transactions transactions_ref \
  expenses expensecategories doctor opds visitcategories labtests locations; do \
  curl -s -X DELETE http://admin:password@127.0.0.1:5985/hrms_$db; done
# wipe local PouchDB so the app re-pulls a clean copy:
rm -rf "$APPDATA/hospital-reception-management-system/server/databases"
```

## Packaging (installer)
`npm run dist` (electron-builder) produces the NSIS installer — already branded
"Hospital Reception Management System". A Windows app icon (`.ico`) from the hospital's logo is the one
remaining asset for a fully-branded build.

## Troubleshooting
- **"Internal Server Error" on EVERY screen right after opening the app** — this is an **auth-token**
  problem, not the database. The backend keeps only the **last-issued token per account** (logging in
  again, or on another device, invalidates the previous token). A stale token now returns **401** and the
  app **auto-redirects to login** — just **log in again**. (Previously a stale token was mis-reported as a
  500; fixed in `server/middlewares/auth.js` + `interface/.../apiClient.js`.) Tip: don't log into the same
  account from two places at once — give each desk its own account (reception / accountant / ms / admin).
- **Default mode is local-only** — with `COUCH_DB_URI` unset the app never touches CouchDB, so
  "CouchDB is down" cannot affect it. The startup log prints which mode is active:
  `[DB] Running in LOCAL-ONLY mode ...` vs `[DB] ... CouchDB sync ENABLED → ...`.
- **"Internal Server Error" / data not loading** — if you have **enabled sync** (`COUCH_DB_URI` set) and
  the CouchDB is unreachable, the local app keeps working but sync errors are logged. Either start the
  CouchDB or comment `COUCH_DB_URI` back out to return to standalone local-only mode:
  ```bash
  docker start hrms-couchdb
  curl http://admin:password@127.0.0.1:5985/_up   # should show {"status":"ok"}
  ```
  Set the container to auto-start with Docker: `docker update --restart unless-stopped hrms-couchdb`, and
  make **Docker Desktop launch on login** (Settings → General → "Start Docker Desktop when you sign in").
- **App won't open / DB locked** — only run ONE instance of the desktop app (PouchDB/LevelDB is single-writer).
- **Fresh machine, can't log in** — the local PouchDB is empty; seed it: `cd server && node scripts/seed-local.js`.

## Notes
- **Environment isolation:** HRMS uses PORT **8100** (the clinic app uses 8000) and `hrms_`-prefixed DBs, so
  both can coexist. Do **not** modify the sibling `Imran clinic POS/` project.
- **Open business rules** to confirm with staff (doctor selection, emergency fee, lab receipt granularity,
  health-card exemption, accountant powers) — see `PRD.md §9`.
