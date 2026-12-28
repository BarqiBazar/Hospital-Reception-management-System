/**
 * @module Controllers/PharmacyReports
 * Read-only reporting over the catalogue, stock and dispense records already written by the other
 * pharmacy controllers: how much of each medicine remains, how much came in and went out in a
 * day/month/year window, and the home dashboard's KPI + trend numbers. Nothing here writes data.
 */
const { dbSettings } = require("../db/config");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");
const { scopeKey, listByType, listByTypeInRange, listOutstandingDispenses } = require("./pharmacyCatalog.controller");

const canSeeCost = (user) => can(user, "pharmacy.purchase.view") || can(user, "pharmacy.purchase.manage");

/**
 * What a dispense actually earned: the gross line total, less any checkout discount, plus any
 * service fee, less whatever has since been refunded from it — never the raw `totalAmount`, which is
 * only the pre-discount/fee gross kept for backward compatibility on older records.
 */
const netRevenueOf = (d) => (d.netAmount != null ? d.netAmount : Number(d.totalAmount) || 0) - (Number(d.refundedAmount) || 0);

const canViewReports = (user) =>
  can(user, "pharmacy.reports.view") || can(user, "pharmacy.catalog.view") || can(user, "pharmacy.catalog.manage");
const canViewDashboard = (user) => canViewReports(user) || can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create");

// Effective pharmacy billing: settings.pharmacyBillingMode ("auto"/"paid"/"free", Super-Admin-only, see
// updatePharmacyBillingMode) overrides the hospital's own niche for pharmacy specifically — e.g. a
// COVID/government hospital that still needs to sell certain medicines for a price.
const getHospitalType = async (key) => {
  const res = await dbSettings.query("settings/byUserId", { key, include_docs: true });
  const doc = res.rows[0]?.doc;
  if (doc?.pharmacyBillingMode === "paid") return "private";
  if (doc?.pharmacyBillingMode === "free") return "government";
  return doc?.hospitalType === "private" ? "private" : "government";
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
      listByType(key, "product"), listByType(key, "category"), listByType(key, "stock"),
      // Indexed by date (byAdminTypeAndDate) — only the chosen window is scanned, not this admin's
      // entire dispense history.
      listByTypeInRange(key, "dispense", { startDate, endDate }),
    ]);
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));
    // `stockWarning` lives on each STOCK BATCH, not the product (see pharmacyStock.controller.js) — a
    // product's own reorder point is the sum of its batches' thresholds.
    const thresholdByProduct = {};
    stocks.forEach((s) => { thresholdByProduct[s.product_id] = (thresholdByProduct[s.product_id] || 0) + (Number(s.stockWarning) || 0); });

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
        lowStock: remaining <= 0 || remaining <= (thresholdByProduct[p._id] || 0),
      };
    });
    rows.sort((a, b) => a.name.localeCompare(b.name));
    res.status(200).json({ rows, startDate, endDate });
  } catch (err) {
    logError("PHARMACY REPORTS - STOCK SUMMARY: ", err.message);
    res.status(500).json({ message: "Error building the stock report", error: err.message });
  }
};

/** The earliest date `buildTrend` below will need for this granularity, so the caller can fetch only
 * that window instead of this admin's entire dispense/stock history. */
