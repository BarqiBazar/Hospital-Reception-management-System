const { dbTransactions, dbRefund } = require("../db/config");
const { logError } = require("../utils/logger");
const { startOfDay, endOfDay, parseISO } = require("date-fns");
const rollup = require("../utils/rollup");
const { hasBalance, outstandingOf, reportAmountOf } = require("../utils/balance");
const { readCollections, collectorIdOf, collectorNameOf } = require("../utils/collections");
// Report window reads never materialise more than this many ledger rows (mirrors the transaction
// controller's WINDOW_MAX_ROWS discipline). Reports over larger windows report themselves capped.
const DEPT_WINDOW_MAX_ROWS = 60000;

const ymdLocal = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// Government-hospital revenue reporting (Phase 10). Aggregates the fee-only transactions
// (Phase 6+) by category / OPD / receptionist / payment method over a date window.
// Physical "cash" = paymentMethod "cash"; bank_transfer/digital_wallet = "digital";
// health_card = program-paid (non-cash, tracked separately for reimbursement).

/**
 * Accumulate one transaction into a breakdown row.
 *
 * The scheme-owed and cash portions are passed in rather than inferred from the payment method: a bill
 * can be BOTH (a card patient with a charged exception), and putting the whole amount in one bucket
 * overstated a receptionist's expected cash — the figure the daily closing reconciles against.
 */
const rowOf = (map, key, label) => map[key] || (map[key] = { key, name: label, count: 0, total: 0, cash: 0, digital: 0, program: 0, later: 0, outstanding: 0 });

const bump = (map, key, label, amount, method, programAmt, collected, outstanding = 0) => {
  const row = rowOf(map, key, label);
  row.count += 1;
  row.total += amount;
  row.outstanding += outstanding;
  const prog = programAmt === undefined ? (method === "health_card" ? amount : 0) : (Number(programAmt) || 0);
  const got = collected === undefined ? Math.max(0, amount - prog) : (Number(collected) || 0);
  row.program += prog;
  if (got > 0) { if (method === "cash") row.cash += got; else row.digital += got; }
};

/** A later payment of a laboratory balance: money only, counted on the day received; never another visit. */
const addMoney = (map, key, label, amount, method) => {
  const row = rowOf(map, key, label);
  row.total += amount;
  row.later += amount;
  if (method === "cash") row.cash += amount; else row.digital += amount;
};

/**
 * Money handed BACK over a window (completed refunds, by refund date). Reported beside gross
 * revenue so every financial report can show gross → refunds → net. Read from the refund ledger
 * (not the transaction stamps): a refund is attributed to the day it was PAID OUT, which may be
 * days after the visit it reverses.
 */
const refundTotals = async (adminId, startIso, endIso) => {
  try {
    const r = await dbRefund.query("refunds/byAdminAndDate", {
      startkey: [adminId, startIso],
      endkey: [adminId, endIso + "￰"],
      include_docs: true,
    });
    let amount = 0;
    let count = 0;
    for (const row of r.rows) {
      const d = row.doc;
      if (d && d.status === "completed") { amount += Number(d.amount) || 0; count += 1; }
    }
    return { amount, count };
  } catch (e) {
    logError("FEE REPORT - REFUND TOTALS: ", e.message);
    return { amount: 0, count: 0 };
  }
};

