/**
 * @module Controllers/PharmacyDispense
 * Dispensing medicine against a real, already-registered HRMS patient — no walk-ins. Government
 * hospital: free, no money field. Private hospital: sums retailPrice x qty from the stock batches
 * used. Stock is deducted from the batch at the moment of dispense (regularStock first, then
 * bonusStock). See development-utils/Pharmacy-Module-Plan.md.
 */
const { dbPharmacy, dbPatients, dbSettings } = require("../db/config");
const { v4: uuid } = require("uuid");
const { logError } = require("../utils/logger");
const { can } = require("../pharmacy/authorization/access");
const { scopeKey, findOwnedDoc, listByTypeInRange, countByTypeInRange, bumpTotalCount } = require("./pharmacyCatalog.controller");
const { computeStockTotals, recordStockHistory } = require("./pharmacyStock.controller");

const canDispense = (user) => can(user, "pharmacy.dispense.create");
const canViewDispense = (user) =>
  can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create") || can(user, "pharmacy.reports.view");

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

/** Clamp to [0, max], defaulting to `fallback` when `raw` is blank/NaN. */
const clampedAmount = (raw, fallback, max) => {
  const n = raw === undefined || raw === "" || raw === null ? fallback : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 0), max);
};

/**
 * Private-hospital checkout math only — government stays free with no money fields at all. A
 * discount (percent or flat amount) and a flat service fee apply on top of the summed line totals;
 * `amountPaid` defaults to the full net amount so a caller that never sends these new fields (the
 * original Phase-3 dispense flow) behaves exactly as before — paid in full, no discount, no fee.
 * Whatever is left unpaid becomes `amountDue`, settled later via `settleDispense`.
 */
const computeCheckout = (grossAmount, body) => {
  const discountType = body.discountType === "percent" ? "percent" : body.discountType === "amount" ? "amount" : "none";
  const discountValueRaw = Number(body.discountValue) || 0;
  const discountAmount =
    discountType === "percent" ? Math.min(Math.max(discountValueRaw, 0), 100) / 100 * grossAmount
    : discountType === "amount" ? Math.min(Math.max(discountValueRaw, 0), grossAmount)
    : 0;
  const serviceFee = Math.max(Number(body.serviceFee) || 0, 0);
  const netAmount = Math.max(grossAmount - discountAmount + serviceFee, 0);
  const amountPaid = clampedAmount(body.amountPaid, netAmount, netAmount);
  const amountDue = Math.max(netAmount - amountPaid, 0);
  const paymentMethod = ["cash", "bank_transfer", "digital_wallet"].includes(body.paymentMethod) ? body.paymentMethod : "cash";
  const paymentStatus = amountDue <= 0 ? "paid" : amountPaid > 0 ? "partial" : "unpaid";
  return { discountType, discountValue: discountValueRaw, discountAmount, serviceFee, grossAmount, netAmount, amountPaid, amountDue, paymentMethod, paymentStatus };
};

/**
 * Deduct `qtyUnits` individual units (e.g. tablets) from a stock batch. Loose stock (`subQuantity`)
 * is used first; once it runs out, whole packs are broken open (regularStock first, then bonusStock)
 * and whatever is left over from the broken pack goes back into `subQuantity` as loose stock. This is
 * what lets a pharmacist dispense "10 tablets" out of a 20-tablet pack and leaves the other 10 as loose
 * stock for the next patient, instead of only ever selling whole packs.
 */
const deduct = (stock, qtyUnits, packing) => {
  let remaining = qtyUnits;
  let subQuantity = stock.subQuantity || 0;
  let regularStock = stock.regularStock;
  let bonusStock = stock.bonusStock;

  const fromLoose = Math.min(subQuantity, remaining);
  subQuantity -= fromLoose;
  remaining -= fromLoose;

  while (remaining > 0 && (regularStock > 0 || bonusStock > 0)) {
    if (regularStock > 0) regularStock -= 1;
    else bonusStock -= 1;
    const takeFromPack = Math.min(packing, remaining);
    remaining -= takeFromPack;
    subQuantity += packing - takeFromPack; // leftover from the broken pack becomes loose stock
  }

  const looseAsPacks = packing > 0 ? subQuantity / packing : 0;
  const totalStock = regularStock + bonusStock + looseAsPacks;
  return { regularStock, bonusStock, subQuantity, totalStock, totalPacking: Math.round(packing * totalStock) };
};

