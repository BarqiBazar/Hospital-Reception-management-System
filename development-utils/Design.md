# Design — HRMS

> Visual system. Inherited from the clinic app — keep it consistent, do not restyle wholesale.

## Theme
- **PrimeReact `lara-light-blue`** (light theme) — imported in `interface/src/main.jsx`.
- Keep the light theme; do not switch to a dark or custom PrimeReact theme without reason.

## Typography
- Font: **Overpass** (bundled locally in `interface/src/fonts/overpass`).
- Applied via Tailwind `font-overpass` on `#root` (see `index.html`) and `tailwind.config.js`.
- Scale: rely on PrimeReact defaults; use Tailwind text utilities for spacing/weight. Headings bold, body regular.

## Color tokens
| Token | Value / source | Use |
|-------|----------------|-----|
| Primary | Lara blue `#3B82F6` | buttons, links, active nav, focus |
| Surface | white / light gray (`#f8f9fa`) | cards, table rows, page background |
| Text | slate/gray-800 | body text |
| Success | green | paid, completed |
| Warning | amber | partial, pending |
| Danger | red | unpaid, delete, errors |
| Info | blue | booked, neutral highlights |

**Status colors (be consistent):**
`booked` = info/blue · `completed` = success/green · `paid` = green · `partial` = amber · `unpaid` = red.

## Icons
- **primeicons** (`pi pi-*`). Reuse existing icon choices for the same concepts (patient, calendar, doctor, money, report).

## Layout & components
- Sidebar `Navbar` grouped into: **Reception** · **Administration** · **Reports**.
- Standard PrimeReact building blocks: `DataTable` for lists, `Dialog` for create/edit, confirm dialog for deletes, `InputText` / `Dropdown` / `Calendar` / `Button` for forms, `Toast` for feedback.
- One shared **Form** component per feature used for both create and edit.
- Layout styling lives in `interface/src/assets/css/layout/layout.scss` + `index.css`.

## Receipts (print)
- **Actual mechanism (verified Phase 6):** receipts print via `utils/printReceipt.js` = **`window.print()`**
  of the `#recipt-content` DOM node (opens a print window with the page stylesheets). The fork does **not**
  use `electron-pos-printer` even though it's a dependency. New receipts render into `#recipt-content`.
- Design for **thermal/narrow** paper.
- Contents: hospital name + **OPD/department** header, receipt number + **token number**, date/time,
  patient name & father/husband name, **category** (General / Emergency / Laboratory / Health Card),
  doctor & specialty (if assigned), the **fee breakdown by category**, amount received,
  **payment method + reference**, and the receptionist who recorded it. Footer note configurable.
- **Fee breakdown varies by category:**
  - *General / Emergency OPD:* single flat line (e.g. `General OPD Fee … Rs.20`).
  - *Laboratory:* one line **per selected test** with its price, then a **Total** (e.g. `CBC 400`,
    `LFT 800`, `Total 1200`).
  - *Health Card:* mark as **program-paid / non-cash** rather than a cash total.
- Support **reprint** of an existing visit's receipt.

## Principles
- Consistency over novelty — reuse existing patterns and spacing.
- Clear status color-coding everywhere a record has a state.
- Keep forms short; receptionists work fast at a busy desk.