const trendWindowStart = (granularity) => {
  const now = new Date();
  if (granularity === "yearly") return `${now.getFullYear() - 4}-01-01`;
  if (granularity === "monthly") return ymd(new Date(now.getFullYear(), now.getMonth() - 11, 1));
  const d = new Date(now);
  d.setDate(d.getDate() - 13);
  return ymd(d);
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
    const today = ymd(new Date());
    const since = new Date();
    since.setDate(since.getDate() - 29);
    const sinceStr = ymd(since);
    // Fetch only as far back as the widest consumer actually needs (the trend chart or the 30-day
    // "most dispensed" list, whichever reaches further) — indexed by date, not a full history scan.
    const windowStart = [trendWindowStart(granularity), sinceStr].sort()[0];
    const [stocks, dispenses, products] = await Promise.all([
      listByType(key, "stock"),
      listByTypeInRange(key, "dispense", { startDate: windowStart, endDate: today }),
      listByType(key, "product"),
    ]);
    const hospitalType = await getHospitalType(key);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));

    const remainingPacks = stocks.reduce((s, st) => s + (Number(st.totalStock) || 0), 0);
    const lowStockCount = stocks.filter((st) => (Number(st.totalStock) || 0) <= (Number(st.stockWarning) || 0)).length;

    // Same per-medicine aggregation as getLowStockReport (a product can have several batches, each
    // with its own threshold) — for the dashboard's low-stock chart, so the chart and the dedicated
    // report never disagree. Out-of-stock first, then by how far under threshold, worst first.
    const lowStockByProduct = {};
    for (const st of stocks) {
      const p = productMap[st.product_id];
      if (!p) continue;
      const row = lowStockByProduct[p._id] || { product_id: p._id, name: p.name, remaining: 0, threshold: 0 };
      row.remaining += Number(st.totalStock) || 0;
      row.threshold += Number(st.stockWarning) || 0;
      lowStockByProduct[p._id] = row;
    }
    const lowStockItems = Object.values(lowStockByProduct)
      .filter((r) => r.remaining <= r.threshold)
      .map((r) => ({ ...r, status: r.remaining <= 0 ? "out" : "low" }))
      .sort((a, b) => (a.status === "out" ? 0 : 1) - (b.status === "out" ? 0 : 1) || (a.remaining - a.threshold) - (b.remaining - b.threshold))
      .slice(0, 8);

    const todaysDispenses = dispenses.filter((d) => d.dispensedDate === today);
    const dispensesToday = todaysDispenses.length;
    const revenueToday = hospitalType === "private" ? todaysDispenses.reduce((s, d) => s + netRevenueOf(d), 0) : 0;
    const outstandingDue = hospitalType === "private"
      ? (await listOutstandingDispenses(key)).reduce((s, d) => s + (Number(d.amountDue) || 0), 0)
      : 0;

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
      kpis: { remainingPacks, lowStockCount, dispensesToday, revenueToday, outstandingDue },
      trend: buildTrend(dispenses, stocks, productMap, granularity),
      granularity,
      topMedicines,
      lowStockItems,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    logError("PHARMACY REPORTS - DASHBOARD: ", err.message);
    res.status(500).json({ message: "Error building the pharmacy dashboard", error: err.message });
  }
};

/** `expiryDate` (YYYY-MM-DD) vs. `today` -> expired | critical (≤30d) | warning (≤90d) | ok. */
const expiryBucketOf = (expiryDate, today) => {
  const days = Math.round((new Date(expiryDate) - new Date(today)) / 86400000);
  if (days < 0) return "expired";
  if (days <= 30) return "critical";
  if (days <= 90) return "warning";
  return "ok";
};

/**
 * Batches that are expired or expiring soon, for every medicine currently in hand (`totalStock > 0`).
 * Available to anyone who can view reports — expiry is a stock-safety concern, not money — but the
 * write-off VALUE (what those batches cost the hospital) only appears for a caller who can see
 * purchase cost (Super Admin), same rule `redactCost` enforces everywhere else.
 */
const getExpiryReport = async (req, res) => {
  try {
    if (!canViewReports(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view pharmacy reports." });
    }
    const key = scopeKey(req);
    const showCost = canSeeCost(req.user);
    const today = ymd(new Date());
    const [stocks, products, categories, distributors] = await Promise.all([
      listByType(key, "stock"), listByType(key, "product"), listByType(key, "category"), listByType(key, "distributor"),
    ]);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));
    const distributorMap = Object.fromEntries(distributors.map((d) => [d._id, d]));

    const rows = stocks
      .filter((s) => (Number(s.totalStock) || 0) > 0 && s.expiryDate)
      .map((s) => {
        const row = {
          stock_id: s._id,
          product_id: s.product_id,
          name: productMap[s.product_id]?.name || "Unknown",
          category: categoryMap[productMap[s.product_id]?.category_id]?.name || "",
          distributor: distributorMap[s.distributor_id]?.title || "",
          batchNumber: s.batchNumber,
          expiryDate: s.expiryDate,
          remaining: s.totalStock,
          bucket: expiryBucketOf(s.expiryDate, today),
        };
        if (showCost) row.costValue = (Number(s.purchasePrice) || 0) * (Number(s.totalStock) || 0);
        return row;
      })
      .filter((r) => r.bucket !== "ok")
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));

    const summary = { expiredCount: 0, criticalCount: 0, warningCount: 0 };
    if (showCost) Object.assign(summary, { expiredValue: 0, criticalValue: 0, warningValue: 0 });
    for (const r of rows) {
      summary[`${r.bucket}Count`] += 1;
      if (showCost) summary[`${r.bucket}Value`] += r.costValue;
    }
    res.status(200).json({ rows, summary, today, showCost });
  } catch (err) {
    logError("PHARMACY REPORTS - EXPIRY: ", err.message);
    res.status(500).json({ message: "Error building the expiry report", error: err.message });
  }
};