const createDispense = async (req, res) => {
  try {
    if (!canDispense(req.user)) {
      return res.status(403).json({ message: "You do not have permission to dispense medicine." });
    }
    const key = scopeKey(req);
    const patientId = `${req.body.patient_id || ""}`.trim();
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (!patientId) return res.status(400).json({ message: "A patient is required.", field: "patient_id" });
    if (items.length === 0) return res.status(400).json({ message: "Add at least one medicine to dispense.", field: "items" });

    const patientResult = await dbPatients.query("patients/byUserIdAndId", { key: [key, patientId], include_docs: true });
    const patient = patientResult.rows[0]?.doc;
    if (!patient) return res.status(404).json({ message: "Patient not found.", field: "patient_id" });

    const hospitalType = await getHospitalType(key);

    // Validate every line up front — no partial dispense if a later line fails. Quantity is entered as
    // whole "pack" (box/strip) or loose "piece" (tablet/capsule/ml) — converted to individual units
    // (qtyUnits) for stock-checking and deduction either way, so a 10-tablet dose can be dispensed out
    // of a 20-tablet pack without forcing the whole pack to be sold. Several lines MAY reference the
    // SAME batch (e.g. "1 pack" + "5 loose tablets" of one batch in a single sale) — each stock doc is
    // fetched once (`stockCache`) and `qtyUnitsByStock` tracks the running total requested against it,
    // so the check below is against what the batch actually has left after every OTHER line in this
    // same request, not just this one line against the original snapshot. Products are looked up the
    // same way (`productCache`, one indexed get per distinct medicine actually referenced) rather than
    // fetching the whole catalogue on every dispense — the catalogue can run into the thousands, while
    // a single sale only ever touches a handful of medicines.
    const stockCache = {};
    const getStockCached = async (id) => {
      if (!(id in stockCache)) stockCache[id] = await findOwnedDoc(key, "stock", id);
      return stockCache[id];
    };
    const productCache = {};
    const getProductCached = async (id) => {
      if (!(id in productCache)) productCache[id] = await findOwnedDoc(key, "product", id);
      return productCache[id];
    };
    const lines = [];
    const qtyUnitsByStock = {};
    for (const it of items) {
      const qty = Number(it.qty) || 0;
      const unit = it.unit === "piece" ? "piece" : "pack";
      if (qty <= 0) return res.status(400).json({ message: "Quantity must be greater than zero.", field: "items" });
      const stock = await getStockCached(it.stock_id);
      if (!stock) return res.status(404).json({ message: "A selected stock batch was not found.", field: "items" });
      const product = await getProductCached(stock.product_id);
      const packing = Number(product?.packing) || 1;
      const qtyUnits = Math.round(unit === "piece" ? qty : qty * packing);
      const requestedSoFar = (qtyUnitsByStock[it.stock_id] || 0) + qtyUnits;
      qtyUnitsByStock[it.stock_id] = requestedSoFar;
      if (requestedSoFar > stock.totalPacking) {
        const name = product?.name || "Medicine";
        return res.status(400).json({ message: `Only ${stock.totalPacking} unit(s) of ${name} left in batch ${stock.batchNumber}.`, field: "items" });
      }
      lines.push({ stock, qty, unit, qtyUnits, packing, product });
    }

    const dispensedItems = [];
    let totalAmount = 0;
    // Deduct cumulatively per batch: a second line for the same stock_id deducts from the FIRST line's
    // result (`runningStock`), not from the original snapshot again — otherwise two lines of the same
    // batch would each independently "spend" from the same starting total and the later write would
    // silently clobber the earlier one instead of both counting.
    const runningStock = {};
    for (const { stock, qty, unit, qtyUnits, packing, product } of lines) {
      const current = runningStock[stock._id] || stock;
      const updatedTotals = deduct(current, qtyUnits, packing);
      const updatedStock = {
        ...current,
        ...updatedTotals,
        status: updatedTotals.totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
        updatedBy: req.user._id,
        updatedAt: new Date().toISOString(),
      };
      runningStock[stock._id] = updatedStock;

      const packPrice = hospitalType === "private" ? Number(stock.retailPrice) || 0 : 0;
      const unitPrice = unit === "piece" ? packPrice / packing : packPrice;
      const lineTotal = unitPrice * qty;
      totalAmount += lineTotal;
      dispensedItems.push({
        product_id: stock.product_id,
        productName: product?.name || "",
        category_id: product?.category_id || "",
        stock_id: stock._id,
        batchNumber: stock.batchNumber,
        qty,
        unit,
        qtyUnits,
        unitPrice,
        lineTotal,
        packing,
        refundedQtyUnits: 0,
      });
    }
    // Persist each distinct batch's FINAL state once — not once per line — with a single stockhistory
    // entry against its original snapshot, so two lines of one batch read as one DISPENSE event.
    for (const [stockId, updatedStock] of Object.entries(runningStock)) {
      await dbPharmacy.put(updatedStock);
      await recordStockHistory(key, req.user, { stock: updatedStock, previous: stockCache[stockId], action: "DISPENSE" });
    }

    const now = new Date().toISOString();
    // Discount / service fee / partial-payment (khata) checkout math — private hospitals only. A
    // government dispense stays free with none of these fields (see computeCheckout's own comment).
    const checkout = hospitalType === "private" ? computeCheckout(totalAmount, req.body) : null;
    const dispense = {
      _id: uuid(),
      type: "dispense",
      patient_id: patient._id,
      patientRef: patient.patient_id,
      patientName: patient.name,
      items: dispensedItems,
      hospitalType,
      totalAmount, // kept for backward compatibility: the gross, pre-discount/fee sum
      ...(checkout || {}),
      payments: checkout && checkout.amountPaid > 0
        ? [{ amount: checkout.amountPaid, method: checkout.paymentMethod, note: "At checkout", recordedBy: req.user._id, recordedAt: now }]
        : [],
      refundedAmount: 0,
      dispensedBy: req.user._id,
      dispensedByName: req.user.name || req.user.username || "",
      dispensedAt: now,
      dispensedDate: now.slice(0, 10), // YYYY-MM-DD, for day/month/year reports
      createdAt: now,
    };
    if (req.user.role !== "admin") dispense.admin = req.user.adminId;
    await dbPharmacy.put(dispense);
    bumpTotalCount(key, "dispense", 1);

    res.status(201).json({ message: "Medicine dispensed successfully", dispense });
  } catch (err) {
    logError("PHARMACY DISPENSE - CREATE: ", err.message);
    res.status(500).json({ message: "Error dispensing medicine", error: err.message });
  }
};

