const { v4: uuid } = require("uuid");
const {
    dbTransactions,
    dbStock,
    dbProducts,
    dbRefund,
    dbCounters,
} = require("../db/config");
const { logError } = require("../utils/logger");
const { createStockHistoryEntry } = require("./stockHistory.controller");

//
// Helpers
//
const getScopeKey = (user) => (user.role === "admin" ? user._id : user.adminId);

const generateRefundNumber = async () => {
    // mirrors your transaction ref strategy, but using last_refund_ref
    try {
        const idDocId = "id_counter";
        let doc;
        try {
            doc = await dbCounters.get(idDocId);
        } catch (_) {
            doc = { _id: idDocId, last_refund_ref: 0, last_transaction_ref: 0 };
        }
        const next = (Number(doc.last_refund_ref) || 0) + 1;
        doc.last_refund_ref = next;
        const res = await dbCounters.put(doc._rev ? doc : { ...doc, _rev: doc._rev });
        if (res && res.ok && !doc._rev) {
            // if it was a new doc without _rev, fetch to get rev and set again
            const fresh = await dbCounters.get(idDocId);
            fresh.last_refund_ref = next;
            await dbCounters.put(fresh);
        }
        return `R-${String(next).padStart(6, "0")}`;
    } catch (e) {
        // fallback to uuid short
        return `R-${uuid().slice(0, 8).toUpperCase()}`;
    }
};

const asCurrency = (n) => Math.round(Number(n || 0));

/**
 * Load a transaction by its id within admin scope,
 * using your transactions views design.
 */
const loadTransactionById = async (adminId, txId) => {
    // Prefer "byUserIdAndId" view from _design/transactions
    const result = await dbTransactions.query("transactions/byUserIdAndId", {
        key: [adminId, txId],
        include_docs: true,
        stale: false,
    });
    if (result.rows.length === 0) return null;
    return result.rows[0].doc;
};

/**
 * Upsert stock back-in using your stock views and math.
 * Supports unitType: 'product' (packs) and 'subUnit' (pieces).
 */
const addBackToStock = async ({ adminId, item, user }) => {
    const { stock_id, batchNumber, unitType, refundQty = 0, refundSubUnits = 0 } = item;

    // Locate the stock by [adminId, stockId, batch]
    const stockRes = await dbStock.query("stock/byUserIdStockIdAndBatch", {
        key: [adminId, stock_id, batchNumber],
        include_docs: true,
        stale: false,
    });
    if (stockRes.rows.length === 0) {
        throw new Error(`Stock not found for stock_id=${stock_id}, batch=${batchNumber}`);
    }
    const stockDoc = stockRes.rows[0].doc;

    // get product packing
    const productRes = await dbProducts.query("products/byUserIdAndId", {
        key: [adminId, stockDoc.product_id],
        include_docs: true,
        stale: false,
    });
    if (productRes.rows.length === 0) {
        throw new Error(`Product not found for product_id=${stockDoc.product_id}`);
    }
    const product = productRes.rows[0].doc;
    const packing = Number(product.packing || 1);

    const before = { ...stockDoc };

    if (unitType === "product") {
        stockDoc.totalStock = Number(stockDoc.totalStock || 0) + Number(refundQty || 0);
        stockDoc.totalPacking = packing > 0 ? stockDoc.totalStock * packing : 0;
    } else {
        // subUnit return in pieces
        const pieces = Number(refundSubUnits || 0);
        stockDoc.totalPacking = Number(stockDoc.totalPacking || 0) + pieces;
        // CRITICAL CHANGE: When adding back pieces, recalculate totalStock more precisely
        // It should be totalPacking / packing, then rounded if necessary (e.g., to 2 decimal places for partial packs)
        if (packing > 0) {
            stockDoc.totalStock = (stockDoc.totalPacking / packing);
            // Using parseFloat(toFixed(2)) to handle potential floating point errors and keep consistency
            stockDoc.totalStock = parseFloat(stockDoc.totalStock.toFixed(2));
        } else {
            // If packing is 0 or invalid, totalStock might remain as it was or needs specific handling
            // For now, assume packing > 0 for this path, or handle edge case.
            // If packing is 0, then a 'product' unit is essentially a 'piece' unit, and this path wouldn't be hit with good data.
            stockDoc.totalStock = Number(stockDoc.totalStock || 0);
        }
    }

    stockDoc.status = stockDoc.totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK";
    stockDoc.updatedAt = new Date().toISOString();
    stockDoc.updatedBy = user._id;

    await dbStock.put(stockDoc);

    // History: REFUND_IN
    await createStockHistoryEntry(
        stockDoc,
        before,
        "REFUND_IN",
        user,
        { refundQty, refundSubUnits, unitType, batchNumber },
        "Customer refund"
    );

    return stockDoc;
};