const getFeeReport = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const end = req.query.endDate ? endOfDay(parseISO(req.query.endDate)) : endOfDay(new Date());
    const start = req.query.startDate ? startOfDay(parseISO(req.query.startDate)) : startOfDay(end);
    const startMs = start.getTime();
    const endMs = end.getTime();

    // Optional filters (used by reconciliation drill-downs).
    const receptionistFilter = req.query.receptionist || "";
    const opdFilter = req.query.opd || "";

    // FAST PATH: no per-receptionist/OPD filter → sum precomputed DAILY ROLLUPS. This is O(days), so a
    // monthly/yearly financial report is a handful of tiny doc reads instead of aggregating 250k rows.
    if (!receptionistFilter && !opdFilter) {
      const r = await rollup.getRange(adminId, ymdLocal(start), ymdLocal(end));
      const rf = await refundTotals(adminId, start.toISOString(), end.toISOString());
      return res.status(200).json({
        window: { startDate: start.toISOString(), endDate: end.toISOString() },
        totals: { ...r.totals, refunds: rf.amount, refundCount: rf.count, net: (Number(r.totals?.revenue) || 0) - rf.amount },
        byCategory: r.byCategory, byDesk: r.byDesk, byOpd: r.byOpd,
        byReceptionist: r.byReceptionist, byDoctor: [], byPaymentMethod: r.byPaymentMethod,
        byUnionCouncil: r.byUnionCouncil || [],
        // Per-day [{ date, revenue, visits }] so the dashboard can plot a trend and re-bucket by week/month.
        series: r.series,
      });
    }

    // Pull ONLY the date window from the [adminId, createdAt] index — not every transaction ever. A one
    // day pad on each side (as a plain YYYY-MM-DD key range) absorbs any local/UTC boundary difference;
    // the exact millisecond window is then applied in memory over that small slice.
    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const loKey = dayKey(startMs - 86400000);
    const hiKey = dayKey(endMs + 86400000);
    const resp = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, loKey],
      endkey: [adminId, hiKey + "￿"],
      reduce: false,
    });

    // Only fee transactions (have a category), not soft-deleted, within the window.
    let txns = resp.rows
      .map((r) => r.value)
      .filter((t) => t && t.category && t.status !== "delete" && t.status !== "void")
      .filter((t) => {
        const ts = new Date(t.createdAt || 0).getTime();
        return ts >= startMs && ts <= endMs;
      });

    if (receptionistFilter) {
      txns = txns.filter(
        (t) => (t.createdByUser?._id || t.createdBy) === receptionistFilter
      );
    }
    if (opdFilter) {
      txns = txns.filter((t) => (t.opd?.id || "none") === opdFilter);
    }

    const byCategory = {};
    const byOpd = {};
    const byDesk = {};
    const byReceptionist = {};
    const byDoctor = {};
    const byMethod = {};
    const byUnionCouncil = {};
    let revenue = 0, cash = 0, digital = 0, program = 0, later = 0, outstanding = 0;

    // Desk type comes from the category CODE, which is always set correctly (general/emergency/
    // specialist/laboratory) — unlike the opd record, which can fall back to General when a desk's
    // OPD row is missing. This gives an accurate per-desk breakdown that shows every desk type.
    const DESK_LABELS = { general: "General OPD", emergency: "Emergency OPD", specialist: "Specialist OPD", laboratory: "Laboratory OPD" };

    for (const t of txns) {
      const billed = Number(t.grandTotal ?? t.fee?.total) || 0;
      const method = t.paymentMethod || "cash";
      // Scheme receivable vs money actually taken. A bill can be both (a card patient with a charged
      // exception), so the split is stored on the transaction; older rows fall back to the method.
      const programAmt = t.fee?.programme != null ? Number(t.fee.programme) || 0 : (method === "health_card" ? billed : 0);
      const collected = t.fee?.collected != null ? Number(t.fee.collected) || 0 : Math.max(0, billed - programAmt);
      // An unpaid or part-paid visit counts only the money received that day; the rest is shown as outstanding.
      const amount = reportAmountOf(t, billed, programAmt, collected);
      const due = hasBalance(t) ? outstandingOf(t) : 0;
      outstanding += due;

      program += programAmt;
      if (collected > 0) { if (method === "cash") cash += collected; else digital += collected; }
      revenue += collected; // collected money — never the scheme's receivable

      const deskCode = t.category?.code || "other";
      bump(byCategory, t.category?.code || t.category?.name || "other", t.category?.name || "Other", amount, method, programAmt, collected, due);
      bump(byDesk, deskCode, DESK_LABELS[deskCode] || t.category?.name || "Other", amount, method, programAmt, collected, due);
      bump(byOpd, t.opd?.id || "none", t.opd?.name || "Unassigned", amount, method, programAmt, collected, due);
      bump(
        byReceptionist,
        t.createdByUser?._id || t.createdBy || "unknown",
        t.createdByUser?.name || "Unknown",
        amount, method, programAmt, collected, due);
      if (t.doctor?.id) bump(byDoctor, t.doctor.id, t.doctor?.name || "Doctor", amount, method, programAmt, collected, due);
      bump(byMethod, method, method, amount, method, programAmt, collected, due);
      bump(byUnionCouncil, t.patient_union_council || "none", t.patient_union_council || "Not linked", amount, method, programAmt, collected, due);
    }

    // Balances received in the window, filtered by who RECEIVED them (and the visit's OPD).
    const payments = (await readCollections(adminId, startMs, endMs))
      .filter((c) => !receptionistFilter || collectorIdOf(c) === receptionistFilter)
      .filter((c) => !opdFilter || (c.opd?.id || "none") === opdFilter);
    for (const c of payments) {
      const amount = Number(c.amount) || 0;
      const method = c.method || "cash";
      const deskCode = c.category?.code || "other";
      revenue += amount; later += amount;
      if (method === "cash") cash += amount; else digital += amount;
      addMoney(byCategory, c.category?.code || c.category?.name || "other", c.category?.name || "Other", amount, method);
      addMoney(byDesk, deskCode, DESK_LABELS[deskCode] || c.category?.name || "Other", amount, method);
      addMoney(byOpd, c.opd?.id || "none", c.opd?.name || "Unassigned", amount, method);
      addMoney(byReceptionist, collectorIdOf(c), collectorNameOf(c), amount, method);
      if (c.doctor?.id) addMoney(byDoctor, c.doctor.id, c.doctor?.name || "Doctor", amount, method);
      addMoney(byMethod, method, method, amount, method);
    }

    const sortDesc = (o) => Object.values(o).sort((a, b) => b.total - a.total);

    // Per-day revenue/visits series over the window (health-card excluded from revenue, matching totals).
    const seriesMap = {};
    for (const t of txns) {
      const day = ymdLocal(new Date(t.createdAt || 0));
      const amount = Number(t.grandTotal ?? t.fee?.total) || 0;
      const s = seriesMap[day] || (seriesMap[day] = { date: day, revenue: 0, visits: 0 });
      const prog = t.fee?.programme != null ? Number(t.fee.programme) || 0 : ((t.paymentMethod || "cash") === "health_card" ? amount : 0);
      s.revenue += t.fee?.collected != null ? Number(t.fee.collected) || 0 : Math.max(0, amount - prog);
      s.visits += 1;
    }
    for (const c of payments) {
      const day = ymdLocal(new Date(c.receivedAt));
      const s = seriesMap[day] || (seriesMap[day] = { date: day, revenue: 0, visits: 0 });
      s.revenue += Number(c.amount) || 0;
    }
    const series = [];
    for (let d = new Date(start); d.getTime() <= endMs; d.setDate(d.getDate() + 1)) {
      const k = ymdLocal(d);
      series.push(seriesMap[k] || { date: k, revenue: 0, visits: 0 });
    }

    const rf = await refundTotals(adminId, start.toISOString(), end.toISOString());
    res.status(200).json({
      window: { startDate: start.toISOString(), endDate: end.toISOString() },
      totals: {
        revenue, // collected (cash + digital)
        cash,
        digital,
        program, // health-card / non-cash
        visits: txns.length,
        later,
        outstanding,
        refunds: rf.amount,
        refundCount: rf.count,
        net: revenue - rf.amount,
      },
      byCategory: sortDesc(byCategory),
      byDesk: sortDesc(byDesk),
      byOpd: sortDesc(byOpd),
      byReceptionist: sortDesc(byReceptionist),
      byDoctor: sortDesc(byDoctor),
      byPaymentMethod: sortDesc(byMethod),
      byUnionCouncil: Object.values(byUnionCouncil).sort((a, b) => b.count - a.count),
      series,
    });
  } catch (err) {
    logError("FEE REPORT CONTROLLER - GET: ", err.message);
    console.error(err);
    res.status(500).json({ message: "Error building fee report", error: err.message });
  }
};