const getDispenses = async (req, res) => {
  try {
    if (!canViewDispense(req.user)) {
      return res.status(403).json({ message: "You do not have permission to view dispense records." });
    }
    const key = scopeKey(req);
    const startDate = `${req.query.startDate || ""}`.trim();
    const endDate = `${req.query.endDate || ""}`.trim();
    const categoryId = `${req.query.category_id || ""}`.trim();
    const filter = `${req.query.filter || ""}`.trim().toLowerCase();

    // Indexed by date (server/designDocs/pharmacy.design.js: byAdminTypeAndDate) — bounds the scan to
    // the requested window instead of fetching every dispense record this admin has ever written. With
    // no category/text filter this also pages straight off that same index (same DB-side skip/limit
    // the Patients/Products/Stock lists use), since a broad window (a whole year, say) can still mean
    // thousands of rows — only category/text search still needs the whole window in memory to filter.
    if (!categoryId && !filter) {
      const page = Math.max(parseInt(req.query.page) || 0, 0);
      const rows = Math.max(parseInt(req.query.rows) || 10, 1);
      const [records, dispensesCount] = await Promise.all([
        listByTypeInRange(key, "dispense", { startDate, endDate, skip: page * rows, limit: rows }),
        countByTypeInRange(key, "dispense", { startDate, endDate }),
      ]);
      return res.status(200).json({ dispenses: records, dispensesCount });
    }

    let records = await listByTypeInRange(key, "dispense", { startDate, endDate });
    if (categoryId) records = records.filter((d) => (d.items || []).some((i) => i.category_id === categoryId));
    if (filter) {
      records = records.filter(
        (d) =>
          d.patientName?.toLowerCase().includes(filter) ||
          d.patientRef?.toLowerCase().includes(filter) ||
          (d.items || []).some((i) => i.productName?.toLowerCase().includes(filter))
      );
    }
    res.status(200).json({ dispenses: records, dispensesCount: records.length });
  } catch (err) {
    logError("PHARMACY DISPENSE - GET: ", err.message);
    res.status(500).json({ message: "Error fetching dispense records", error: err.message });
  }
};