/**
 * Compute original-line price from transaction snapshot (never current stock price).
 * Also supports subUnit pricing using packing.
 */
const computeLineAmount = (txItem, { unitType, refundQty = 0, refundSubUnits = 0 }, orderDiscount = 0, orderSubTotal = 0) => {
    // Get the retail price and packing
    const retail = Number(txItem.retailPrice || txItem.price || 0);
    const itemTotalPrice = Number(txItem.totalPrice || 0); // Item's contribution to subtotal
    const packing = Number(txItem.product_packing || txItem.packing || 1);

    // Calculate this item's share of the order discount
    const itemDiscountShare = orderSubTotal > 0
        ? (itemTotalPrice / orderSubTotal) * orderDiscount
        : 0;

    // Actual price paid for this item after pro-rated discount
    const actualItemPrice = itemTotalPrice - itemDiscountShare;

    // Determine what was originally purchased
    const purchasedAsProduct = txItem.unitType === "product";
    const quantityPurchased = purchasedAsProduct
        ? Number(txItem.quantity || 1)
        : Number(txItem.subUnitCount ?? txItem.quantity ?? 1);

    // Calculate price per unit that was actually paid (after discount)
    const pricePerPurchasedUnit = quantityPurchased > 0
        ? actualItemPrice / quantityPurchased
        : 0;

    // Calculate refund based on what's being refunded
    if (unitType === "product") {
        // Refunding as packs
        if (purchasedAsProduct) {
            return asCurrency(pricePerPurchasedUnit * Number(refundQty || 0));
        } else {
            const pricePerPack = pricePerPurchasedUnit * packing;
            return asCurrency(pricePerPack * Number(refundQty || 0));
        }
    } else {
        // Refunding as pieces (subUnit)
        if (purchasedAsProduct) {
            const pricePerPiece = packing > 0 ? pricePerPurchasedUnit / packing : 0;
            return asCurrency(pricePerPiece * Number(refundSubUnits || 0));
        } else {
            return asCurrency(pricePerPurchasedUnit * Number(refundSubUnits || 0));
        }
    }
};

/**
 * Discount pro-rate (if you use order-level discount on the sale)
 * We allocate discount across refunded items proportionally.
 */
const prorateDiscount = (lines, tx) => {
    const orderDiscount = Number(tx?.discount || 0);
    if (!orderDiscount) return lines;

    const gross = lines.reduce((s, l) => s + l.lineAmountGross, 0) || 1;
    return lines.map((l) => {
        const share = (l.lineAmountGross / gross) * orderDiscount;
        const lineAmount = Math.max(0, l.lineAmountGross - share);
        return { ...l, discountShare: asCurrency(share), lineAmount: asCurrency(lineAmount) };
    });
};

