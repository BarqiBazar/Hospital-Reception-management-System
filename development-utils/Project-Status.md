# Project Status

> Current state of the HRMS project: layout, origin, setup, and what's done vs. pending.
> Update this as phases complete.

## Product folder layout
```
e:\SoftwareHouseProjects\Clinic POS\
├── Hospital Management System\              ← this product
│   ├── hospital-reception-management-desktop         (server/admin app — this repo, has development-utils/)
│   └── hospital-reception-management-desktop-client  (reception desk client)
└── Imran clinic POS\                        ← original clinic product (do NOT modify)
    ├── clinic-management-desktop
    └── clinic-management-desktop-client
```

## Origin
- **Desktop** forked from `clinic-management-desktop` (Clinic Management System **v2.4.2**) → reset to v1.0.0.
- **Client** forked from `clinic-management-desktop-client` (v2.5.0) → reset to v1.0.0.
- Both rebranded (name, appId, productName, shortcut). Pharmacy/inventory/POS **not yet removed** (Phase 1).

## Git
- Desktop repo commits: fork baseline → identity rebrand → docs → (dev-utils reorg).
- Client repo: single fork+rebrand commit.
- Fresh histories (old clinic `.git` was excluded from the forks).

## Setup (to run)
1. `npm install` in three places for the desktop: root, `interface/`, `server/`. Client: root + `interface/`.
2. Create/adjust `server/.env` (desktop).
3. **Environment isolation (Phase 2 — done):** HRMS runs isolated from the clinic —
   `PORT=8100` (clinic uses 8000); local PouchDB path is `hospital-reception-management-system`;
   remote CouchDB databases are namespaced with the `hrms_` prefix (`DB_PREFIX` in `server/db/config.js`);
   logs + Electron store paths renamed off `clinic-management-system`.
   Sync target is per-environment (`HMS_ENV` + `COUCH_DB_URI_TEST` / `COUCH_DB_URI_PROD` in `server/.env`,
   or the in-app selector); the `hrms_` prefix keeps HRMS data separate on a shared CouchDB.
4. Start the server, then `npm run build-interface` and `npm run start` from the desktop root.
   Verified: server boots standalone on `http://localhost:8100` (401 on protected routes = auth live).

## Status by phase (see Phases.md for detail)
| Phase | Status |
|-------|--------|
| 0 — Fork & rebrand (desktop + client) | ✅ done |
| 1 — Strip pharmacy/inventory | ✅ done (surgical) |
| 2 — Environment isolation | ✅ done |
| 3 — OPDs, categories & fee config (Admin/MS) | ✅ done (build + app-assembly verified) |
| 4 — Location hierarchy & patient registration | ✅ done (build + app-assembly verified) |
| 5 — OPD visit rewire & receipt/token numbering | ✅ done (build + app-assembly verified) |
| 6 — Fee collection: General & Emergency OPD | ✅ done (build + app-assembly verified; app relaunched) |
| 7 — Laboratory flow | ✅ done (build + app-assembly verified; app relaunched) |
| 8 — Health Card flow | ✅ done (build + app-assembly verified; app relaunched) |
| 9 — Roles & permissions (4 roles) | ✅ done — framework (super-admin login + hard OPD isolation deferred) |
| 10 — Reporting & accountant reconciliation | ✅ done (reporting + reconciliation + CSV export) |
| 10b — Pharmacy plumbing cleanup | ⬜ carved out (non-user-facing hygiene) |
| 11 — System administration (Super Admin) | ✅ done (backup/restore + server config + system info) |
| 12 — Branding & packaging | 🔄 hospital branding done; installer build pending an icon asset |
| 13 — Hospital documents: A4 OPD slip | ✅ done |
| 14 — 4-role finalization + hospital identity from config + Docker CouchDB + AJK seed | ✅ done |

> **Re-planned (2026-07-17):** phases 3+ were restructured from the original private-clinic plan to the
> government district-hospital model (4 roles, OPD categories, lab, health card, location hierarchy).
> See `Phases.md` and `PRD.md`.

## Since Phase 14 — hardening & polish (2026-07-22)
All built, deployed and app-assembly verified. (Root `README.md` mirrors this current state.)
- **Environments (Local / Test / Production)** chosen in-app (System → Server & Sync) or `HMS_ENV`; each
  uses a **separate local data folder** (`databases/<env>/`); legacy flat data auto-migrated to `test/`.
  In-app selector shows target health, can **copy Production → Test**, and **reset local DB** — all behind
  a **danger-zone passkey** (`khurrum@1234`, changeable). Switching env relaunches the app.
- **First-boot bootstrap** seeds base accounts + setup on any fresh install (Super Admin, MS, accountant,
  4 reception desks incl. **Laboratory**), 11 specialist types + fees, 16 lab tests + prices, OPD desks
  (idempotent `ensureOpdDesks` adds a missing Laboratory desk on older installs).
- **Live CouchDB sync tracker** + merged **Server & Sync** tab; **automatic local backup removed**
  (on-demand Download + Restore only).
