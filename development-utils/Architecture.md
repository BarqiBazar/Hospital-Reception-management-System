# Architecture — HRMS

> App flow, technical stack, and folder structure. Inherited from the clinic app; see `DEVELOPER_GUIDE.md`.

## Technical stack
| Layer | Technology |
|-------|-----------|
| Desktop shell | Electron 32 (`main.js`, `preload.js`, `logger.js`) |
| Frontend | React 18 + Vite, **PrimeReact 10** (`lara-light-blue` theme), TailwindCSS, primeicons, **Overpass** font |
| Routing | react-router-dom `createHashRouter` (hash routing — required under Electron `file://`) |
| Backend | Node.js + Express (route → controller pattern) |
| Database | PouchDB (local, per machine) syncing to CouchDB (server) |
| Auth | JWT (Bearer token), validated in Express middleware |
| Printing | `electron-pos-printer` (thermal receipts) |

## Network topology (LAN)
```
        Admin machine (static IP)
   ┌─────────────────────────────────┐
   │ Electron + Express + CouchDB     │  ← server + admin UI
   └─────────────────────────────────┘
             ▲            ▲
      LAN    │            │   LAN
   ┌─────────┴──┐   ┌─────┴──────┐
   │ Reception 1│   │ Reception N│      ← client UI, enter server IP at login
   └────────────┘   └────────────┘
```

## Data flow
```
React feature (api/ via apiClient/axios)
   → Express route (server/routes)
   → controller (server/controllers)   [JWT + permission checked in middleware]
   → PouchDB (server/db)  ⇄  CouchDB sync
```
- Every query is **scoped by a key**: `key = req.user.role === "admin" ? req.user._id : req.user.adminId`.
- PouchDB queries go through **design docs** (`server/designDocs`) — add/update a design doc when adding a query.
- The app **denormalizes snapshots** where it already does (e.g. patient object embedded into an appointment).

## Folder structure
```
hospital-reception-management-desktop/
├── main.js / preload.js / logger.js   # Electron
├── assets/  installers/  loading.html
├── docs/                              # PRD, Architecture, Rules, Phases, Design (+ Memory later)
├── server/
│   ├── routes/         # API route definitions
│   ├── controllers/    # request logic
│   ├── db/             # PouchDB config + CouchDB sync
│   ├── designDocs/     # PouchDB query views
│   ├── middlewares/    # auth.js, validation.js
│   ├── utils/          # helpers, logger
│   └── couch.js        # list of CouchDB databases to create
└── interface/ (React + Vite)
    └── src/
        ├── features/   # per-domain: api/ + components/ + hooks/
        ├── pages/      # routed pages
        ├── components/ # shared UI (Navbar, guards, layout)
        ├── context/ providers/ hooks/ utils/ conf/
        ├── App.jsx  Layout.jsx  main.jsx
```

## Feature pattern (every feature is identical)
```
features/<name>/
├── api/          # calls backend via @/utils/api/apiClient
├── components/   # Form (create+edit), DataTable, Edit/Delete dialogs
└── hooks/        # hooks that call the api services
```

## Databases (target state after HRMS strip)
**Keep:** `staff`, `admin`, `appointments` (→ OPD *visits*), `patients`, `patients_id`, `settings`,
`expenses`, `expensecategories`, `doctor`, `transactions`, `transactions_ref`.
**Add (government-hospital model):** `opds` (departments), `visitcategories` (General/Emergency/Health
Card + flat fee), `labtests` (test catalog + price), `locations` (District→Tehsil→UC→Village reference).
**Drop:** `categories`, `products`, `stock`, `stockHistory`, `distributors`, `procedures`, `disease`.

## Auth & permissions
- **Four roles:** `super_admin` (IT/Logicexer — system-level, above hospital scope), `admin` (MS),
  `accountant`, and `staff` (receptionist, scoped to one OPD/department). See `PRD.md §3`.
  *(Implementation choice to settle in Phase 9: model accountant/receptionist as `staff` variants
  distinguished by their permission map + department, with `admin`/`super_admin` as distinct roles.)*
- JWT carries the user's **role + permissions map** (and, for a receptionist, their `department`);
  validated in `middlewares/auth.js`.
- Checked on both ends: backend (`req.user.permissions?.<module>?.<action>`) and frontend
  (`hasPermission(permissions, module, action)` in `interface/src/utils/permissions.js`).
- Multi-tenant scoping stays `key = role === "admin" ? user._id : user.adminId`; `super_admin` is a
  system account above per-hospital scoping (revisit in Phase 9/11).