/**
 * Return some or all of a dispense's items to stock (government: pure stock reversal; private: also
 * reverses the money, at the same per-unit price the patient was actually charged — never today's
 * price, so the refund can never drift from what was collected). Partial refunds are allowed: each
 * item tracks its own `refundedQtyUnits` so a second refund on the same dispense can't exceed what is
 * still outstanding. The exact batch the item came from must still exist — a batch, once sold from,
 * is expected to stay around for this reason (deleting one that still has dispense history is a
 * separate, pre-existing gap this does not attempt to close).
 */
const refundDispense = async (req, res) => {
  try {
    if (!canDispense(req.user)) return res.status(403).json({ message: "You do not have permission to process a refund." });
    const key = scopeKey(req);
    const dispense = await findOwnedDoc(key, "dispense", req.params.id);
    if (!dispense) return res.status(404).json({ message: "Dispense record not found." });

    const requested = Array.isArray(req.body.items) ? req.body.items : [];
    if (requested.length === 0) return res.status(400).json({ message: "Select at least one item to refund.", field: "items" });
    const reason = `${req.body.reason || ""}`.trim();

    // Identify each original line by its own position in dispense.items, NOT by stock_id — a dispense
    // can carry more than one line for the SAME batch (e.g. "1 pack" + "5 loose tablets" sold in one
    // visit), so stock_id alone can't tell those two lines apart (it used to, and silently let a
    // refund target the wrong line, or drop one of two same-batch lines entirely).
    const stockCache = {};
    const getStockCached = async (id) => {
      if (!(id in stockCache)) stockCache[id] = await findOwnedDoc(key, "stock", id);
      return stockCache[id];
    };
    const lines = [];
    const refundedSoFarByIndex = {}; // guards two requested lines from over-refunding the same original line
    for (const r of requested) {
      const qty = Number(r.qty) || 0;
      if (qty <= 0) return res.status(400).json({ message: "Quantity must be greater than zero.", field: "items" });
      const idx = Number(r.itemIndex);
      const original = Number.isInteger(idx) ? dispense.items[idx] : undefined;
      if (!original) return res.status(400).json({ message: "That item was not part of this dispense.", field: "items" });
      const unit = r.unit === "piece" ? "piece" : original.unit;
      const qtyUnits = Math.round(unit === "piece" ? qty : qty * (original.packing || 1));
      const alreadyRefunded = (original.refundedQtyUnits || 0) + (refundedSoFarByIndex[idx] || 0);
      if (qtyUnits > original.qtyUnits - alreadyRefunded) {
        return res.status(400).json({ message: `Only ${original.qtyUnits - alreadyRefunded} unit(s) of ${original.productName} left to refund.`, field: "items" });
      }
      refundedSoFarByIndex[idx] = (refundedSoFarByIndex[idx] || 0) + qtyUnits;
      const stock = await getStockCached(original.stock_id);
      if (!stock) return res.status(400).json({ message: `${original.productName}'s batch no longer exists — stock cannot be returned to it.`, field: "items" });
      lines.push({ original: { ...original, idx }, stock, qty, unit, qtyUnits });
    }

    const refundedItems = [];
    let refundTotal = 0;
    const itemUpdates = {};
    // Accumulate cumulatively per batch, same reasoning as createDispense: two refund lines can point
    // at the same physical stock_id (refunding both the pack-line and the loose-line of one batch in
    // one call), and each must stack onto the other's result, not both start from the same snapshot.
    const runningStock = {};
    const packingCache = {};
    for (const { original, stock, qty, unit, qtyUnits } of lines) {
      const current = runningStock[stock._id] || stock;
      if (!(stock._id in packingCache)) {
        const product = await findOwnedDoc(key, "product", stock.product_id);
        packingCache[stock._id] = Number(product?.packing) || original.packing || 1;
      }
      const packing = packingCache[stock._id];
      const newSubQuantity = (current.subQuantity || 0) + qtyUnits;
      const updatedTotals = computeStockTotals(packing, current.regularStock, current.bonusStock, newSubQuantity);
      const updatedStock = {
        ...current,
        subQuantity: newSubQuantity,
        ...updatedTotals,
        status: updatedTotals.totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
        updatedBy: req.user._id,
        updatedAt: new Date().toISOString(),
      };
      runningStock[stock._id] = updatedStock;

      const lineTotal = original.unitPrice * qty;
      refundTotal += lineTotal;
      itemUpdates[original.idx] = (itemUpdates[original.idx] || 0) + qtyUnits;
      refundedItems.push({
        product_id: original.product_id, productName: original.productName, stock_id: original.stock_id,
        batchNumber: original.batchNumber, qty, unit, qtyUnits, unitPrice: original.unitPrice, lineTotal,
      });
    }
    for (const [stockId, updatedStock] of Object.entries(runningStock)) {
      await dbPharmacy.put(updatedStock);
      await recordStockHistory(key, req.user, { stock: updatedStock, previous: stockCache[stockId], action: "RETURN_TO_STOCK", reason });
    }

    const now = new Date().toISOString();
    const refund = {
      _id: uuid(),
      type: "refund",
      dispense_id: dispense._id,
      patient_id: dispense.patient_id,
      patientRef: dispense.patientRef,
      patientName: dispense.patientName,
      hospitalType: dispense.hospitalType,
      items: refundedItems,
      totalAmount: dispense.hospitalType === "private" ? refundTotal : 0,
      reason,
      refundedBy: req.user._id,
      refundedByName: req.user.name || req.user.username || "",
      refundedAt: now,
      createdAt: now,
    };
    if (req.user.role !== "admin") refund.admin = req.user.adminId;
    await dbPharmacy.put(refund);

    const updatedDispense = {
      ...dispense,
      items: dispense.items.map((it, idx) =>
        itemUpdates[idx] ? { ...it, refundedQtyUnits: (it.refundedQtyUnits || 0) + itemUpdates[idx] } : it),
      refundedAmount: (dispense.refundedAmount || 0) + refund.totalAmount,
      updatedAt: now,
    };
    await dbPharmacy.put(updatedDispense);

    res.status(201).json({ message: "Refund processed successfully", refund, dispense: updatedDispense });
  } catch (err) {
    logError("PHARMACY DISPENSE - REFUND: ", err.message);
    res.status(500).json({ message: "Error processing refund", error: err.message });
  }
};