/**
 * GET /reports/departments?startDate&endDate[&opd=<id|code>]
 *
 * Per-DEPARTMENT operational report over a window — the numbers a department head or the MS asks
 * for: how many patients came, how many visits, what was collected, what the schemes owe, how many
 * were free/card services, and how much of the day's work is handed over vs still pending.
 *
 * One bounded window read off the [adminId, createdAt] index (same discipline as the fee report's
 * filtered path) — never a full-history scan. Voids/deletes are excluded; refunds over the same
 * window come from the refund ledger and are reported per department by the visit they reverse.
 */
const getDepartmentReport = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const end = req.query.endDate ? endOfDay(parseISO(req.query.endDate)) : endOfDay(new Date());
    const start = req.query.startDate ? startOfDay(parseISO(req.query.startDate)) : startOfDay(end);
    const startMs = start.getTime();
    const endMs = end.getTime();
    const opdFilter = `${req.query.opd || ""}`;

    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const resp = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, dayKey(startMs - 86400000)],
      endkey: [adminId, dayKey(endMs + 86400000) + "￿"],
      reduce: false,
      limit: DEPT_WINDOW_MAX_ROWS, // bounded — a multi-year window cannot drag the whole ledger into memory
    });
    const windowCapped = resp.rows.length >= DEPT_WINDOW_MAX_ROWS;
    const txns = resp.rows
      .map((r) => r.value)
      .filter(Boolean)
      .filter((t) => {
        const ms = new Date(t.createdAt || 0).getTime();
        return ms >= startMs && ms <= endMs && t.status !== "void" && t.status !== "delete" && t.status !== "pending";
      });

    // Refunds in the window, attributed to the department of the visit they reverse.
    const refundResp = await dbRefund.query("refunds/byAdminAndDate", {
      startkey: [adminId, start.toISOString()],
      endkey: [adminId, end.toISOString() + "￰"],
      include_docs: true,
    });
    const refundsByTx = {};
    for (const row of refundResp.rows) {
      const d = row.doc;
      if (d && d.status === "completed") refundsByTx[d.transactionId] = (refundsByTx[d.transactionId] || 0) + (Number(d.amount) || 0);
    }
    const txDept = {}; // transactionId -> dept key (for refund attribution)

    const DESK_LABELS = { general: "General OPD", emergency: "Emergency OPD", specialist: "Specialist OPD", laboratory: "Laboratory" };
    const departments = {};
    const deptOf = (t) => {
      const key = t.opd?.id || t.category?.code || "other";
      const name = t.opd?.name || DESK_LABELS[t.category?.code] || t.category?.name || "Other";
      if (!departments[key]) {
        departments[key] = {
          key, name,
          visits: 0, patients: new Set(),
          revenue: 0, programme: 0, refunds: 0,
          later: 0, outstanding: 0,
          freeVisits: 0, cardVisits: 0,
          handedOver: 0, pending: 0,
          byCategory: {},
        };
      }
      departments[key].name = name; // latest snapshot name wins
      return departments[key];
    };

    for (const t of txns) {
      const d = deptOf(t);
      txDept[t._id] = d.key;
      d.visits += 1;
      if (t.patient_ref) d.patients.add(t.patient_ref);
      const amount = Number(t.grandTotal ?? t.fee?.total) || 0;
      const programme = t.fee?.programme != null ? Number(t.fee.programme) || 0 : (t.paymentMethod === "health_card" ? amount : 0);
      const collected = t.fee?.collected != null ? Number(t.fee.collected) || 0 : Math.max(0, amount - programme);
      d.revenue += collected;
      d.programme += programme;
      d.outstanding += hasBalance(t) ? outstandingOf(t) : 0;
      if ((t.paymentStatus || "") === "free" || (amount === 0 && collected === 0 && programme === 0)) d.freeVisits += 1;
      if (programme > 0) d.cardVisits += 1;
      if (t.handedOver) d.handedOver += 1; else d.pending += 1;
      const cat = t.category?.name || t.category?.code || "Other";
      d.byCategory[cat] = (d.byCategory[cat] || 0) + 1;
    }
    // Balances received in the window belong to the department of their visit (even when the visit itself is older).
    for (const c of await readCollections(adminId, startMs, endMs)) {
      const d = deptOf(c);
      txDept[c.transactionId] = d.key;
      d.revenue += Number(c.amount) || 0;
      d.later += Number(c.amount) || 0;
    }
    for (const [txId, amt] of Object.entries(refundsByTx)) {
      const key = txDept[txId];
      if (key && departments[key]) departments[key].refunds += amt;
    }

    let rows = Object.values(departments).map((d) => ({
      ...d,
      patients: d.patients.size,
      net: d.revenue - d.refunds,
      byCategory: Object.entries(d.byCategory).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    })).sort((a, b) => b.visits - a.visits);
    if (opdFilter) rows = rows.filter((d) => d.key === opdFilter);

    const totals = rows.reduce(
      (a, d) => ({
        visits: a.visits + d.visits,
        patients: a.patients + d.patients,
        revenue: a.revenue + d.revenue,
        programme: a.programme + d.programme,
        refunds: a.refunds + d.refunds,
        net: a.net + d.net,
        later: a.later + d.later,
        outstanding: a.outstanding + d.outstanding,
        freeVisits: a.freeVisits + d.freeVisits,
        cardVisits: a.cardVisits + d.cardVisits,
        handedOver: a.handedOver + d.handedOver,
        pending: a.pending + d.pending,
      }),
      { visits: 0, patients: 0, revenue: 0, programme: 0, refunds: 0, net: 0, later: 0, outstanding: 0, freeVisits: 0, cardVisits: 0, handedOver: 0, pending: 0 }
    );

    return res.status(200).json({
      window: { startDate: start.toISOString(), endDate: end.toISOString() },
      departments: rows,
      totals,
      windowCapped,
    });
  } catch (err) {
    logError("FEE REPORT CONTROLLER - DEPARTMENTS: ", err.message);
    console.error(err);
    return res.status(500).json({ message: "Error building department report", error: err.message });
  }
};

