/**
 * @module Controllers/ReportsController
 * @description Sales Summary report + Daily Inventory Ledger
 *
 * Notes:
 * - Keeps response shape stable for the UI.
 * - Implements opening/stock-in/closing per agreed accounting rule.
 * - Adds a non-breaking alias `stockInQty` == `purchasesQty`.
 */

const {
    dbPatients,
    dbProducts,
    dbTransactions,
    dbStock,
    dbExpenses,
    dbRefund,
} = require("../db/config");
const { logError } = require("../utils/logger");
const {
    startOfDay,
    endOfDay,
    parseISO,
    format,
    addDays,
    differenceInCalendarDays,
    subDays,
    eachDayOfInterval,
} = require("date-fns");

// ---------- small helpers ----------
const number = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const nz = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const clampCost = (v) => Math.max(0, nz(v));
const safeLower = (v) => (v || "").toString().trim().toLowerCase();
const toISODate = (d) => format(d, "yyyy-MM-dd");

// Turn category values into a human label + a stable key
const normalizeCategory = (raw) => {
    if (!raw) return { key: "Uncategorized", label: "Uncategorized" };
    if (typeof raw === "string") {
        const label = raw.trim() || "Uncategorized";
        return { key: label, label };
    }
    if (Array.isArray(raw)) {
        const parts = raw
            .map((x) =>
                typeof x === "string"
                    ? x
                    : x?.name || x?.title || x?.label || x?.value || ""
            )
            .filter(Boolean);
        const label = parts.length ? parts.join(", ") : "Uncategorized";
        return { key: label, label };
    }
    const label =
        raw.name || raw.title || raw.label || raw.value || raw._id || "Uncategorized";
    const key = String(label);
    return { key, label: String(label) };
};

// Convert a line to "packs" using packing if it’s a subUnit line
const toPacks = (unitType, qtyPacks, pieces, packing) => {
    const pack = Math.max(1, nz(packing));
    if (safeLower(unitType) === "product") return nz(qtyPacks);
    // subUnit → fractional packs
    return pack > 0 ? nz(pieces) / pack : 0;
};

