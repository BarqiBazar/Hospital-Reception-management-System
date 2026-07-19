# UX Flow & Role Workspaces — the consistent-experience plan

> The problem: screens/flows differed per feature and roles landed on scattered pages. This is the
> single pattern every role now follows, plus the automation rules. Reference implementation:
> `interface/src/features/workspace/` + role-aware `pages/Home.jsx`.

## The one pattern (every role, every landing)
A role's **workspace is the landing page (`/`)** and has three stacked bands:

1. **Primary actions (top)** — 3–4 big action cards = the role's core job. One click starts the task.
2. **Working table (middle)** — the role's live list (e.g. *today's collections*), with a `＋ New` button.
3. **Today at a glance (bottom)** — stat tiles + a small chart (chart.js via PrimeReact `Chart`).

Everything else (management screens, reports) is reachable from the navbar, but the **daily job lives on
one screen**. Consistent building blocks: action-card grid, PrimeReact `DataTable`, stat tiles, `Chart`.

## Automation rules (the "hand over the receipt and it goes back" feel)
- **Complete → return to list.** After a create/collect action + print, a **Done** button returns to the
  workspace and the table refreshes. (Implemented on Fee Collection; rolling out to Lab/Health/Appointments.)
- **New → same flow, same place.** The `＋ New` button and the top action open the *same* create flow.
- **Sensible defaults.** Today's date, current user, receptionist's OPD (department) preselected.
- **One toast, no dead ends.** Every action ends in a toast + a clear next step (Print / New / Done).

## Per-role workspace

| Role | Primary actions (top) | Working table (middle) | Dashboard (bottom) |
|------|----------------------|------------------------|--------------------|
| **Receptionist** | OPD Fee · Lab · Health Card · Register Patient | **Today's Collections (mine)** — token, patient, category, amount, method, time | Today's visits / cash / health-card + **bar chart by category** |
| **Accountant** | Cash Reconciliation · Revenue Dashboard · Transactions | Today's cash **by receptionist** | Revenue split tiles + chart by receptionist |
| **Medical Superintendent** | OPDs · Doctors · Fees & Tests · Revenue Dashboard | Today's revenue **by OPD** | Revenue tiles + chart by OPD |
| **Super Admin** | Manage Staff · System Admin · Hospital Settings · Revenue Dashboard | Today's revenue by OPD | Same overview + system tools |

Reception uses the full `ReceptionistWorkspace`; the other three use the shared `OverviewWorkspace`
(same layout, different actions + chart `dimension`). All read the Phase-10 `GET /reports/fees` endpoint.

## Navigation header (flat + consolidated)
The navbar was deeply nested (Clinic Operations ▸ Add/View…, Hospital Configuration ▸ …, etc.). Now it's a
**flat, role-aware bar** with related screens consolidated into single **tabbed pages**:
- **Collections** (`/collections`) — one page, tabs **OPD Fee · Laboratory · Health Card** (each tab shown
  only if permitted). Replaces 3 nav items / pages.
- **Configuration** (`/configuration`) — one page, tabs **OPDs · Categories · Lab Tests · Locations ·
  Doctors** (permission-gated). Replaces ~5 nav items / pages.
- Top level is now mostly **direct links**: Home · Collections · Patients · Appointments · Configuration ·
  **Reports** (the only small dropdown) · Finance · Staff · System — each shown only for roles that have it.
  Receptionist sees just: **Home · Collections · Patients · Appointments** (zero dropdowns).
- The old per-entity create/list routes still exist (used by the tables' New buttons + workspace actions);
  the navbar simply points at the consolidated pages.

## Flow fixes shipped with this plan
- **Route-guard unified (critical):** `components/guard/AuthLayout.jsx` was holding a *stale hardcoded*
  permission map (old pharmacy routes) that blocked staff from every new HRMS screen. It now uses the single
  shared `conf/routePermissions.js` — so guard, navbar and login redirect finally agree.
- **Everyone lands on their workspace:** all roles get `dashboard.view`, so `/` is the default route and
  renders the role workspace (via role-aware `Home.jsx`).
- **Fee Collection auto-returns** to the workspace via **Done**; the A4 OPD slip + thermal receipt both print
  from the success step.

## Rollout checklist (remaining, consistent order)
1. ✅ Reception workspace (reference) + Overview workspace (accountant/MS/super-admin).
2. ✅ **Done → back to list** on Fee Collection, Lab, and Health Card.
3. ✅ **Appointment list + book + auto-return:** list page has a **Book Appointment** button; the booking
   page returns to `/appointments` on success (+ a "Back to list" link). (The OPD *visit* = fee collection
   already follows this via the reception workspace.)
4. ✅ Consistent **table toolbar** — shared `components/ListToolbar.jsx` (title + count + search + **New**
   button, optional `extra` slot) applied to OPDs, Visit Categories, Lab Tests, Locations, Doctors; each
   table now has a friendly **empty state**. Every list screen looks + behaves the same.
5. ✅ **Backend role-gating hardening** — Super-Admin-only enforced server-side for **staff management**
   (create/edit/delete) and **hospital settings** writes (403 for staff); system routes already gated.
   Verified: receptionist → 403, Super Admin → 200. Entity CRUD (OPDs/categories/tests/etc.) stays
   UI-permission-gated per the inherited design (MS owns those).
6. ✅ Reception polish: **recent-patient quick-pick chips** in Fee Collection, **loading skeletons** on the
   workspace tiles/chart, and a **keyboard shortcut** ("N" = new collection, with an on-screen hint).
7. ✅ **Create → back to list** on ALL config create pages (OPD, category, lab test, location, doctor,
   patient) + a consistent "← Back to list" header link. Every create screen now returns to its list on save.
