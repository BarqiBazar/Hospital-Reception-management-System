# Gaps, Productivity & Efficiency Enhancements

> Where HRMS can be **better, faster, and more efficient** than the inherited clinic system.
> This is an opportunity backlog — items are tagged **[Must]**, **[High]**, **[Nice]** and mapped to a phase.
> Reception staff work fast at a busy desk: every saved click and every avoided wait is real value.

---

## 1. Gaps in the current (inherited) system to fix

| Gap | Why it hurts | Fix | Tag |
|-----|-------------|-----|-----|
| Fetch-all-then-filter-in-JS | Slows down as records grow (tens of thousands) | Query CouchDB views with `startkey/endkey/limit`, paginate in DB | **[Must]** |
| Auth self-HTTP validation + `res` shadow bug | Extra round-trip per request; latent bug | Verify JWT locally in middleware; remove self-call | **[High]** |
| No cross-desk conflict / numbering convention | Two desks can collide on receipt/token numbers | Central server-side sequence for receipt & token numbers | **[Must]** |
| No real-time update between desks | A desk may show stale appointment/queue state | Configure continuous sync + light polling/refresh on key screens | **[High]** |
| Basic reporting only | Admin can't see live operational picture | Dashboard with live daily figures (Phase 7) | **[High]** |

---

## 2. Reception productivity (make the receptionist fast)

- **[Must] One-screen flow:** Register → Book → Record fee → Print in a single guided panel, minimal clicks.
- **[Must] Instant patient search by phone** (debounced autocomplete) — the primary lookup at a desk.
- **[Must] Duplicate-patient detection** on registration (match phone / CNIC) to avoid double records.
- **[Must] Auto-fill fee** the moment a doctor is selected (doctorFee + hospitalFee → total).
- **[High] Token / queue number** auto-generated per doctor per day, shown on the receipt and a queue view.
- **[High] Quick walk-in** appointment (skip full booking form; today + now defaults).
- **[High] Receipt reprint** for an existing fee record (patients lose slips).
- **[High] Sensible defaults** everywhere: today's date, current desk/receptionist, last-used doctor.
- **[Nice] Keyboard shortcuts** for the core actions (new patient, search, save, print).
- **[Nice] Recent patients** list for fast re-selection.
- **[Nice] Patient card barcode/QR** (jsbarcode is already a dependency) for instant re-lookup.

---

## 3. Admin effectiveness

- **[High] Live dashboard:** today's revenue (by payment method), appointments booked, per-receptionist counts.
- **[High] Doctor schedule view:** who is available when — prevents booking outside a doctor's hours.
- **[High] Daily closing / cash summary** per receptionist per shift (reconcile cash vs. digital).
- **[Nice] Bulk patient import** (CSV via papaparse — already a dependency).
- **[Nice] Report export** to CSV/PDF (json2csv + pdfkit already present).
- **[Nice] Audit trail** surfaced from existing `createdBy` / `collectedBy` / `completedBy` snapshots.

---

## 4. Efficiency / technical improvements (apply to NEW code)

- **[Must] DB-side pagination** via CouchDB map views for all list screens.
- **[Must] Server-side numbering** (receipts, tokens) to stay collision-free across desks.
- **[High] Local JWT verification** (drop the per-request self-HTTP call).
- **[High] Debounced search** inputs to avoid query storms.
- **[Nice] Cache doctor/fee/settings config** on the client (changes rarely).
- **[Nice] Optimistic UI** on save/print so the desk never feels blocked.

---

## 5. Suggested prioritization
1. **Fold [Must] items into their natural phases** — pagination + numbering into Phases 4–5, dedupe + fee auto-fill into Phase 5, local JWT into Phase 2.
2. **Ship the [High] reception + admin wins next** (one-screen flow, instant search, token/queue, dashboard, daily closing) — these are what a hospital actually *feels* as "this is better than paper."
3. **[Nice] items are a Phase 9 polish backlog** — do them once the core flow is solid.

> Rule of thumb: optimize the **reception desk's speed** first (that's the high-volume, high-stress surface),
> then **admin visibility** (revenue + staff tracking), then polish.