// Controller actions
const createRefund = async (req, res) => {
    const adminId = getScopeKey(req.user);
    const txId = req.params.id;

    // Accept both {items, reason, notes} or raw array
    const payload = Array.isArray(req.body) ? { items: req.body } : (req.body || {});
    let { items = [], reason = "", notes = "", method = "" } = payload;

    try {
        const tx = await loadTransactionById(adminId, txId);
        if (!tx) return res.status(404).json({ message: "Transaction not found" });

        const txStatus = (tx.status || "").toLowerCase();
        if (!["paid", "refund"].includes(txStatus)) {
            return res.status(400).json({ message: "Only paid/refund transactions can be refunded" });
        }

        // Build purchase index & already-refunded counters from tx snapshot
        const purchIndex = new Map();
        for (const it of (tx.items || [])) {
            // Key by the ORIGINAL unitType of purchase
            const key = `${it.stock_id}::${it.batchNumber}::${it.unitType}`;

            const refunded = it.refunded || { productQty: 0, subUnitQty: 0 };
            const productPacking = Number(it.product_packing || 1); // Get packing from original item snapshot

            const purchasedProduct = it.unitType === "product" ? Number(it.quantity ?? it.qty ?? 0) : 0;
            const purchasedSubUnit = it.unitType === "subUnit" ? Number(it.quantity ?? it.subUnitCount ?? it.pieces ?? 0) : 0;

            // CRITICAL CHANGE: Calculate total pieces equivalent from original purchase
            const totalPurchasedPiecesEquivalent = (purchasedProduct * productPacking) + purchasedSubUnit;

            purchIndex.set(key, {
                txItem: it,
                purchasedProduct: purchasedProduct,
                purchasedPieces: totalPurchasedPiecesEquivalent, // Now accurately reflects pieces for pack items
                refundedProduct: Number(refunded.productQty || 0),
                refundedPieces: Number(refunded.subUnitQty || 0),
            });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ message: "Refund items are required" });
        }
        // Get order-level discount info
        const orderDiscount = Number(tx.discount || 0);
        const orderSubTotal = Number(tx.subTotal || 0);

        // Validate & price each refund line (with pro-rated discount)
        const prepared = items.map((r) => {
            const lookupUnitType = r.originalUnitType;
            const key = `${r.stock_id}::${r.batchNumber}::${lookupUnitType}`;
            const ref = purchIndex.get(key);

            if (!ref) {
                throw new Error(`Refund item lookup failed: Original sale item not found for stock_id=${r.stock_id}, batch=${r.batchNumber}, originalUnitType=${lookupUnitType}.`);
            }

            // Validate the refund quantity based on the REFUND unitType (r.unitType)
            if (r.unitType === "product") {
                const maxAvailablePacks = ref.purchasedProduct - ref.refundedProduct;
                const qty = Number(r.refundQty || 0);

                if (qty <= 0 || qty > maxAvailablePacks) {
                    throw new Error(`Invalid refund quantity. Available: ${maxAvailablePacks} packs`);
                }
            } else {
                const maxAvailablePieces = ref.purchasedPieces - ref.refundedPieces;
                const pcs = Number(r.refundSubUnits || 0);

                if (pcs <= 0 || pcs > maxAvailablePieces) {
                    throw new Error(`Invalid refund pieces. Available: ${maxAvailablePieces} pieces`);
                }
            }

            // Calculate line amount WITH pro-rated discount
            const lineAmountGross = computeLineAmount(ref.txItem, r, orderDiscount, orderSubTotal);
            return { ...r, ref, lineAmountGross, txItemSnapshot: ref.txItem };
        });

        // Discount already pro-rated in computeLineAmount, so just use lineAmountGross
        const linesValued = prepared.map((l) => {
            // Calculate individual item discount share for reporting
            const itemTotalPrice = Number(l.txItemSnapshot.totalPrice || 0);
            const itemDiscountShare = orderSubTotal > 0
                ? (itemTotalPrice / orderSubTotal) * orderDiscount
                : 0;

            return {
                ...l,
                discountShare: asCurrency(itemDiscountShare),
                lineAmount: l.lineAmountGross
            };
        });

        // === Refund totals (revenue/cost/profit) ===
        let refundRevenueGrossTotal = 0;
        let refundCostTotal = 0;

        for (const l of linesValued) {
            refundRevenueGrossTotal += Number(l.lineAmountGross || 0);

            // cost is computed from snapshot purchasePrice & packing
            const snap = l.txItemSnapshot || {};
            const packing = Number(snap.product_packing || snap.packing || 1);
            const purchase = Number(snap.purchasePrice || 0);

            if (l.unitType === "product") {
                refundCostTotal += purchase * Number(l.refundQty || 0);
            } else {
                const perPieceCost = packing > 0 ? purchase / packing : purchase;
                refundCostTotal += perPieceCost * Number(l.refundSubUnits || 0);
            }
        }

        refundRevenueGrossTotal = asCurrency(refundRevenueGrossTotal);
        refundCostTotal = asCurrency(refundCostTotal);
        const refundProfitTotal = asCurrency(refundRevenueGrossTotal - refundCostTotal);

        // Stock add-back
        for (const line of linesValued) {
            await addBackToStock({
                adminId,
                item: {
                    stock_id: line.stock_id,
                    batchNumber: line.batchNumber,
                    unitType: line.unitType,
                    refundQty: Number(line.refundQty || 0),
                    refundSubUnits: Number(line.refundSubUnits || 0),
                },
                user: req.user,
            });
        }

        // Build refund object for tx
        const refundId = uuid();
        const refundNumber = await generateRefundNumber();
        const refundObj = {
            refundId,
            refundNumber,
            createdAt: new Date().toISOString(),
            createdBy: req.user._id,
            reason,
            method, // optional
            notes,
            items: linesValued.map((l) => ({
                stock_id: l.stock_id,
                batchNumber: l.batchNumber,
                unitType: l.unitType,
                refundQty: Number(l.refundQty || 0),
                refundSubUnits: Number(l.refundSubUnits || 0),
                lineAmount: asCurrency(l.lineAmount),
                lineAmountGross: asCurrency(l.lineAmountGross),
                discountShare: asCurrency(l.discountShare || 0),
                product_name: l.txItemSnapshot.product_name,
                retailPrice: l.txItemSnapshot.retailPrice,
                product_packing: l.txItemSnapshot.product_packing,
                purchasePrice: Number(l.txItemSnapshot.purchasePrice || 0), // add snapshot cost for reporting
            })),
            refundTotal: asCurrency(linesValued.reduce((s, l) => s + Number(l.lineAmount || 0), 0)),
            refundRevenueGrossTotal,
            refundCostTotal,
            refundProfitTotal,
        };

        // Update tx counters
        tx.refunds = Array.isArray(tx.refunds) ? tx.refunds : [];
        tx.refunds.push(refundObj);

        for (const l of linesValued) {
            const tItem = l.ref.txItem;
            tItem.refunded = tItem.refunded || { productQty: 0, subUnitQty: 0 };
            if (l.unitType === "product") {
                tItem.refunded.productQty = Number(tItem.refunded.productQty || 0) + Number(l.refundQty || 0);
            } else {
                tItem.refunded.subUnitQty = Number(tItem.refunded.subUnitQty || 0) + Number(l.refundSubUnits || 0);
            }
        }

        // Totals and status
        const refundTotalNet = asCurrency(refundObj.refundTotal);
        tx.refundedTotal = asCurrency((tx.refundedTotal || 0) + refundTotalNet);
        tx.netGrandTotal = asCurrency((tx.grandTotal || 0) - (tx.refundedTotal || 0));
        tx.refundedCostTotal = asCurrency((tx.refundedCostTotal || 0) + refundCostTotal);
        tx.refundedProfitTotal = asCurrency((tx.refundedProfitTotal || 0) + refundProfitTotal);

        // 👇 NEW: reverse profit on transaction level (so reports are accurate)
        tx.totalProfit = asCurrency((tx.totalProfit || 0) - refundProfitTotal);

        if (refundTotalNet > 0) tx.status = "refund";
        tx.updatedAt = new Date().toISOString();

        await dbTransactions.put(tx);

        // Ledger doc (helps reports/statistics by refund date)
        const refundDoc = {
            _id: `refund-${refundId}`,
            type: "refund",
            adminId,
            transactionId: tx._id,
            orderNumber: tx.orderNumber,
            refundId,
            refundNumber,
            createdAt: refundObj.createdAt,
            createdBy: refundObj.createdBy,
            reason,
            method,
            notes,
            items: refundObj.items,
            refundTotal: refundTotalNet,
            refundRevenueGrossTotal,
            refundCostTotal,
            refundProfitTotal,
        };
        await dbRefund.put(refundDoc);

        return res.status(201).json({
            message: "Refund created",
            transaction: tx,
            refund: refundObj,
        });
    } catch (err) {
        logError("REFUND - CREATE: ", err.message);
        return res.status(400).json({ message: err.message });
    }
};

