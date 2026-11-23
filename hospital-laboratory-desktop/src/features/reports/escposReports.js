import { Escpos, COLS, ascii } from "@/utils/escpos";
import { DOONKHAV_NAME, DOONKHAV_PHONE } from "@/components/common/SlipBrandFooter";

/**
 * The printed REPORTS as raw ESC/POS byte streams.
 *
 * Same reason as the reception slips: the printer runs on Microsoft's "Generic / Text Only" driver,
 * which discards every graphic and box and has no cutter support, so an HTML report prints as a
 * jumbled text run on an uncut metre of roll. These composers lay each report out for 48 columns.
 *
 * Reports are money documents, so the layout rules differ from the slips:
 *   • amounts are RIGHT-ALIGNED in a fixed money column, so figures line up and can be scanned down
 *   • every total is separated from its rows by a rule, and the grand total is double-height
 *   • the period being reported is stated under the title — a report without its window is useless
 *   • signature lines are printed where a human has to sign (closing, settlement)
 */

const MONEY_W = 14;                       // right-hand money column
// A function, not a constant: COLS is set from the desk's printer at print time, so a value captured
// when this module loaded would be the default rather than the real paper width.
const labelW = () => COLS - MONEY_W;      // everything else

const pkr = (n) => {
  const v = Number(n) || 0;
  // No currency symbol: the printer's code page has no ₨, and "Rs" in every row wastes the column.
  return v.toLocaleString("en-PK", { maximumFractionDigits: 0 });
};

/** "Label ................ 12,345" — the workhorse row of every report. */
const amountRow = (p, label, value, { bold = false, indent = 0 } = {}) => {
  const lbl = " ".repeat(indent) + ascii(label);
  const amt = pkr(value);
  const room = labelW() - 1;
  const head = lbl.length > room ? lbl.slice(0, room) : lbl;
  if (bold) p.bold(true);
  p.text(head.padEnd(labelW(), " ") + amt.padStart(MONEY_W, " "));
  if (bold) p.bold(false);
  return p;
};

/** A count row — same shape as an amount row but the right column is a plain number. */
const countRow = (p, label, n, opts) => amountRow(p, label, n, opts);

/**
 * Section heading: a rule then the title, so the eye can find blocks quickly. The FIRST section after
 * the letterhead skips its rule — the header already closed with one, and two rules in a row just
 * spend roll without separating anything.
 */
const section = (p, title, first = false) => {
  if (!first) p.rule("-");
  return p.bold(true).text(ascii(title).toUpperCase()).bold(false);
};

/** Report letterhead: hospital, the report's name, and the period it covers. */
const reportHeader = (p, settings, title, period, extra) => {
  const meta = [settings?.clinicLocation, settings?.clinicContactNumber].filter(Boolean).join(" - ");
  p.init().center();
  p.bold(true).wrapped(settings?.clinicName || "Hospital").bold(false);
  if (meta) p.font(1).wrapped(meta, 64).font(0);
  p.rule("-");
  p.size(1, 2).bold(true).wrapped(title).bold(false).size(1, 1);
  // Period and sub-title print small: they qualify the report, they are not the report.
  if (period) p.font(1).wrapped(period, 64).font(0);
  if (extra) p.font(1).wrapped(extra, 64).font(0);
  p.rule("-");
  return p.left();
};

/** The bottom line of a money report — double height, because it is the number people look for. */
const grandTotal = (p, label, value) => {
  p.rule("=");
  p.bold(true).text(ascii(label).toUpperCase());
  p.center().size(1, 2).bold(true).text(pkr(value)).bold(false).size(1, 1).left();
  return p.rule("=");
};

/** Ruled lines for a human signature — a closing or settlement is not valid without one. */
const signature = (p, ...roles) => {
  p.feed(1);
  for (const role of roles) {
    p.text("_".repeat(COLS));
    p.text(ascii(role));
    p.feed(1);
  }
  return p;
};

