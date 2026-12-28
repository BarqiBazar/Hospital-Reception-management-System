# Pharmacy Module — Architecture & Implementation Plan (DRAFT — Phase 1: Planning)

Status: **decisions settled through discussion below; awaiting final go-ahead to implement.**
Nothing in this plan has been implemented yet.

---

## 1. What was analyzed

### 1.1 Reference system — `Pharmacy_Management_System` (sibling repo)
Two Electron apps, same shape as HRMS itself:
- `pharmacy-management-desktop` — the **server**: Electron + React/Vite/PrimeReact/Tailwind UI,
  Express 4 + PouchDB backend (`server/`), optional CouchDB sync.
- `pharmacy-management-desktop-client` — a **thin UI-only client** that points at the server's
  static LAN IP. Identical pattern to how `hospital-reception-management-desktop-client` relates
  to the HRMS server today.

Its own `DEVELOPER_GUIDE.md` calls it the **"Clinic Management System"** and describes three
physical stations: Doctor's system (server/admin), Reception (appointments), Medical Store (POS).
This confirms it: **this is the direct ancestor HRMS was forked from**, with the clinic/doctor/
pharmacy layer still intact.

Domain model (PouchDB + design-doc views, multi-tenant via `adminId`, exactly like HRMS):

| Entity | Key fields | Notes |
|---|---|---|
| `products` | name, formula (generic/salt), company, packing, doses, strength, dosageForm, scheduleFlag (Rx required), barcode, shelfNumber, embedded `category` | Catalogue only, no price |
| `stock` | batchNumber, expiryDate, regularStock/bonusStock/subQuantity → totalStock/totalPacking, purchasePrice, retailPrice, tradePrice, stockWarning, barcode/qrCode, embedded `product` + `distributor` | **Batch-level** inventory; pack vs loose-unit math (`totalPacking = packing × totalStock`) |
| `distributors` | title, phone, `ledger[]` (per-invoice: amount, payments) | Supplier purchase ledger |
| `transactions` (POS sale) | patient_id (or `"walk-in"`), items[] (stock_id, batchNumber, unitType: product\|subUnit, qty), subTotal/discount/fee/serviceFee/grandTotal, paidAmount/change, `amountDue` + `paymentStatus` (khata/credit for registered patients), status (pending/paid/delete/refund) | **Server re-validates every total** (`saleRules.js`) — client price is never trusted |
| `stockHistory` | append-only audit of every stock mutation (create/update/sale/bulk/delete) with before/after snapshot | |
| `refund` | per-item refund, reverses stock + recomputes profit | |
| `expenses`/`expensecategory` | pharmacy running costs | |
| `patients`, `appointments`, `doctors`, `procedures`, `diseases`, `staff`, `settings` | shared clinic data (**HRMS already owns its own `patients`, `staff`, `settings` — these must NOT be duplicated**) |

