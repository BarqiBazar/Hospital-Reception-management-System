/**
 * @module Controllers/PharmacyReports
 * Read-only reporting over the catalogue, stock and dispense records already written by the other
 * pharmacy controllers: how much of each medicine remains, how much came in and went out in a
 * day/month/year window, and the home dashboard's KPI + trend numbers. Nothing here writes data.
 */
const { dbSettings } = require("../db/config");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");
const { scopeKey, listByType } = require("./pharmacyCatalog.controller");

const canViewReports = (user) =>
  can(user, "pharmacy.reports.view") || can(user, "pharmacy.catalog.view") || can(user, "pharmacy.catalog.manage");
const canViewDashboard = (user) => canViewReports(user) || can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create");

const getHospitalType = async (key) => {
  const res = await dbSettings.query("settings/byUserId", { key, include_docs: true });
  return res.rows[0]?.doc?.hospitalType === "private" ? "private" : "government";
};

const pad = (n) => `${n}`.padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** day (default) | month | year | custom -> { startDate, endDate }, both YYYY-MM-DD, inclusive. */
const resolvePeriod = (query) => {
  const period = query.period || "day";
  const now = new Date();
  if (period === "month") {
    const [y, m] = `${query.month || `${now.getFullYear()}-${pad(now.getMonth() + 1)}`}`.split("-").map(Number);
    return { startDate: `${y}-${pad(m)}-01`, endDate: ymd(new Date(y, m, 0)) };
  }
  if (period === "year") {
    const y = `${query.year || now.getFullYear()}`;
    return { startDate: `${y}-01-01`, endDate: `${y}-12-31` };
  }
  if (period === "custom") {
    return { startDate: `${query.startDate || ""}`.trim(), endDate: `${query.endDate || ""}`.trim() };
  }
  const date = `${query.date || ymd(now)}`.trim();
  return { startDate: date, endDate: date };
};

const inWindow = (dateStr, startDate, endDate) => !!dateStr && (!startDate || dateStr >= startDate) && (!endDate || dateStr <= endDate);

/**
 * A dispensed line can be in whole "pack"s or loose "piece"s (see pharmacyDispense.controller.js).
 * Reports count stock in packs, so a loose-piece line is converted back to its pack-equivalent
 * (e.g. 10 tablets out of a 20-tablet pack = 0.5 pack) using the product's `packing`. Records written
 * before this conversion existed have no `unit`/`qtyUnits` and were always whole packs — `qty` as-is.
 */
const toPacksEquivalent = (item, packing) => {
  if (item.qtyUnits != null) return packing > 0 ? item.qtyUnits / packing : 0;
  if (item.unit === "piece") return packing > 0 ? (Number(item.qty) || 0) / packing : 0;
  return Number(item.qty) || 0;
};
/** The same line, but in individual units (tablets/pieces) — for "most dispensed" counts. */
const toUnits = (item, packing) => {
  if (item.qtyUnits != null) return item.qtyUnits;
  if (item.unit === "piece") return Number(item.qty) || 0;
  return (Number(item.qty) || 0) * packing;
};

/** How much of each medicine remains right now, plus how much came in / went out in the chosen window. */
const getStockSummary = async (req, res) => {
  try {
    if (!canViewReports(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view pharmacy reports." });
    }
    const key = scopeKey(req);
    const { startDate, endDate } = resolvePeriod(req.query);
    const categoryId = `${req.query.category_id || ""}`.trim();
    const filter = `${req.query.filter || ""}`.trim().toLowerCase();

    const [products, categories, stocks, dispenses] = await Promise.all([
      listByType(key, "product"), listByType(key, "category"), listByType(key, "stock"), listByType(key, "dispense"),
    ]);
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));

    let relevant = products;
    if (categoryId) relevant = relevant.filter((p) => p.category_id === categoryId);
    if (filter) {
      relevant = relevant.filter(
        (p) => p.name?.toLowerCase().includes(filter) || p.formula?.toLowerCase().includes(filter) || p.company?.toLowerCase().includes(filter)
      );
    }

    const rows = relevant.map((p) => {
      const pStocks = stocks.filter((s) => s.product_id === p._id);
      const remaining = pStocks.reduce((s, st) => s + (Number(st.totalStock) || 0), 0);
      const stockIn = pStocks
        .filter((s) => inWindow(`${s.createdAt || ""}`.slice(0, 10), startDate, endDate))
        .reduce((s, st) => s + (Number(st.regularStock) || 0) + (Number(st.bonusStock) || 0), 0);
      const packing = Number(p.packing) || 1;
      const stockOut = dispenses
        .filter((d) => inWindow(d.dispensedDate, startDate, endDate))
        .reduce((s, d) => s + (d.items || []).filter((i) => i.product_id === p._id).reduce((s2, i) => s2 + toPacksEquivalent(i, packing), 0), 0);
      return {
        product_id: p._id,
        name: p.name,
        category: categoryMap[p.category_id]?.name || "",
        remaining, stockIn, stockOut,
        lowStock: remaining <= (p.stockWarning || 0) || remaining <= 0,
      };
    });
    rows.sort((a, b) => a.name.localeCompare(b.name));
    res.status(200).json({ rows, startDate, endDate });
  } catch (err) {
    logError("PHARMACY REPORTS - STOCK SUMMARY: ", err.message);
    res.status(500).json({ message: "Error building the stock report", error: err.message });
  }
};