/**
 * GET /reports/lab?startDate&endDate[&test=<name>]
 *
 * Laboratory activity over a window: per-TEST counts and amounts (from the server-priced test lines
 * stored on each visit), plus lab totals (visits, tests, money collected, scheme-billed, refunds on
 * lab visits). `test` narrows to visits that include one named test. Same bounded-window read as the
 * department report — never a full-history scan.
 */
const getLabReport = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const end = req.query.endDate ? endOfDay(parseISO(req.query.endDate)) : endOfDay(new Date());
    const start = req.query.startDate ? startOfDay(parseISO(req.query.startDate)) : startOfDay(end);
    const startMs = start.getTime();
    const endMs = end.getTime();
    const testFilter = `${req.query.test || ""}`.trim().toLowerCase();

    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const resp = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, dayKey(startMs - 86400000)],
      endkey: [adminId, dayKey(endMs + 86400000) + "￿"],
      reduce: false,
      limit: DEPT_WINDOW_MAX_ROWS, // bounded, same discipline as the department report
    });
    const windowCapped = resp.rows.length >= DEPT_WINDOW_MAX_ROWS;
    let labs = resp.rows
      .map((r) => r.value)
      .filter(Boolean)
      .filter((t) => {
        const ms = new Date(t.createdAt || 0).getTime();
        return (
          ms >= startMs && ms <= endMs &&
          t.status !== "void" && t.status !== "delete" && t.status !== "pending" &&
          (t.category?.code === "laboratory" || (Array.isArray(t.fee?.tests) && t.fee.tests.length > 0))
        );
      });
    if (testFilter) {
      labs = labs.filter((t) => (t.fee?.tests || []).some((x) => `${x?.name || ""}`.toLowerCase() === testFilter));
    }

    // Lab-visit refunds in the window (by refund date, attributed to lab category snapshots).
    const refundResp = await dbRefund.query("refunds/byAdminAndDate", {
      startkey: [adminId, start.toISOString()],
      endkey: [adminId, end.toISOString() + "￰"],
      include_docs: true,
    });
    const labRefunds = refundResp.rows
      .map((r) => r.doc)
      .filter((d) => d && d.status === "completed" && d.category?.code === "laboratory")
      .reduce((s, d) => s + (Number(d.amount) || 0), 0);

    const byTest = {};
    const totals = { labVisits: 0, testsPerformed: 0, revenue: 0, programme: 0, later: 0, outstanding: 0, refunds: labRefunds, patients: new Set() };
    for (const t of labs) {
      totals.labVisits += 1;
      if (t.patient_ref) totals.patients.add(t.patient_ref);
      const amount = Number(t.grandTotal ?? t.fee?.total) || 0;
      const programme = t.fee?.programme != null ? Number(t.fee.programme) || 0 : (t.paymentMethod === "health_card" ? amount : 0);
      const collected = t.fee?.collected != null ? Number(t.fee.collected) || 0 : Math.max(0, amount - programme);
      totals.revenue += collected;
      totals.programme += programme;
      totals.outstanding += hasBalance(t) ? outstandingOf(t) : 0;
      for (const x of t.fee?.tests || []) {
        const name = `${x?.name || "Unknown test"}`;
        totals.testsPerformed += 1;
        if (!byTest[name]) byTest[name] = { name, count: 0, amount: 0 };
        byTest[name].count += 1;
        byTest[name].amount += Number(x?.price) || 0;
      }
    }

    // Balances of laboratory visits received in the window.
    for (const c of await readCollections(adminId, startMs, endMs)) {
      if (!(c.category?.code === "laboratory" || (c.testNames || []).length)) continue;
      if (testFilter && !(c.testNames || []).some((n) => `${n}`.toLowerCase() === testFilter)) continue;
      totals.revenue += Number(c.amount) || 0;
      totals.later += Number(c.amount) || 0;
    }

    return res.status(200).json({
      window: { startDate: start.toISOString(), endDate: end.toISOString() },
      totals: { ...totals, patients: totals.patients.size, net: totals.revenue - labRefunds },
      byTest: Object.values(byTest).sort((a, b) => b.count - a.count),
      windowCapped,
    });
  } catch (err) {
    logError("FEE REPORT CONTROLLER - LAB: ", err.message);
    console.error(err);
    return res.status(500).json({ message: "Error building lab report", error: err.message });
  }
};

module.exports = { getFeeReport, getDepartmentReport, getLabReport };