- **Reports** redesigned on a shared **ReportShell** (filters left / report right, report hidden-by-default
  toggle) + shared **ReportSheet** (logos + government-form frame): **Financial Report**
  (Daily/Monthly/Yearly/Custom), **Emergency Report** (patient search + outcome/level filters), **Daily
  Closing**. Legacy pharmacy-shaped **Sale Summary retired** from nav.
- **Dashboards** enhanced (MS / Super Admin share the detailed workspace; Super Admin adds user-activity
  graphs; Accountant home has trend + payment-mix + by-desk/by-user breakdowns). Free desks (Emergency = 0)
  show visit counts. Breakdowns use a report-side **`byDesk`** grouping (by category code) — accurate for
  every desk incl. Laboratory.
- **Live cross-desk refresh** via **SSE** (`GET /events` + `broadcast(topic)` + `useLiveRefresh`).
- **Login lockout hardened:** server host never locked; 8 attempts; then admin-passkey unlock or wait timer.
- **Go-Live checklist** (`System → Go-Live`, `GET /system/readiness`) — live checks of default passwords,
  passkey, environment, sync reachability, hospital identity + manual reminders.
- **Windows installers** built (unsigned NSIS).

## Production readiness
Use **System → Go-Live Checklist** for the live status. Before go-live:
- **Rotate all default credentials** (accounts + `khurrum@1234` passkey).
- **Switch the production server to `production`** and start from a **clean install** (don't carry test data).
- Operational: real staff accounts, static server IP + firewall port 8100, printers, hospital identity/fees,
  a backup routine, and back up the server app-data (`jwt.secret`, `env.json`, `admin.json` — not synced).

### Production CouchDB sync — deferred (works for now, manage later)
- **Test** couch (VPS `156.67.221.183:5986`) is active and syncing.
- **Production** couch (`hms-couchdb-prod` on `…:5987`) is **healthy and reachable locally** (container up,
  ufw/iptables ALLOW 5987) but **blocked externally by BarqiBazar's network firewall** — verified every VPS
  port is open externally *except* 5987 (they opened 5986 but not 5987). **Fix = BarqiBazar opens inbound
  5987** (only they can); the VPS needs no change. Ports 80/443/81 are taken by another project's Nginx
  Proxy Manager — do not touch. **Decision: leave production on local-only for now**; when 5987 is opened,
  switch the prod server to `production` and it syncs immediately. **Security to-do before real patient data:**
  put CouchDB behind **TLS** (NPM subdomain + Let's Encrypt) — current sync is plain HTTP.
- JWT: not a gap — `security.ensureJwtSecret()` auto-generates a unique strong secret per install.

### Phase 1 notes (surgical strip)
The inventory **UI surface is fully removed** (features, pages, navbar groups, POS button, routes,
permission lists). The **backend was stripped only where nothing kept depends on it** — deleted:
`category/product/distributor/stock/procedure/disease` controllers+routes, `stockHistory` route, and the
`categories/distributors/procedures/disease` DBs + design docs.
**Left as dead-code plumbing (removed later):** `transaction`, `refund`, `stockHistory` controllers and the
`products/stock/stockHistory/refund/refundRef` DBs + design docs — because the not-yet-rewritten
`transaction`/`appointment`/`reports` controllers still query them. Phase 4 removes appointment's stock
coupling; **Phase 5 rewrites `transaction.controller` fee-only and drops the remaining plumbing DBs/design docs.**
Also dead now (unused hook methods calling still-live endpoints): `useTransaction.createPendingTransaction`,
`useReports.getDailyInventoryLedger`/`exportDailyInventoryLedger`. Dashboard `Home.jsx` was replaced with a
reception placeholder (real dashboard = Phase 7).

## Key decisions locked
- **Government district-hospital OPD & revenue system** (ref: DHQ Bagh AJK), not a private clinic.
- **Four roles:** **Super Admin** (IT/Logicexer), **Admin/MS** (single), **Accountant**, **Receptionist**
  (multiple, one per OPD). No doctor login; doctor is admin-managed data.
  *(Supersedes the earlier "two roles only" decision.)*
- **Categorized billing:** General OPD · Emergency OPD · Laboratory · Health Card.
- Fee collection is **record-only** (no payment gateway). Methods: `cash | bank_transfer | digital_wallet
  | health_card`; status `paid | unpaid | partial | health_card`. **Fee is category-driven:** flat OPD
  fee (General/Emergency), sum of test prices (Lab), or program-paid (Health Card) — not per-doctor.
- Location is a **District→Tehsil→Union Council→Village** hierarchy, not free text.
- Pharmacy / inventory / POS **removed** from this variant.
- Build approach: **fork** (this folder), kept subset-driven so a future shared-core merge stays cheap.
- **Open business rules** (doctors, emergency fee, lab receipt granularity, health-card exemption,
  accountant powers) are still to confirm — see `PRD.md §9`.