/** daily (last 14 days) | monthly (last 12 months) | yearly (last 5 years) stock-in/stock-out series. */
const buildTrend = (dispenses, stocks, productMap, granularity) => {
  const now = new Date();
  const buckets = [];
  if (granularity === "yearly") {
    for (let i = 4; i >= 0; i--) {
      const y = now.getFullYear() - i;
      buckets.push({ key: `${y}`, label: `${y}`, start: `${y}-01-01`, end: `${y}-12-31` });
    }
  } else if (granularity === "monthly") {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const start = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
      const end = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
      buckets.push({ key: start.slice(0, 7), label: d.toLocaleString("en-US", { month: "short" }), start, end });
    }
  } else {
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const day = ymd(d);
      buckets.push({ key: day, label: i === 0 ? "Today" : d.toLocaleString("en-US", { weekday: "short" }), start: day, end: day });
    }
  }
  return buckets.map((b) => ({
    key: b.key,
    label: b.label,
    stockIn: stocks
      .filter((s) => inWindow(`${s.createdAt || ""}`.slice(0, 10), b.start, b.end))
      .reduce((s, st) => s + (Number(st.regularStock) || 0) + (Number(st.bonusStock) || 0), 0),
    stockOut: dispenses
      .filter((d) => inWindow(d.dispensedDate, b.start, b.end))
      .reduce((s, d) => s + (d.items || []).reduce((s2, i) => s2 + toPacksEquivalent(i, Number(productMap[i.product_id]?.packing) || 1), 0), 0),
  }));
};

/** The Pharmacy "home page": KPIs + a trend chart + the most-dispensed medicines in the last 30 days. */
const getDashboard = async (req, res) => {
  try {
    if (!canViewDashboard(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view the pharmacy dashboard." });
    }
    const key = scopeKey(req);
    const granularity = ["daily", "monthly", "yearly"].includes(req.query.granularity) ? req.query.granularity : "daily";
    const [stocks, dispenses, products] = await Promise.all([
      listByType(key, "stock"), listByType(key, "dispense"), listByType(key, "product"),
    ]);
    const hospitalType = await getHospitalType(key);
    const today = ymd(new Date());
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));

    const remainingPacks = stocks.reduce((s, st) => s + (Number(st.totalStock) || 0), 0);
    const lowStockCount = stocks.filter((st) => (Number(st.totalStock) || 0) <= (Number(st.stockWarning) || 0)).length;
    const todaysDispenses = dispenses.filter((d) => d.dispensedDate === today);
    const dispensesToday = todaysDispenses.length;
    const revenueToday = hospitalType === "private" ? todaysDispenses.reduce((s, d) => s + (Number(d.totalAmount) || 0), 0) : 0;

    const since = new Date();
    since.setDate(since.getDate() - 29);
    const sinceStr = ymd(since);
    const unitsByProduct = {};
    dispenses.filter((d) => d.dispensedDate >= sinceStr).forEach((d) => {
      (d.items || []).forEach((i) => {
        const packing = Number(productMap[i.product_id]?.packing) || 1;
        unitsByProduct[i.product_id] = (unitsByProduct[i.product_id] || 0) + toUnits(i, packing);
      });
    });
    const topMedicines = Object.entries(unitsByProduct)
      .map(([pid, units]) => ({ product_id: pid, name: productMap[pid]?.name || "Unknown", units }))
      .sort((a, b) => b.units - a.units)
      .slice(0, 5);

    res.status(200).json({
      hospitalType,
      kpis: { remainingPacks, lowStockCount, dispensesToday, revenueToday },
      trend: buildTrend(dispenses, stocks, productMap, granularity),
      granularity,
      topMedicines,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    logError("PHARMACY REPORTS - DASHBOARD: ", err.message);
    res.status(500).json({ message: "Error building the pharmacy dashboard", error: err.message });
  }
};

module.exports = { getStockSummary, getDashboard };