const footer = (p, settings, note) => {
  // Everything below the totals is provenance, not content - Font B keeps it out of the way.
  p.ruleOnce("-").center().font(1);
  if (note) p.wrapped(note, 64);
  p.wrapped(`Printed ${new Date().toLocaleString("en-PK")}`, 64);
  if (settings?.receiptFooter) p.wrapped(settings.receiptFooter, 64);
  p.text(`Powered by ${DOONKHAV_NAME}`);
  p.text(`${DOONKHAV_PHONE} - doonkhav.com`);
  return p.font(0).left().cut(3, true);
};

/* ------------------------------------------------------------------ FINANCIAL / REVENUE REPORT */
/**
 * @param {object} data  { window:{startDate,endDate}|string, totals:{...}, byDesk:[], byPaymentMethod:[],
 *                         byReceptionist:[], expenses, refunds, netSales }
 */
export const financialReportEscpos = (data = {}, settings = {}) => {
  const p = new Escpos();
  const w = data.window || {};
  const period = typeof w === "string" ? w : [w.startDate, w.endDate].filter(Boolean).join("  to  ");
  reportHeader(p, settings, "FINANCIAL REPORT", period);

  const t = data.totals || {};
  section(p, "Collections", true);
  amountRow(p, "Cash", t.cash);
  amountRow(p, "Bank / Digital", t.digital);
  amountRow(p, "Health Card (program)", t.program);
  amountRow(p, "Total revenue", t.revenue, { bold: true });
  countRow(p, "Visits", t.visits);

  if (Array.isArray(data.byDesk) && data.byDesk.length) {
    section(p, "By desk");
    data.byDesk.forEach((d) => amountRow(p, `${d.name} (${d.count})`, d.total, { indent: 1 }));
  }
  if (Array.isArray(data.byPaymentMethod) && data.byPaymentMethod.length) {
    section(p, "By payment method");
    data.byPaymentMethod.forEach((m) => amountRow(p, `${m.name} (${m.count})`, m.total, { indent: 1 }));
  }
  if (Array.isArray(data.byReceptionist) && data.byReceptionist.length) {
    section(p, "By receptionist");
    data.byReceptionist.forEach((r) => amountRow(p, `${r.name} (${r.count})`, r.total, { indent: 1 }));
  }

  if (data.refunds || data.expenses) {
    section(p, "Deductions");
    if (data.refunds) amountRow(p, "Refunds", data.refunds, { indent: 1 });
    if (data.expenses) amountRow(p, "Expenses", data.expenses, { indent: 1 });
  }

  grandTotal(p, data.netLabel || "Net revenue", data.netSales ?? t.revenue);
  return footer(p, settings).build();
};

/* ------------------------------------------------------------------- EMERGENCY DAILY PROGRESS */
/**
 * @param {object} data { date, levels:[{level,count,sent_home,admitted,referred,expired}], total }
 */
export const emergencyReportEscpos = (data = {}, settings = {}) => {
  const p = new Escpos();
  reportHeader(p, settings, "EMERGENCY DAILY REPORT", data.date || "", "Daily Progress");

  const levels = Array.isArray(data.levels) ? data.levels : [];
  section(p, "Cases by triage level", true);
  // Fixed columns so the matrix reads as a table on 48 chars.
  p.text("LVL  TOTAL  HOME  ADMIT  REFER  EXPIRE");
  p.text("-".repeat(COLS));
  let sum = 0;
  levels.forEach((l) => {
    sum += Number(l.count) || 0;
    p.text(
      `${l.level ?? "-"}`.padEnd(5) +
      `${l.count ?? 0}`.padStart(5) +
      `${l.sent_home ?? 0}`.padStart(6) +
      `${l.admitted ?? 0}`.padStart(7) +
      `${l.referred ?? 0}`.padStart(7) +
      `${l.expired ?? 0}`.padStart(7)
    );
  });
  p.rule("-");
  countRow(p, "Total emergency cases", data.total ?? sum, { bold: true });

  return footer(p, settings).build();
};