// ======================== SALES SUMMARY (unchanged) ========================
const salesReport = async (req, res) => {
    try {
        const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
        const { startDate, endDate, createdBy } = req.query;

        let start = startDate ? parseISO(startDate) : startOfDay(new Date());
        let end = endDate ? parseISO(endDate) : endOfDay(new Date());
        const endInclusiveForKeys = addDays(end, 1);

        const daysSpan = Math.max(
            1,
            differenceInCalendarDays(endOfDay(end), startOfDay(start)) + 1
        );
        const prevStart = startOfDay(subDays(start, daysSpan));
        const prevEnd = endOfDay(subDays(end, daysSpan));

        // ---------- fetch tx + refunds ----------
        const fetchRange = async (rangeStart, rangeEnd) => {
            const txResp = await dbTransactions.query("transactions/byDateRange", {
                startkey: [adminId, format(rangeStart, "yyyy-MM-dd")],
                endkey: [adminId, format(addDays(rangeEnd, 1), "yyyy-MM-dd")],
                include_docs: true,
                inclusive_end: true,
            });
            let txs = txResp.rows.map((r) => r.doc);

            txs = txs.filter((t) => {
                const status = safeLower(t?.status);
                if (status !== "paid") return false;
                if (!t?.createdAt) return false;
                const tMs = new Date(t.createdAt).getTime();
                if (tMs < startOfDay(rangeStart).getTime() || tMs > endOfDay(rangeEnd).getTime())
                    return false;
                if (createdBy) {
                    const createdByAny =
                        String(t?.createdBy || "") === String(createdBy) ||
                        String(t?.createdByUser?._id || "") === String(createdBy);
                    if (!createdByAny) return false;
                }
                return true;
            });
            return txs;
        };

        const txs = await fetchRange(start, end);
        const prevTxs = await fetchRange(prevStart, prevEnd);

        let refunds = [];
        try {
            const r = await dbRefund.query("refunds/byAdminAndDate", {
                startkey: [adminId, format(start, "yyyy-MM-dd")],
                endkey: [adminId, format(endInclusiveForKeys, "yyyy-MM-dd")],
                include_docs: true,
                inclusive_end: true,
            });
            refunds = (r.rows || []).map((x) => x.doc).filter((d) => {
                if (!d?.createdAt) return false;
                const ms = new Date(d.createdAt).getTime();
                return ms >= start.getTime() && ms <= end.getTime();
            });
        } catch (_) {
            refunds = [];
        }

        // ---------- lookups ----------
        const patientIds = [
            ...new Set(
                txs.map((t) => t.patient_id).filter((pid) => pid && pid !== "walk-in")
            ),
        ];
        const patientLookups = await Promise.all(
            patientIds.map((pid) =>
                dbPatients.query("patients/byUserIdAndId", {
                    key: [adminId, pid],
                    include_docs: true,
                })
            )
        ).catch(() => []);
        const patientsMap = patientLookups.reduce((acc, r) => {
            if (r && r.rows.length) acc[r.rows[0].id] = r.rows[0].doc;
            return acc;
        }, {});

        // ---------- accumulators ----------
        let grossRevenue = 0;
        let totalDiscount = 0;
        let totalItemsSold = 0;
        let totalCost = 0;

        let refundRevenue = 0;
        let refundQty = 0;
        let refundCost = 0;

        const byProduct = {};
        const byCategory = {};
        const byCustomer = {};
        const byHour = {};
        const byWeekday = {};

        const weekdayName = (d) => format(d, "EEE");

        // ---------- process sales ----------
        txs.forEach((t) => {
            const createdAt = new Date(t.createdAt);
            const items = Array.isArray(t.items) ? t.items : [];

            const orderGross = items.reduce((sum, it) => {
                const pack = Math.max(1, nz(it.packing || 1));
                const qty = toPacks(it.unitType, it.quantity, it.subUnitCount || it.pieces || 0, pack);
                return sum + nz(it.retailPrice) * qty;
            }, 0);
            const orderDiscount = nz(t.discount);
            totalDiscount += orderDiscount;

            const hour = format(createdAt, "HH");
            const wday = weekdayName(createdAt);
            byHour[hour] = (byHour[hour] || 0) + orderGross;
            byWeekday[wday] = (byWeekday[wday] || 0) + orderGross;

            const custKey = t.patient_id === "walk-in" ? "walk-in" : t.patient_id;
            if (!byCustomer[custKey]) {
                const p = patientsMap[custKey];
                byCustomer[custKey] = {
                    id: custKey,
                    name: custKey === "walk-in" ? "Walk-in" : p?.name || "Unknown",
                    phone: custKey === "walk-in" ? "" : p?.phone || "",
                    totalSpent: 0,
                    txCount: 0,
                };
            }
            byCustomer[custKey].txCount += 1;

            items.forEach((it) => {
                const pack = Math.max(1, nz(it.packing || 1));
                const qty = toPacks(it.unitType, it.quantity, it.subUnitCount || it.pieces || 0, pack);
                if (qty <= 0) return;

                const gross = nz(it.retailPrice) * qty;
                const share = orderGross > 0 ? orderDiscount * (gross / orderGross) : 0;
                const net = Math.max(0, gross - share);
                const cost = clampCost(it.purchasePrice) * qty;

                grossRevenue += gross;
                totalItemsSold += qty;
                totalCost += cost;
                byCustomer[custKey].totalSpent += net;

                const rawCat = it.category || "Uncategorized";
                const { key: catKey, label: catLabel } = normalizeCategory(rawCat);

                const pKey = `${it.stock_id}_${it.batchNumber || "N/A"}`;
                if (!byProduct[pKey]) {
                    byProduct[pKey] = {
                        product_name: it.product_name || "Unknown",
                        stock_id: it.stock_id,
                        batchNumber: it.batchNumber || "N/A",
                        quantity: 0,
                        revenue: 0,
                        cost: 0,
                    };
                }
                byProduct[pKey].quantity += qty;
                byProduct[pKey].revenue += gross;
                byProduct[pKey].cost += cost;

                if (!byCategory[catKey]) {
                    byCategory[catKey] = { category: catLabel, quantity: 0, revenue: 0 };
                }
                byCategory[catKey].quantity += qty;
                byCategory[catKey].revenue += gross;
            });
        });

        // ---------- process refunds ----------
        refunds.forEach((r) => {
            const items = Array.isArray(r.items) ? r.items : [];
            items.forEach((it) => {
                const pack = Math.max(1, nz(it.packing || 1));
                const qty = toPacks(it.unitType, it.refundQty, it.refundSubUnits, pack);
                if (qty <= 0) return;

                const gross = nz(it.retailPrice) * qty;
                const cost = clampCost(it.purchasePrice) * qty;

                refundRevenue += gross;
                refundQty += qty;
                refundCost += cost;

                totalItemsSold -= qty;
                totalCost -= cost;

                const pKey = `${it.stock_id}_${it.batchNumber || "N/A"}`;
                if (byProduct[pKey]) {
                    byProduct[pKey].quantity -= qty;
                    byProduct[pKey].revenue -= gross;
                    byProduct[pKey].cost -= cost;
                }

                const rawCat = it.category || "Uncategorized";
                const { key: catKey } = normalizeCategory(rawCat);
                if (byCategory[catKey]) {
                    byCategory[catKey].quantity -= qty;
                    byCategory[catKey].revenue -= gross;
                }
            });
        });

        // ---------- KPIs ----------
        const netSales = grossRevenue - (totalDiscount + refundRevenue);
        const grossProfit = netSales - totalCost;
        const numberOfTransactions = txs.length;
        const avgTxValue = numberOfTransactions
            ? Number((netSales / numberOfTransactions).toFixed(2))
            : 0;

        // ---------- response ----------
        return res.status(200).json({
            header: {
                businessName: req.user?.name || req.user?.clinicName || "Clinic",
                title: "Sales Summary Report",
                dateRange: `${format(start, "d MMM yyyy")} – ${format(end, "d MMM yyyy")}`,
                generatedAt: format(new Date(), "yyyy-MM-dd HH:mm:ss"),
            },
            keyMetrics: {
                totalSalesRevenue: Number(grossRevenue.toFixed(2)),
                totalDiscountsOrReturns: Number((totalDiscount + refundRevenue).toFixed(2)),
                netSales: Number(netSales.toFixed(2)),
                numberOfTransactions,
                averageTransactionValue: avgTxValue,
                totalItemsSold,
                refundRevenue: Number(refundRevenue.toFixed(2)),
                refundQty,
                refundCost: Number(refundCost.toFixed(2)),
            },
            breakdowns: {
                byProduct: Object.values(byProduct),
                byCategory: Object.values(byCategory),
                byCustomer: Object.values(byCustomer),
            },
        });
    } catch (err) {
        console.error("Error generating sales report:", err);
        logError("REPORTS CONTROLLER - SALES SUMMARY: ", err);
        return res.status(500).json({ message: "Internal server error" });
    }
};