/**
 * Batches at or below their stock-warning threshold, or fully out of stock — aggregated per medicine
 * (a product can have several batches, each with its own threshold). A plain reorder-point check, no
 * money involved, so it is open to the same audience as the other pharmacist-facing reports.
 */
const getLowStockReport = async (req, res) => {
  try {
    if (!canViewReports(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view pharmacy reports." });
    }
    const key = scopeKey(req);
    const [stocks, products, categories] = await Promise.all([
      listByType(key, "stock"), listByType(key, "product"), listByType(key, "category"),
    ]);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));

    const byProduct = {};
    for (const s of stocks) {
      const p = productMap[s.product_id];
      if (!p) continue;
      const row = byProduct[p._id] || {
        product_id: p._id, name: p.name, category: categoryMap[p.category_id]?.name || "",
        remaining: 0, threshold: 0, batches: 0,
      };
      row.remaining += Number(s.totalStock) || 0;
      row.threshold += Number(s.stockWarning) || 0;
      row.batches += 1;
      byProduct[p._id] = row;
    }
    const rows = Object.values(byProduct)
      .map((r) => ({
        ...r,
        status: r.remaining <= 0 ? "out" : (r.remaining <= r.threshold ? "low" : "ok"),
        // A simple reorder-to-double-the-threshold suggestion — not a forecast, just a starting point.
        reorderSuggestion: Math.max(Math.ceil(r.threshold * 2 - r.remaining), 0),
      }))
      .filter((r) => r.status !== "ok")
      .sort((a, b) => (a.status === "out" ? 0 : 1) - (b.status === "out" ? 0 : 1) || a.name.localeCompare(b.name));

    res.status(200).json({
      rows,
      outCount: rows.filter((r) => r.status === "out").length,
      lowCount: rows.filter((r) => r.status === "low").length,
    });
  } catch (err) {
    logError("PHARMACY REPORTS - LOW STOCK: ", err.message);
    res.status(500).json({ message: "Error building the low-stock report", error: err.message });
  }
};

/**
 * Total value of medicine currently in hand, at what the hospital paid for it — Super-Admin-only (the
 * whole report IS cost data, so this refuses rather than redacts, same as `setStockPurchase`). Applies
 * to BOTH government and private hospitals: a government hospital still receives donated/budgeted drug
 * stock and must account for its value even though it never charges a patient for it.
 */
const getValuationReport = async (req, res) => {
  try {
    if (!canSeeCost(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view stock valuation." });
    }
    const key = scopeKey(req);
    const categoryId = `${req.query.category_id || ""}`.trim();
    const hospitalType = await getHospitalType(key);
    const [stocks, products, categories] = await Promise.all([
      listByType(key, "stock"), listByType(key, "product"), listByType(key, "category"),
    ]);
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));

    const byProduct = {};
    for (const s of stocks) {
      const p = productMap[s.product_id];
      if (!p) continue;
      if (categoryId && p.category_id !== categoryId) continue;
      const remaining = Number(s.totalStock) || 0;
      if (remaining <= 0) continue;
      const row = byProduct[p._id] || {
        product_id: p._id, name: p.name, category: categoryMap[p.category_id]?.name || "",
        remaining: 0, costValue: 0, retailValue: 0, batches: 0,
      };
      row.remaining += remaining;
      row.costValue += (Number(s.purchasePrice) || 0) * remaining;
      // Retail value only means anything in a private hospital — a government dispense has no price.
      row.retailValue += hospitalType === "private" ? (Number(s.retailPrice) || 0) * remaining : 0;
      row.batches += 1;
      byProduct[p._id] = row;
    }
    const rows = Object.values(byProduct).sort((a, b) => b.costValue - a.costValue);
    const totals = rows.reduce(
      (acc, r) => ({ remaining: acc.remaining + r.remaining, costValue: acc.costValue + r.costValue, retailValue: acc.retailValue + r.retailValue }),
      { remaining: 0, costValue: 0, retailValue: 0 }
    );
    res.status(200).json({ rows, totals, hospitalType });
  } catch (err) {
    logError("PHARMACY REPORTS - VALUATION: ", err.message);
    res.status(500).json({ message: "Error building the stock valuation report", error: err.message });
  }
};