/* ------------------------------------------------------------------------- DAILY CASH CLOSING */
/**
 * @param {object} data { date, lines:[{name,systemCash,countedCash,variance,confirmed}], totals:{...} }
 */
export const closingReportEscpos = (data = {}, settings = {}) => {
  const p = new Escpos();
  reportHeader(p, settings, "DAILY CASH CLOSING", data.date || "", "Reconciliation");

  const lines = Array.isArray(data.lines) ? data.lines : [];
  let sys = 0;
  let counted = 0;
  section(p, "By desk", true);
  lines.forEach((l) => {
    const s = Number(l.systemCash) || 0;
    const c = Number(l.countedCash) || 0;
    const v = Number(l.variance) || c - s;
    sys += s; counted += c;
    p.bold(true).text(ascii(l.name || "Desk")).bold(false);
    amountRow(p, "System cash", s, { indent: 2 });
    amountRow(p, "Counted cash", c, { indent: 2 });
    amountRow(p, v < 0 ? "SHORT" : v > 0 ? "EXCESS" : "Balanced", Math.abs(v), { indent: 2, bold: v !== 0 });
  });

  p.rule("=");
  amountRow(p, "Total system cash", data.totals?.systemCash ?? sys, { bold: true });
  amountRow(p, "Total counted cash", data.totals?.countedCash ?? counted, { bold: true });
  const diff = (data.totals?.countedCash ?? counted) - (data.totals?.systemCash ?? sys);
  amountRow(p, diff < 0 ? "TOTAL SHORT" : diff > 0 ? "TOTAL EXCESS" : "BALANCED", Math.abs(diff), { bold: true });

  signature(p, "Receptionist", "Accountant");
  return footer(p, settings, "Retain with the day's cash record").build();
};

/* --------------------------------------------------------------------------- SETTLEMENT RECEIPT */
/**
 * @param {object} data { staffName, kind, amount, note, date, balanceAfter }
 */
export const settlementReceiptEscpos = (data = {}, settings = {}) => {
  const p = new Escpos();
  reportHeader(p, settings, "SETTLEMENT RECEIPT", data.date || new Date().toLocaleDateString("en-PK"));

  p.kv("Employee:", data.staffName);
  const KIND_LABEL = { adjustment: "Adjustment", handover: "Cash handed in", settlement: "Settlement" };
  p.kv("Type:", KIND_LABEL[data.kind] || "Settlement");
  if (data.note) p.kv("Note:", data.note);
  grandTotal(p, "Amount received", data.amount);
  if (data.balanceAfter != null) amountRow(p, "Balance after this entry", data.balanceAfter, { bold: true });

  signature(p, "Received by (Accountant)", "Employee");
  return footer(p, settings).build();
};

/* --------------------------------------------------------------------------- EMPLOYEE DAYBOOK */
/**
 * @param {object} data { staffName, window:{startDate,endDate}, opening, closing,
 *                        rows:[{date,collected,handedOver,variance,closing}] }
 */
export const daybookEscpos = (data = {}, settings = {}) => {
  const p = new Escpos();
  const w = data.window || {};
  reportHeader(p, settings, "EMPLOYEE LEDGER",
    [w.startDate, w.endDate].filter(Boolean).join("  to  "), data.staffName || "");

  amountRow(p, "Brought forward", data.opening, { bold: true });

  const rows = Array.isArray(data.rows) ? data.rows : [];
  section(p, "Daily flow", true);
  p.text("DATE       COLLECTED   HANDED   BALANCE");
  p.text("-".repeat(COLS));
  rows.forEach((r) => {
    p.text(
      `${r.date ?? ""}`.padEnd(11).slice(0, 11) +
      pkr(r.collected).padStart(10) +
      pkr(r.handedOver).padStart(9) +
      pkr(r.closing).padStart(10)
    );
  });

  grandTotal(p, data.closing > 0 ? "Owed to hospital" : data.closing < 0 ? "Owed to employee" : "Balance", Math.abs(data.closing || 0));
  return footer(p, settings).build();
};