// ======================== DAILY INVENTORY (Sold/Returns/GP only) ========================
const dailyInventoryLedger = async (req, res) => {
    try {
        const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;

        const {
            startDate,
            endDate,
            search = "",
            staff = "",
            distributor = "",
            category = "",
            company = "",
            product = "", // 🆕 NEW: Product filter parameter
            page = 0,
            rows = 10,
        } = req.query;

        // ---- date window (inclusive)
        const endDefault = endDate ? parseISO(endDate) : endOfDay(new Date());
        const startDefault = startDate
            ? parseISO(startDate)
            : startOfDay(subDays(endDefault, 29));

        const start = startOfDay(startDefault);
        const end = endOfDay(endDefault);
        const days = eachDayOfInterval({ start, end }).map((d) => toISODate(d));

        // ---- candidate stock docs (batch-aware rows)
        const stockRes = await dbStock.query("stock/byAdminOrStaff", {
            key: adminId,
            include_docs: true,
        });
        let stocks = (stockRes.rows || []).map((r) => r.doc);

        // ---- text + facet filtering (category/company/distributor/product)
        const q = safeLower(search);
        const catQ = safeLower(category);
        const compQ = safeLower(company);
        const distQ = distributor ? String(distributor) : "";
        const prodQ = safeLower(product); // 🆕 NEW: Product filter query

        stocks = stocks.filter((s) => {
            if (distQ && String(s.distributor_id) !== distQ) return false;

            if (catQ) {
                const catIdOk =
                    String(s.product?.category?.id || s.product?.category_id || "") ===
                    String(category);
                const catNameOk = safeLower(s.product?.category?.name) === catQ;
                if (!catIdOk && !catNameOk) return false;
            }

            if (compQ && safeLower(s.product?.company) !== compQ) return false;

            // 🆕 NEW: Product name filter
            // This will match product name (case-insensitive)
            // Shows all batches/companies with matching product name
            if (prodQ) {
                const productNameMatch = safeLower(s.product?.name) === prodQ;
                if (!productNameMatch) return false;
            }

            if (!q) return true;

            const hay = [
                s.product?.name,
                s.product?.formula,
                s.product?.company,
                s.batchNumber,
                s.product?.category?.name,
                s.distributor?.title,
            ]
                .map(safeLower)
                .join(" ");
            return hay.includes(q);
        });

        // ... rest of the code remains EXACTLY the same
        // (no changes needed below this point)

        const stockByAll = new Map(stocks.map((s) => [s._id, s]));
        const packingOf = (sid) => Math.max(1, nz(stockByAll.get(sid)?.product?.packing || 1));

        const txResp = await dbTransactions.query("transactions/byDateRange", {
            startkey: [adminId, toISODate(start)],
            endkey: [adminId, toISODate(addDays(end, 1))],
            include_docs: true,
            inclusive_end: true,
        });
        let txs = (txResp.rows || []).map((r) => r.doc);

        txs = txs.filter((t) => {
            const status = safeLower(t?.status);
            if (status !== "paid") return false;
            const tms = new Date(t.createdAt).getTime();
            if (tms < start.getTime() || tms > end.getTime()) return false;
            if (staff) {
                const createdByAny =
                    String(t?.createdBy || "") === String(staff) ||
                    String(t?.createdByUser?._id || "") === String(staff);
                if (!createdByAny) return false;
            }
            return true;
        });

        let refunds = [];
        try {
            const r = await dbRefund.query("refunds/byAdminAndDate", {
                startkey: [adminId, toISODate(start)],
                endkey: [adminId, toISODate(addDays(end, 1))],
                include_docs: true,
                inclusive_end: true,
            });
            refunds = (r.rows || []).map((x) => x.doc).filter((d) => {
                if (!d?.createdAt) return false;
                const ms = new Date(d.createdAt).getTime();
                return ms >= start.getTime() && ms <= end.getTime();
            });
        } catch (_) {
            refunds = [];
        }

        const dailySales = {};
        for (const t of txs) {
            const day = toISODate(new Date(t.createdAt));
            const items = Array.isArray(t.items) ? t.items : [];

            const orderGross = items.reduce((sum, it) => {
                const pack = packingOf(it.stock_id);
                const qty = toPacks(
                    it.unitType,
                    it.quantity,
                    it.subUnitCount || it.pieces || 0,
                    pack
                );
                return sum + nz(it.retailPrice) * qty;
            }, 0);
            const orderDiscount = nz(t.discount);

            for (const it of items) {
                if (!stockByAll.has(it.stock_id)) continue;

                const pack = packingOf(it.stock_id);
                const qty = toPacks(
                    it.unitType,
                    it.quantity,
                    it.subUnitCount || it.pieces || 0,
                    pack
                );
                if (qty <= 0) continue;

                const gross = nz(it.retailPrice) * qty;
                const share = orderGross > 0 ? orderDiscount * (gross / orderGross) : 0;
                const net = Math.max(0, gross - share);

                const costEach = nz(it.purchasePrice);
                const cost = costEach * qty;

                dailySales[day] = dailySales[day] || {};
                const cur = dailySales[day][it.stock_id] || {
                    qty: 0,
                    gross: 0,
                    net: 0,
                    cost: 0,
                };
                dailySales[day][it.stock_id] = {
                    qty: cur.qty + qty,
                    gross: cur.gross + gross,
                    net: cur.net + net,
                    cost: cur.cost + cost,
                };
            }
        }

        const dailyReturns = {};
        for (const r of refunds) {
            const day = toISODate(new Date(r.createdAt));
            for (const it of r.items || []) {
                if (!stockByAll.has(it.stock_id)) continue;
                const pack = packingOf(it.stock_id);
                const qty = toPacks(
                    it.unitType,
                    it.refundQty,
                    it.refundSubUnits,
                    pack
                );
                if (qty <= 0) continue;
                dailyReturns[day] = dailyReturns[day] || {};
                dailyReturns[day][it.stock_id] =
                    nz(dailyReturns[day][it.stock_id]) + qty;
            }
        }

        const minSaleAmt = Number.isFinite(Number(req.query.minSaleAmount))
            ? Number(req.query.minSaleAmount)
            : 1;

        const hasMinSale = (sid) => {
            let sum = 0;
            for (const d of days) {
                sum += nz(dailySales[d]?.[sid]?.gross);
                if (sum >= minSaleAmt) return true;
            }
            return false;
        };

        const soldStocks = stocks.filter((s) => hasMinSale(s._id));

        const startIdx = Number(page) * Number(rows);
        const pageStocks = soldStocks.slice(startIdx, startIdx + Number(rows));

        const grandAll = {
            salesQty: 0,
            returnsQty: 0,
            grossSales: 0,
            cogs: 0,
            grossProfit: 0,
        };

        for (const s of soldStocks) {
            let productTotals = {
                salesQty: 0,
                returnsQty: 0,
                grossSales: 0,
                cogs: 0,
                grossProfit: 0,
            };
            for (const d of days) {
                const sale = dailySales[d]?.[s._id];
                productTotals.salesQty += nz(sale?.qty);
                productTotals.returnsQty += nz(dailyReturns[d]?.[s._id]);
                productTotals.grossSales += nz(sale?.gross);
                productTotals.cogs += nz(sale?.cost);
                productTotals.grossProfit += nz(sale?.gross) - nz(sale?.cost);
            }
            grandAll.salesQty += productTotals.salesQty;
            grandAll.returnsQty += productTotals.returnsQty;
            grandAll.grossSales += productTotals.grossSales;
            grandAll.cogs += productTotals.cogs;
            grandAll.grossProfit += productTotals.grossProfit;
        }

        const rowsOut = [];
        for (const s of pageStocks) {
            const dayCells = [];
            let productTotals = {
                salesQty: 0,
                returnsQty: 0,
                grossSales: 0,
                cogs: 0,
                grossProfit: 0,
            };

            for (const d of days) {
                const sale = dailySales[d]?.[s._id];
                const salesQty = nz(sale?.qty);
                const returnsQty = nz(dailyReturns[d]?.[s._id]);

                productTotals.salesQty += salesQty;
                productTotals.returnsQty += returnsQty;
                productTotals.grossSales += nz(sale?.gross);
                productTotals.cogs += nz(sale?.cost);
                productTotals.grossProfit += nz(sale?.gross) - nz(sale?.cost);

                dayCells.push({
                    date: d,
                    salesQty: Number(salesQty.toFixed(4)),
                    returnsQty: Number(returnsQty.toFixed(4)),
                    grossSales: Number(nz(sale?.gross).toFixed(2)),
                    cogs: Number(nz(sale?.cost).toFixed(2)),
                    grossProfit: Number((nz(sale?.gross) - nz(sale?.cost)).toFixed(2)),
                });
            }

            rowsOut.push({
                stock_id: s._id,
                product: {
                    id: s.product_id,
                    name: s.product?.name,
                    formula: s.product?.formula,
                    company: s.product?.company,
                    packing: s.product?.packing,
                    category: s.product?.category?.name,
                },
                distributor: s.distributor
                    ? {
                        id: s.distributor._id || s.distributor_id,
                        title: s.distributor.title,
                    }
                    : null,
                batchNumber: s.batchNumber,
                days: dayCells,
                totals: {
                    salesQty: Number(productTotals.salesQty.toFixed(4)),
                    returnsQty: Number(productTotals.returnsQty.toFixed(4)),
                    grossSales: Number(productTotals.grossSales.toFixed(2)),
                    cogs: Number(productTotals.cogs.toFixed(2)),
                    grossProfit: Number(productTotals.grossProfit.toFixed(2)),
                },
            });
        }

        return res.status(200).json({
            header: {
                title: "Daily Inventory",
                dateRange: `${toISODate(start)} – ${toISODate(end)}`,
                generatedAt: format(new Date(), "yyyy-MM-dd HH:mm:ss"),
            },
            columns: ["Product", ...days],
            rows: rowsOut,
            grandTotals: {
                salesQty: Number(grandAll.salesQty.toFixed(4)),
                returnsQty: Number(grandAll.returnsQty.toFixed(4)),
                grossSales: Number(grandAll.grossSales.toFixed(2)),
                cogs: Number(grandAll.cogs.toFixed(2)),
                grossProfit: Number(grandAll.grossProfit.toFixed(2)),
            },
            paging: {
                page: Number(page),
                rows: Number(rows),
                totalStocks: soldStocks.length,
            },
        });
    } catch (err) {
        logError("REPORT - DAILY INVENTORY (simple): ", err.message);
        console.error(err);
        return res
            .status(500)
            .json({ message: "Error generating inventory", error: err.message });
    }
};

module.exports = {
    salesReport,
    dailyInventoryLedger,
};