const getRefunds = async (req, res) => {
  try {
    if (!canViewDispense(req.user)) return res.status(403).json({ message: "You do not have permission to view refund records." });
    const key = scopeKey(req);
    const startDate = `${req.query.startDate || ""}`.trim();
    const endDate = `${req.query.endDate || ""}`.trim();
    const records = await listByTypeInRange(key, "refund", { startDate, endDate });
    res.status(200).json({ refunds: records, refundsCount: records.length });
  } catch (err) {
    logError("PHARMACY DISPENSE - GET REFUNDS: ", err.message);
    res.status(500).json({ message: "Error fetching refund records", error: err.message });
  }
};

/** Record a payment against a private-hospital dispense's outstanding balance (khata settlement). */
const settleDispense = async (req, res) => {
  try {
    if (!canDispense(req.user)) return res.status(403).json({ message: "You do not have permission to settle a dispense." });
    const key = scopeKey(req);
    const dispense = await findOwnedDoc(key, "dispense", req.params.id);
    if (!dispense) return res.status(404).json({ message: "Dispense record not found." });
    if (dispense.hospitalType !== "private") return res.status(400).json({ message: "Only a private-hospital sale can carry a balance." });
    const amount = Number(req.body.amount) || 0;
    if (amount <= 0) return res.status(400).json({ message: "Amount must be greater than zero.", field: "amount" });
    if (amount > (dispense.amountDue || 0)) {
      return res.status(400).json({ message: `Only Rs ${dispense.amountDue} is still due.`, field: "amount" });
    }
    const method = ["cash", "bank_transfer", "digital_wallet"].includes(req.body.method) ? req.body.method : "cash";
    const now = new Date().toISOString();
    const amountPaid = (dispense.amountPaid || 0) + amount;
    const amountDue = Math.max((dispense.netAmount || 0) - amountPaid, 0);
    const updated = {
      ...dispense,
      amountPaid,
      amountDue,
      paymentStatus: amountDue <= 0 ? "paid" : "partial",
      payments: [...(dispense.payments || []), { amount, method, note: `${req.body.note || ""}`.trim(), recordedBy: req.user._id, recordedAt: now }],
      updatedAt: now,
    };
    await dbPharmacy.put(updated);
    res.status(200).json({ message: "Payment recorded", dispense: updated });
  } catch (err) {
    logError("PHARMACY DISPENSE - SETTLE: ", err.message);
    res.status(500).json({ message: "Error recording payment", error: err.message });
  }
};

module.exports = { createDispense, getDispenses, refundDispense, getRefunds, settleDispense };
