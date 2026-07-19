# Architecture Review

> Honest assessment of the inherited (clinic) architecture for the HRMS scope.
> Verdict: **good enough — build on it as-is**, with a few disciplines applied to new code.

## Fit for the HRMS scope
The architecture is arguably a **better fit for HRMS than for the clinic**, because HRMS *removes*
the hardest parts (pharmacy, stock, POS, doctor-driven sales). Anything that survived the clinic
comfortably handles reception + appointments + fee records.

### Strengths (keep leaning on these)
- **Offline-first (PouchDB → CouchDB sync)** — registration and fee recording keep working through
  LAN/machine hiccups and reconcile later. The single biggest reason this stack fits a hospital reception.
- **Desktop + local thermal printing + LAN with one server** — matches how a private hospital runs;
  no cloud dependency.
- **Reuse of proven parts** — auth, permission engine, reporting scaffolding, receipt printing already exist.
- **Scope is subtractive** — less complexity than the clinic, not more.

## Risks (know these before they bite)

| Risk | Severity | Detail |
|------|----------|--------|
| **Fetch-all-then-filter-in-JS** | Medium–High (later) | `server/controllers/appointment.controller.js` loads *every* appointment for the hospital, then sorts/filters/paginates in memory. Fine at hundreds; sluggish at tens of thousands. |
| **Auth self-HTTP validation** | Medium | `middlewares/auth.js` makes an `axios.get` to `/validate` on every protected request, plus a variable-shadow bug (`const res` overwrites the Express `res`). Adds latency + fragility per request. |
| **CouchDB is not an analytics DB** | Low–Medium | Reporting works via map/reduce views or in-memory aggregation — fine for the listed reports, awkward if reports grow complex. |
| **Eventual-consistency conflicts** | Low–Medium | Concurrent edits across desks create CouchDB revision conflicts; receipt/token numbering can collide without a convention. |

## Recommendations (cheap, high-value — apply to NEW code)
1. **Query by index, paginate in the database.** For new HRMS list screens (patients, appointments,
   fee records), use CouchDB views with `startkey/endkey/limit` instead of copying the fetch-all pattern.
   *(Highest-value discipline.)*
2. **Fix the auth double-hop.** Verify the JWT locally in the middleware; drop the self-HTTP call and
   fix the `res` shadow. Removes a per-request round trip and a latent bug.
3. **Define a conflict / numbering convention early** — how receipt numbers (and any token numbers) are
   generated across multiple desks so two receptionists can't collide.

## Where it would STOP being good enough
- Multi-branch hospital **chain** (the single-`adminId`-per-hospital model constrains this).
- **Heavy real-time analytics** or **thousands of concurrent users**.

These are a different, much larger product than the described HRMS — reconsider parts of the stack only
if the ambition moves there. For a single private hospital doing reception work: **green light.**
