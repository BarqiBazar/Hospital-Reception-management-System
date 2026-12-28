# Rules — boundaries for development / AI

> Guardrails so changes stay consistent with the existing codebase and the HRMS scope.

## Stack — use / avoid
- **Use the existing stack only:** React 18, PrimeReact, TailwindCSS, primeicons, Express, PouchDB/CouchDB, axios (`apiClient`).
- **Do NOT introduce:** new UI kits (MUI, AntD, Bootstrap), state libraries (Redux, Zustand), ORMs, TypeScript, or any payment/gateway SDK.
- Match existing file patterns and naming before inventing new ones.

## Do
- Follow the feature folder pattern: `api/` + `components/` + `hooks/`.
- Scope **every** DB query by the admin key: `key = role === "admin" ? user._id : user.adminId`.
- Reuse shared pieces: `apiClient`, `hasPermission`, existing PrimeReact components, shared Form/DataTable/Dialog.
- When adding a new PouchDB query, add/update the matching **design doc** in `server/designDocs`.
- Keep JWT auth + permission checks on every backend route.
- Use `uuid` for `_id`; store dates as ISO strings.

## Don't
- **No pharmacy / inventory / stock / product / distributor / POS code** — that subsystem is removed. Do not re-add it.
- **No in-app payment processing / gateway** — fee collection is **record-only**.
- **No doctor login role** — the doctor is data managed by the admin.
- Don't break `adminId` scoping (multi-tenant isolation between hospitals).
- Don't hardcode secrets — read from `server/.env`.
- Don't modify the sibling `clinic-management-desktop` project — HRMS is a separate fork.

## Error handling
- **Backend controllers:** wrap in `try/catch`, log via `server/utils/logger`, return a proper HTTP status with `{ message }` JSON. Validate inputs via `middlewares/validation.js` before any write.
- **Frontend:** surface errors through the existing Toast pattern; keep `ErrorBoundary` for render-time errors.
- Never swallow errors silently; a failed write must inform the user.

## Roles
- **Four roles:** `super_admin` (IT/Logicexer), `admin` (MS), `accountant`, `staff` (receptionist).
  See `PRD.md §3` and `Architecture.md`. The old "two roles only" assumption is superseded.
- A **receptionist is scoped to one OPD/department** — enforce it in queries and permission checks.
- **No doctor login** — the doctor is data managed by the admin (name, OPD, specialty, schedule).

## Data conventions
- **Fee is category-driven, not per-doctor:** General/Emergency OPD = flat configured fee;
  Laboratory = sum of selected test prices; Health Card = program-paid (non-cash). Reception selects
  configured values but must never edit fees/test prices.
- Payment method is an enum: `cash | bank_transfer | digital_wallet | health_card`.
- Payment status is an enum: `paid | unpaid | partial | health_card`.
- **Laboratory balances:** `paidAmount` and `fee.collected` are money received at billing and are never changed afterwards. Later money goes into `collections[]` and every report counts it on the day received. Read balances through `utils/paymentSummary` / `utils/balance` (the stored `paymentStatus: "partial"` can also mean "card share plus cash share").
- Denormalize snapshots the way the app already does (e.g. patient/doctor/category/test objects embedded
  into a visit) so historical records stay accurate even if config changes later.
- Location is structured: `district → tehsil → unionCouncil → village` (not a free-text field).

## Environment / run
- HRMS **must** use a different `PORT` and a different CouchDB URI / database set than the clinic app, or the two apps will collide and share data.
- Three `npm install`s are required: root, `interface/`, `server/`.
