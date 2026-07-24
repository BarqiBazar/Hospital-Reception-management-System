const { dbTransactions } = require("../db/config");
const { logError } = require("../utils/logger");
const { startOfDay, endOfDay, parseISO } = require("date-fns");
const rollup = require("../utils/rollup");
const ymdLocal = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// Government-hospital revenue reporting (Phase 10). Aggregates the fee-only transactions
// (Phase 6+) by category / OPD / receptionist / payment method over a date window.
// Physical "cash" = paymentMethod "cash"; bank_transfer/digital_wallet = "digital";
// health_card = program-paid (non-cash, tracked separately for reimbursement).

const bump = (map, key, label, amount, method) => {
  if (!map[key]) {
    map[key] = { key, name: label, count: 0, total: 0, cash: 0, digital: 0, program: 0 };
  }
  const row = map[key];
  row.count += 1;
  row.total += amount;
  if (method === "health_card") row.program += amount;
  else if (method === "cash") row.cash += amount;
  else row.digital += amount;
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
      return res.status(200).json({
        window: { startDate: start.toISOString(), endDate: end.toISOString() },
        totals: r.totals,
        byCategory: r.byCategory, byDesk: r.byDesk, byOpd: r.byOpd,
        byReceptionist: r.byReceptionist, byDoctor: [], byPaymentMethod: r.byPaymentMethod,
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
    let revenue = 0, cash = 0, digital = 0, program = 0;

    // Desk type comes from the category CODE, which is always set correctly (general/emergency/
    // specialist/laboratory) — unlike the opd record, which can fall back to General when a desk's
    // OPD row is missing. This gives an accurate per-desk breakdown that shows every desk type.
    const DESK_LABELS = { general: "General OPD", emergency: "Emergency OPD", specialist: "Specialist OPD", laboratory: "Laboratory OPD" };

    for (const t of txns) {
      const amount = Number(t.grandTotal ?? t.fee?.total) || 0;
      const method = t.paymentMethod || "cash";

      if (method === "health_card") program += amount;
      else if (method === "cash") cash += amount;
      else digital += amount;
      if (method !== "health_card") revenue += amount; // collected money

      const deskCode = t.category?.code || "other";
      bump(byCategory, t.category?.code || t.category?.name || "other", t.category?.name || "Other", amount, method);
      bump(byDesk, deskCode, DESK_LABELS[deskCode] || t.category?.name || "Other", amount, method);
      bump(byOpd, t.opd?.id || "none", t.opd?.name || "Unassigned", amount, method);
      bump(
        byReceptionist,
        t.createdByUser?._id || t.createdBy || "unknown",
        t.createdByUser?.name || "Unknown",
        amount,
        method
      );
      if (t.doctor?.id) bump(byDoctor, t.doctor.id, t.doctor?.name || "Doctor", amount, method);
      bump(byMethod, method, method, amount, method);
    }

    const sortDesc = (o) => Object.values(o).sort((a, b) => b.total - a.total);

    // Per-day revenue/visits series over the window (health-card excluded from revenue, matching totals).
    const seriesMap = {};
    for (const t of txns) {
      const day = ymdLocal(new Date(t.createdAt || 0));
      const amount = Number(t.grandTotal ?? t.fee?.total) || 0;
      const s = seriesMap[day] || (seriesMap[day] = { date: day, revenue: 0, visits: 0 });
      if ((t.paymentMethod || "cash") !== "health_card") s.revenue += amount;
      s.visits += 1;
    }
    const series = [];
    for (let d = new Date(start); d.getTime() <= endMs; d.setDate(d.getDate() + 1)) {
      const k = ymdLocal(d);
      series.push(seriesMap[k] || { date: k, revenue: 0, visits: 0 });
    }

    res.status(200).json({
      window: { startDate: start.toISOString(), endDate: end.toISOString() },
      totals: {
        revenue, // collected (cash + digital)
        cash,
        digital,
        program, // health-card / non-cash
        visits: txns.length,
      },
      byCategory: sortDesc(byCategory),
      byDesk: sortDesc(byDesk),
      byOpd: sortDesc(byOpd),
      byReceptionist: sortDesc(byReceptionist),
      byDoctor: sortDesc(byDoctor),
      byPaymentMethod: sortDesc(byMethod),
      series,
    });
  } catch (err) {
    logError("FEE REPORT CONTROLLER - GET: ", err.message);
    console.error(err);
    res.status(500).json({ message: "Error building fee report", error: err.message });
  }
};

module.exports = { getFeeReport };