Key business logic worth reusing as-is:
- `utils/saleRules.js` — server-authoritative total/discount/payment validation (mirrors HRMS's own
  `feeEngine.js` philosophy: **never trust the client's number**).
- Stock valuation, expiry (expired / ≤30d / ≤90d buckets with write-off value), fast/slow movers —
  reusable report designs (profit/revenue parts apply to private mode only, see §3).
- Pack vs. loose-unit selling (a strip of 10 vs. 1 tablet) is handled consistently everywhere
  (stock, sale, refund, reports) — this is the most intricate part of the domain and is already
  correct; it should be ported, not redesigned.
- **Not ported:** anonymous walk-in sales, CSV bulk import (inventory starts empty, hand-entered —
  see §6 decisions).

### 1.2 Target system — HRMS (this repo)
- One **Server PC** (Express + PouchDB, `hospital-reception-management-desktop`) is the only
  database; every other station is a **thin client app** pointed at its LAN IP — the reception
  client, and (newest) `hospital-laboratory-desktop`, which has **no server directory at all**.
- `settings.hospitalType` (`"government"` | `"private"`) is already the hospital-wide switch that
  drives money logic server-side, exactly the shape needed for Pharmacy:
  `server/utils/feeEngine.js` computes OPD/specialist/lab fees from it — **free-vs-priced is a
  solved, established pattern in this codebase**, not a new concept to invent.
- The **Laboratory Module (LM)** is the precedent for bolting a large subsystem onto this server
  without disturbing it: self-contained folder `server/lm/`, own database (`labtests`, retired HMS
  db reused rather than touching `patients`/`transactions`), own `lms:`-prefixed document ids, a
  hard rule to **never reuse HMS field names** (`admin`, `adminId`, `createdBy`, `createdAt`,
  `category`, ...), its own permission flags enforced both client-side (`routePermissions.js`) and
  server-side (`requirePermission`), its own backup/restore cycle, its own append-only audit trail,
  and — for this module's cost-price rule — **the exact precedent for hiding money from an
  operational role**: the Laboratory Technician's views never carry a price; only the Super Admin
  sees/sets prices in Hospital Setup, enforced by `lmStore` refusing to persist any price-like
  field. Pharmacy's purchase-price rule (§3, §4) follows this same mechanism.
- The **Ambulance module** is a lighter precedent: plain `controllers/` + `routes/` added straight
  into the main server, no isolated subsystem. Good reference for a small module; not the right
  shape for something as large as Pharmacy.
- **Hard governing rule found in `hospital-reception-management-desktop/CLAUDE.md`:**
  *"No pharmacy / inventory / stock / POS — that subsystem is being removed; never re-add it."*
  This documents the original fork decision (§1.1). **Decided:** this line will be rewritten once
  implementation starts, to describe the Pharmacy module and point at this plan instead of
  forbidding it.

---

## 2. Architecture decision

**Pharmacy is a module of the existing HRMS server (LM pattern), not a second server.**

| | Why |
|---|---|
| New subsystem folder `server/pharmacy/` | Mirrors `server/lm/` — isolated store, own namespacing, own audit/backup, easy to reason about and to remove cleanly if ever needed |
| Lives in the **same PouchDB/CouchDB** as HRMS, in its **own database** (`pharmacy`, prefixed `hrms_pharmacy` on CouchDB sync) | Keeps the "one Server PC holds all data" guarantee; avoids a second sync target, a second backup target, a second point of failure |
| Document ids prefixed `pm:` (e.g. `pm:product:<uuid>`, `pm:stock:<uuid>`, `pm:sale:<uuid>`), `type` prefixed `pm_...`, **never** reusing HMS field names (`admin`, `adminId`, `createdBy`, `category`, `customer`) | Same discipline as LM — guarantees no HMS view or report ever silently absorbs pharmacy documents, and no pharmacy view absorbs HMS ones |
| Reuses HMS's existing `dbPatients` (read-only) for patient search/selection at the pharmacy counter | Every pharmacy transaction is tied to a **real HRMS patient `_id`** found by ID or name search — no duplicate patient record, no walk-in sentinel (see §3) |
| Reuses HMS's existing `dbSettings` (read-only) for `hospitalType` | Single source of truth, exactly like `feeEngine.js` already does for OPD/lab fees |
| New Electron app `hospital-pharmacy-desktop` — **UI only, no server**, same shape as `hospital-laboratory-desktop` | Matches: *"Pharmacy client is a build and operate from another system and connect with the server... installed in a pharmacy."* Runs on a PC physically at the pharmacy counter, over the hospital LAN, authenticating through the same HMS login (new `staffRole: "pharmacist"`) |
| New permission flags `pharmacy.*` (see §4) | Same enforcement model as every other module (OPD desks, LM, Ambulance) |
| Its own backup/restore cycle (`server/pharmacy/backup/`, data folder `pharmacy/` next to `lms/` inside the HMS backup folder) | Pharmacy carries dispensing records with legal/audit weight; it needs the same integrity guarantee LM already has |

### Why not give Pharmacy its own server (like the reference app already has)?
A second server would mean a second machine with its own database the rest of HRMS cannot see —
no shared patient records, no shared `hospitalType`, two LAN addresses, two backup routines, two
points of failure — and it would contradict the stated goal of a "separate **client**" that
"**connect[s] with the server**." The HRMS server is the only server, same as Laboratory and
Ambulance already demonstrate.

---

## 3. Government (free) vs Private (priced) — the core flexibility requirement

One switch, decided server-side from `settings.hospitalType`, same mechanism `feeEngine.js`
already uses for every other fee in this system. **Nothing on the client is ever trusted for
money.**

| Capability | Government hospital | Private hospital |
|---|---|---|
| Product catalogue, categories, distributors, batch-level stock (qty, batch no., expiry) | **Identical** — a government hospital still receives donated/budgeted drug stock and must account for every unit issued | **Identical** |
| Who enters catalogue/stock | **Pharmacist** (§4) — category, product, distributor (basic info), batch number, expiry date, quantities received | Same |
| Sale/retail price per medicine | **Field is not shown / not required** on the Add Medicine/Stock form — a government dispense never charges anyone, so there is nothing to price | **Mandatory field on the same Add Medicine/Stock form**, filled by the pharmacist at the moment they add the medicine/batch — no separate pricing step, no "awaiting pricing" gate |
| Purchase price / trade price / distributor ledger (what the hospital paid the supplier) | Entered **only by the Super Admin**, separately from the catalogue form; **never visible to the pharmacist**, in any screen, report, or history entry, at any depth | Same |
| Counter action | **"Dispense"** — find the patient (search by ID or name; no walk-ins, §6), pick medicines from stock, confirm quantities; stock is deducted; **no money field exists on the record at all** | **"Sell" (POS)** — pack/loose pricing at the price the pharmacist entered when the stock was added, discount, service fee, registered-patient credit/khata, change — same shape as the reference system |
| Credit / khata ledger | **Not applicable** | Reference behaviour (FIFO payment application, outstanding balance per patient), tied to a real registered patient |
| Refund / return-to-stock | "Return to stock" only (corrects a dispensing mistake; nothing financial to reverse) | Full refund (reverses stock **and** money, recomputes profit) |
| Reports (pharmacist-visible) | Consumption: units dispensed per product/category/date, low-stock/out-of-stock, expiry | Sales by unit/count, low-stock/out-of-stock, expiry — **no purchase cost, no profit figures** |
| Reports (Super-Admin-only) | Stock valuation at cost, distributor purchase ledger | All of the above **plus** revenue, profit, discounts, outstanding credit, best-sellers by revenue |
| Server enforcement | `server/pharmacy/dispenseRules.js` — a distinct, simpler code path from "sell", not a sell-with-price-forced-to-zero hack; refuses any money field on the payload | `server/pharmacy/saleRules.js` (ported from reference `saleRules.js`); also refuses to save a batch with no retail price |

---

## 4. Roles, permissions and the price-visibility rule

Two roles touch Pharmacy, mirroring the Super Admin / Laboratory Technician split already proven
by the LM module:

### Super Admin — purchase cost & procurement only
- Sets/edits **purchasePrice, tradePrice, decreaseSalePercent, withHoldingTax** — the hospital's
  own cost data — entered separately from the catalogue form (e.g. when recording a distributor
  invoice/receipt).
- Manages the **distributor financial ledger**: invoice amount, amount paid, amount owed, payment
  history.
- Sees every pharmacy report in full, including cost/profit/valuation.
- Does **not** create products, categories, distributors, or stock batches, and does **not** set
  the sale/retail price — both are the pharmacist's job (see below).

### `staffRole: "pharmacist"` (new) — catalogue, inventory, pricing-for-sale & counter operations
- Permission `pharmacy.catalogue.manage`: create/edit categories, products, distributor contact
  records (name/phone — **not** their ledger), and stock batches — on **one combined form**:
  distributor, batch number, expiry date, quantities received, stock-warning threshold,
  barcode/QR, **and a `retailPrice` field**:
  - **Private hospital:** `retailPrice` is **required** to save the batch.
  - **Government hospital:** the field is **not shown** (or shown but never required) — nothing
    downstream uses it, so the pharmacist never has to think about price.
  - `purchasePrice`, `tradePrice`, `decreaseSalePercent`, `withHoldingTax` are **never** part of
    this form; the server ignores/rejects any such field if a pharmacist-scoped request sends one.
- Permission `pharmacy.pos.dispense` (government hospitals) / `pharmacy.pos.sell` (private
  hospitals): find an existing HRMS patient by ID or name, pick medicines, confirm quantities,
  dispense or sell. In private mode the Sell screen shows **retailPrice only** — the same number
  the pharmacist entered when the stock was created; purchase/trade price and the distributor
  ledger are **stripped from every API response** the pharmacist's token can reach, in stock
  lists, stock history, low-stock/expiry views and reports — never just hidden in the UI.
- Permission `pharmacy.reports.view`: consumption/unit reports only (§3); no cost/profit figures.
- **Not granted:** `pharmacy.pricing.manage` (Super Admin only — purchase-side only), nor any
  purchase-cost field.

### Enforcement mechanism (server-side, not UI-side)
A single redaction helper, `server/pharmacy/common/redactCost.js`, strips
`purchasePrice|tradePrice|decreaseSalePercent|withHoldingTax` and any distributor ledger entry
from a document tree before it is serialized — applied to **every** response route unless the
caller holds `pharmacy.pricing.manage`. `retailPrice` is deliberately **not** redacted (the
pharmacist both sets and later sees it). This mirrors LM's existing hard rule that the lab store
"refuses any document containing a price-like field" for the technician role, applied the other
way around: cost hidden, retail price deliberately visible because the pharmacist is the one who
both prices and sells. A dedicated test (same style as LM's) asserts no response payload reaching
a pharmacist-only token ever contains a cost field, at any nesting depth.

### Stock lifecycle (who does what, in order)
1. **Pharmacist** creates/edits the product (if new) and category (if new), creates/edits the
   distributor's contact record (if new), then creates the stock batch in one form: distributor,
   batch number, expiry date, quantities received, stock-warning threshold, barcode/QR, and (only
   in private hospitals, mandatory) the sale/retail price. The batch is immediately usable —
   dispensable in government hospitals, sellable in private hospitals — there is no separate
   waiting step.
2. **Super Admin**, independently and at their own pace, records purchasePrice/tradePrice/
   decreaseSalePercent/withHoldingTax and the distributor invoice/payment for the hospital's own
   procurement accounting. This never blocks or gates dispensing or selling, and is invisible to
   the pharmacist.

---

## 5. Data model (proposed)

New database `pharmacy` (CouchDB sync name `hrms_pharmacy`), design doc `_design/pm`:

| Document | `_id` | Carries | Created/edited by |
|---|---|---|---|
| `pm_category` | `pm:cat:<uuid>` | name | Pharmacist |
| `pm_product` | `pm:product:<uuid>` | name, formula, company, packing, doses, strength, dosageForm, scheduleFlag, barcode, shelfNumber, category ref | Pharmacist |
| `pm_distributor` | `pm:dist:<uuid>` | title, phone (contact info only) | Pharmacist (contact info) |
| `pm_distributor_ledger` | embedded in `pm_distributor.ledger[]` | invoice amount, paid amount, payment history | **Super Admin only** — stripped from any pharmacist-scoped read |
| `pm_stock` | `pm:stock:<uuid>` | product ref, distributor ref, batchNumber, expiryDate, regularStock/bonusStock/subQuantity, totalStock/totalPacking, stockWarning, barcode/qrCode, status, **retailPrice** | Pharmacist (all of it, in one form — `retailPrice` required in private, absent/unused in government) |
| `pm_stock` (cost fields) | same document | purchasePrice, tradePrice, decreaseSalePercent, withHoldingTax | **Super Admin only** — stripped from any pharmacist-scoped read |
| `pm_stockhistory` | `pm:hist:<ts>:<rand>` | append-only, before/after snapshot, actor, reason; cost-field changes redacted from pharmacist view | System (on every mutation) |
| `pm_sale` | `pm:sale:<uuid>` | mode: `"dispense"` \| `"sell"`, **patientId (a real HRMS patient `_id` — mandatory, no walk-in)**, items[], (sell-only) money fields, status | Pharmacist |
| `pm_refund` | `pm:refund:<uuid>` | linked sale, items reversed, (sell-only) money reversed | Pharmacist (sell mode) |
| `pm_audit` | `pm:audit:<ts>:<rand>` | append-only action log | System |

Views mirror the reference app's (`byAdminOrStaff`, `byExpiryDate`, `lowStockByUserId`,
`byUserIdStockIdAndBatch`, `creditByUserAndCustomer`, etc.), renamed to `pm_` and adapted to the
no-walk-in, cost-redacted shape above. **Not ported:** `expenses`/`expensecategory` (pharmacy
running costs — out of scope unless wanted later), `appointments`/`doctors`/`procedures`/
`diseases` (clinic-visit concepts HRMS doesn't have; a doctor's prescription stays on paper —
see §6 decision).

---

## 6. Decisions made during discussion

1. **Prescription handling:** a doctor's paper prescription is **not** digitized into a structured
   entity. The pharmacist reads the paper prescription, finds the patient by ID or name in HRMS,
   and dispenses/sells against that patient's real record — the act of recording the sale against
   a real patient **is** the system's record that a prescription was checked.
2. **Walk-ins: disallowed entirely.** Every `pm_sale` requires an existing, already-registered
   HRMS patient (`patientId` found via the same patient search HRMS already has). The reference
   system's `"walk-in"` sentinel and its "must pay in full" rule are **not** ported.
3. **Government free dispensing carries no money field at all** — not even an internal notional
   cost. `pm_sale` in `"dispense"` mode has no price/amount field whatsoever.
4. **Initial data: empty.** No import/seed from the reference system's data. Day one starts empty,
   same convention LM used ("nothing medical is preloaded").
5. **Who enters what:** the **pharmacist** owns catalogue, physical inventory, *and* the
   sale/retail price (entered on the same Add Medicine/Stock form — mandatory in private
   hospitals, not needed in government hospitals). The **Super Admin** owns only the purchase-cost
   side: purchasePrice, tradePrice, decreaseSalePercent, withHoldingTax, and the distributor
   financial ledger — entered separately, never gating the pharmacist's work.
6. **Price visibility:** the pharmacist never sees `purchasePrice`/`tradePrice`/distributor-ledger
   figures, in either hospital type. In a **government** hospital the pharmacist also never deals
   with `retailPrice` (the field isn't on the form at all, since nothing is ever charged). In a
   **private** hospital the pharmacist sets `retailPrice` when adding the stock and sees it again
   at the sale counter — that is the one number they both enter and use.
7. **`CLAUDE.md`:** the "No pharmacy... never re-add it" line will be rewritten once implementation
   starts, to describe this module and point at this plan.

---

## 7. Phased rollout

1. **Phase 1 — Catalogue, inventory & sale price (pharmacist-driven).** `server/pharmacy/` module
   skeleton, `pharmacy` database + `_design/pm` views, categories/products/distributor-contacts/
   stock CRUD in one combined form, with `retailPrice` required when `hospitalType === "private"`
   and absent/not required otherwise (validated server-side, not just hidden in the UI); stock
   history, expiry & low-stock/out-of-stock views, barcode/QR lookup. Super Admin creates the
   `"pharmacist"` staff role and grants `pharmacy.catalogue.manage`.
2. **Phase 2 — Procurement (Super-Admin-only).** Recording purchasePrice/tradePrice/
   decreaseSalePercent/withHoldingTax per batch and the distributor invoice/payment ledger — for
   the hospital's own accounting, independent of and never blocking Phase 1. The server-side
   cost-redaction helper (§4) is built and tested here, before any pharmacist-facing read route
   goes live, so there is never a window where it could leak.
3. **Phase 3 — Counter transactions.** The dual-mode counter screen: "Dispense" (government,
   `pharmacy.pos.dispense`, no money) or "Sell/POS" (private, `pharmacy.pos.sell`, charges the
   `retailPrice` set in Phase 1); mandatory real-patient search (no walk-in); ported pack/loose
   unit math and (private only) `saleRules.js`; refunds/returns.
4. **Phase 4 — Reports.** Pharmacist-visible consumption/unit reports; Super-Admin-only
   cost/valuation/revenue/profit/distributor-ledger reports.
5. **Phase 5 — `hospital-pharmacy-desktop` client app.** New Electron app (copy of the
   `hospital-laboratory-desktop` shape: no server, LAN server-address field on login, same auth),
   carrying only the pharmacy screens; kept in sync with the main interface the same way the
   reception client is.
6. **Phase 6 — Backup, audit, hardening.** `server/pharmacy/backup/` (own scheduler, own restore
   test, excluded from HMS's generic backup & cloud push, same as `lms:` data), append-only audit
   enforcement, a dedicated test that asserts no pharmacist-token response ever contains a cost
   field, permission/route guard tests, load test for a busy counter.

Each phase leaves the app runnable, per this project's own working-style convention.

---

## 8. Still open (small; does not block starting Phase 1)

- Exact UI copy/flow for the government-mode Add Medicine/Stock form (does the price field exist
  but greyed out, or is it removed from the form entirely?) — default assumption: removed entirely,
  simplest and least confusing; a UI-polish decision, settleable during Phase 1 build.
- Whether `pharmacy.reports.view` should be splittable further later (e.g. a receptionist-style
  read-only report viewer distinct from the operating pharmacist) — default: not needed yet, can
  be added later the same way LM's `labreports.view` was added as a separate flag.

## 9. What this plan deliberately does NOT do yet
No code, no new files outside this document, no database changes. Implementation starts only after
you give the final go-ahead.