/**
 * Revenue, cost and profit by medicine, for a government-vs-private-flexible Super Admin report. A
 * government hospital dispenses for free, so there is nothing to show — `applicable: false` with
 * empty rows, rather than a 403, so the screen can explain that plainly instead of looking broken.
 * Per-medicine figures are GROSS of any checkout discount/service fee (those apply to the whole sale,
 * not one line); `totals.netRevenue` is the true, already-net figure used elsewhere (the dashboard's
 * "Revenue Today"), so the two numbers are not expected to match exactly — noted in the response so the
 * UI can say so rather than let the discrepancy look like a bug.
 */
const getProfitReport = async (req, res) => {
  try {
    if (!canSeeCost(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view profit figures." });
    }
    const key = scopeKey(req);
    const hospitalType = await getHospitalType(key);
    const { startDate, endDate } = resolvePeriod(req.query);
    if (hospitalType !== "private") {
      return res.status(200).json({
        hospitalType, applicable: false, rows: [], bestSellers: [],
        totals: { grossRevenue: 0, cost: 0, grossProfit: 0, netRevenue: 0 },
        startDate, endDate,
      });
    }

    const [dispenses, stocks, products, categories] = await Promise.all([
      listByTypeInRange(key, "dispense", { startDate, endDate }),
      listByType(key, "stock"), listByType(key, "product"), listByType(key, "category"),
    ]);
    const stockMap = Object.fromEntries(stocks.map((s) => [s._id, s]));
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));
    const categoryMap = Object.fromEntries(categories.map((c) => [c._id, c]));
    const windowed = dispenses.filter((d) => inWindow(d.dispensedDate, startDate, endDate));

    const byProduct = {};
    let netRevenue = 0;
    for (const d of windowed) {
      netRevenue += netRevenueOf(d);
      for (const it of d.items || []) {
        const stock = stockMap[it.stock_id];
        const packing = Number(productMap[it.product_id]?.packing) || 1;
        const qty = Number(it.qty) || 0;
        // Same per-unit convention as the checkout math in pharmacyDispense.controller.js: retailPrice/
        // purchasePrice are per PACK, divided by `packing` for a "piece" line.
        const unitRetail = it.unit === "piece" ? (Number(stock?.retailPrice) || 0) / packing : (Number(stock?.retailPrice) || 0);
        const unitCost = it.unit === "piece" ? (Number(stock?.purchasePrice) || 0) / packing : (Number(stock?.purchasePrice) || 0);
        const pid = it.product_id;
        const row = byProduct[pid] || {
          product_id: pid, name: productMap[pid]?.name || it.productName || "Unknown",
          category: categoryMap[productMap[pid]?.category_id]?.name || "", qtyUnits: 0, revenue: 0, cost: 0,
        };
        row.qtyUnits += it.qtyUnits != null ? it.qtyUnits : (it.unit === "piece" ? qty : qty * packing);
        row.revenue += unitRetail * qty;
        row.cost += unitCost * qty;
        byProduct[pid] = row;
      }
    }
    const rows = Object.values(byProduct)
      .map((r) => ({ ...r, profit: r.revenue - r.cost }))
      .sort((a, b) => b.revenue - a.revenue);
    const totals = rows.reduce(
      (acc, r) => ({ grossRevenue: acc.grossRevenue + r.revenue, cost: acc.cost + r.cost, grossProfit: acc.grossProfit + r.profit }),
      { grossRevenue: 0, cost: 0, grossProfit: 0 }
    );
    totals.netRevenue = netRevenue;

    res.status(200).json({ hospitalType, applicable: true, rows, bestSellers: rows.slice(0, 10), totals, startDate, endDate });
  } catch (err) {
    logError("PHARMACY REPORTS - PROFIT: ", err.message);
    res.status(500).json({ message: "Error building the profit report", error: err.message });
  }
};

module.exports = { getStockSummary, getDashboard, getExpiryReport, getLowStockReport, getValuationReport, getProfitReport };