/**
 * GET /transactions/:id/refunds
 */
const getRefundsForTransaction = async (req, res) => {
    const adminId = getScopeKey(req.user);
    const txId = req.params.id;
    try {
        const tx = await loadTransactionById(adminId, txId);
        if (!tx) return res.status(404).json({ message: "Transaction not found" });
        return res.status(200).json({
            refunds: tx.refunds || [],
            refundedTotal: tx.refundedTotal || 0,
            netGrandTotal: tx.netGrandTotal ?? (tx.grandTotal || 0) - (tx.refundedTotal || 0),
        });
    } catch (err) {
        logError("REFUND - GET FOR TX: ", err.message);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * GET /refunds?createdBy=&startDate=&endDate=&page=&rows=&sortField=&sortOrder=&filter=
 * Mirrors your transactions report semantics.
 */
const listRefunds = async (req, res) => {
    try {
        const adminId = getScopeKey(req.user);
        const page = parseInt(req.query.page) || 0;
        const rows = parseInt(req.query.rows) || 10;
        const sortField = req.query.sortField || "createdAt";
        const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
        const filter = (req.query.filter || "").toLowerCase();
        const createdBy = req.query.createdBy || "";
        const startDate = req.query.startDate || "";
        const endDate = req.query.endDate || "";

        let refunds = [];

        // If precise range requested, use byAdminAndDate
        if (startDate || endDate) {
            const startKey = [adminId, startDate || ""];
            const endKey = [adminId, endDate || "\ufff0"];
            const r = await dbRefund.query("refunds/byAdminAndDate", {
                startkey: startKey,
                endkey: endKey,
                include_docs: true,
            });
            refunds = r.rows.map((row) => row.doc);
        } else {
            const r = await dbRefund.query("refunds/byAdminOrStaff", {
                key: adminId,
                include_docs: true,
            });
            refunds = r.rows.map((row) => row.doc);
        }

        // createdBy filter
        if (createdBy) {
            refunds = refunds.filter((d) => (d.createdBy || "").toString() === createdBy.toString());
        }

        // filter: orderNumber, refundNumber, reason
        if (filter) {
            refunds = refunds.filter((d) => {
                const s = (v) => (v || "").toString().toLowerCase();
                return (
                    s(d.orderNumber).includes(filter) ||
                    s(d.refundNumber).includes(filter) ||
                    s(d.reason).includes(filter)
                );
            });
        }

        // sort & paginate
        refunds = refunds.sort((a, b) => {
            const av = (a[sortField] || "").toString().toLowerCase();
            const bv = (b[sortField] || "").toString().toLowerCase();
            if (av < bv) return -1 * sortOrder;
            if (av > bv) return 1 * sortOrder;
            return 0;
        });
        const paged = refunds.slice(page * rows, (page + 1) * rows);

        // totals (for a small summary bar)
        const totalAmount = refunds.reduce((s, r) => s + Number(r.refundTotal || 0), 0);

        return res.status(200).json({
            refunds: paged,
            totalRefunds: refunds.length,
            summary: { totalAmount },
        });
    } catch (err) {
        logError("REFUND - LIST: ", err.message);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * POST /refunds/:refundId/void  (optional)
 * Reverses a refund (stock back OUT, roll back tx counters).
 */
const voidRefund = async (req, res) => {
    const adminId = getScopeKey(req.user);
    const refundId = req.params.refundId;

    try {
        // fetch ledger doc
        const r = await dbRefund.query("refunds/byAdminAndRefundId", {
            key: [adminId, refundId],
            include_docs: true,
        });
        if (r.rows.length === 0) return res.status(404).json({ message: "Refund not found" });
        const refundDoc = r.rows[0].doc;
        if (refundDoc.voidedAt) return res.status(400).json({ message: "Refund already voided" });

        // fetch the transaction
        const tx = await loadTransactionById(adminId, refundDoc.transactionId);
        if (!tx) return res.status(404).json({ message: "Transaction not found" });

        // Reverse stock: remove again what we had added
        for (const it of refundDoc.items || []) {
            // locate stock
            const stockRes = await dbStock.query("stock/byUserIdStockIdAndBatch", {
                key: [adminId, it.stock_id, it.batchNumber],
                include_docs: true,
                stale: false,
            });
            if (stockRes.rows.length === 0) continue; // non-blocking
            const stockDoc = stockRes.rows[0].doc;
            const before = { ...stockDoc };

            // packing info
            const productRes = await dbProducts.query("products/byUserIdAndId", {
                key: [adminId, stockDoc.product_id],
                include_docs: true,
                stale: false,
            });
            const product = productRes.rows[0]?.doc || {};
            const packing = Number(product.packing || 1);

            if (it.unitType === "product") {
                stockDoc.totalStock = Math.max(0, Number(stockDoc.totalStock || 0) - Number(it.refundQty || 0));
                stockDoc.totalPacking = packing > 0 ? stockDoc.totalStock * packing : 0;
            } else {
                stockDoc.totalPacking = Math.max(0, Number(stockDoc.totalPacking || 0) - Number(it.refundSubUnits || 0));
                stockDoc.totalStock = packing > 0 ? Math.floor(stockDoc.totalPacking / packing) : stockDoc.totalStock;
            }
            stockDoc.status = stockDoc.totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK";
            stockDoc.updatedAt = new Date().toISOString();
            stockDoc.updatedBy = req.user._id;

            await dbStock.put(stockDoc);

            await createStockHistoryEntry(
                stockDoc,
                before,
                "REFUND_VOID",
                req.user,
                { revertOfRefundId: refundId, qty: it.refundQty, subUnits: it.refundSubUnits, unitType: it.unitType },
                "Void refund"
            );
        }

        // Roll back accumulators on transaction
        tx.refunds = (tx.refunds || []).map((rf) => {
            if (rf.refundId !== refundId) return rf;
            return { ...rf, voidedAt: new Date().toISOString(), voidedBy: req.user._id };
        });

        // decrease totals
        const amount = Number(refundDoc.refundTotal || 0);
        tx.refundedTotal = Math.max(0, Number(tx.refundedTotal || 0) - amount);
        tx.netGrandTotal = Math.max(0, Number(tx.grandTotal || 0) - Number(tx.refundedTotal || 0));
        tx.updatedAt = new Date().toISOString();
        await dbTransactions.put(tx);

        // mark refund ledger as voided
        refundDoc.voidedAt = new Date().toISOString();
        refundDoc.voidedBy = req.user._id;
        await dbRefund.put(refundDoc);

        return res.status(200).json({ message: "Refund voided", transaction: tx, refund: refundDoc });
    } catch (err) {
        logError("REFUND - VOID: ", err.message);
        return res.status(500).json({ message: "Internal server error" });
    }
};

module.exports = {
    createRefund,
    getRefundsForTransaction,
    listRefunds,
    voidRefund,
};
