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
3. **Environment isolation (Phase 2 — done):** HRMS now runs isolated from the clinic —
   `PORT=8100` (clinic uses 8000); local PouchDB path is `hospital-reception-management-system`;
   remote CouchDB databases are namespaced with the `hrms_` prefix (`DB_PREFIX` in `server/db/config.js`
   and `server/couch.js`); logs + Electron store paths renamed off `clinic-management-system`.
   The `COUCH_DB_URI` still points at the shared testing CouchDB, but the prefix keeps the data separate.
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
