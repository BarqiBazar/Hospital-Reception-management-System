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
const { scopeKey, listByType, findOwnedDoc } = require("./pharmacyCatalog.controller");

const canDispense = (user) => can(user, "pharmacy.dispense.create");
const canViewDispense = (user) =>
  can(user, "pharmacy.dispense.view") || can(user, "pharmacy.dispense.create") || can(user, "pharmacy.reports.view");

const getHospitalType = async (key) => {
  const res = await dbSettings.query("settings/byUserId", { key, include_docs: true });
  return res.rows[0]?.doc?.hospitalType === "private" ? "private" : "government";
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
    const products = await listByType(key, "product");
    const productMap = Object.fromEntries(products.map((p) => [p._id, p]));

    // Validate every line up front — no partial dispense if a later line fails. Quantity is entered as
    // whole "pack" (box/strip) or loose "piece" (tablet/capsule/ml) — converted to individual units
    // (qtyUnits) for stock-checking and deduction either way, so a 10-tablet dose can be dispensed out
    // of a 20-tablet pack without forcing the whole pack to be sold.
    const lines = [];
    for (const it of items) {
      const qty = Number(it.qty) || 0;
      const unit = it.unit === "piece" ? "piece" : "pack";
      if (qty <= 0) return res.status(400).json({ message: "Quantity must be greater than zero.", field: "items" });
      const stock = await findOwnedDoc(key, "stock", it.stock_id);
      if (!stock) return res.status(404).json({ message: "A selected stock batch was not found.", field: "items" });
      const packing = Number(productMap[stock.product_id]?.packing) || 1;
      const qtyUnits = Math.round(unit === "piece" ? qty : qty * packing);
      if (qtyUnits > stock.totalPacking) {
        const name = productMap[stock.product_id]?.name || "Medicine";
        return res.status(400).json({ message: `Only ${stock.totalPacking} unit(s) of ${name} left in batch ${stock.batchNumber}.`, field: "items" });
      }
      lines.push({ stock, qty, unit, qtyUnits, packing });
    }

    const dispensedItems = [];
    let totalAmount = 0;
    for (const { stock, qty, unit, qtyUnits, packing } of lines) {
      const updatedTotals = deduct(stock, qtyUnits, packing);
      const updatedStock = {
        ...stock,
        ...updatedTotals,
        status: updatedTotals.totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK",
        updatedBy: req.user._id,
        updatedAt: new Date().toISOString(),
      };
      await dbPharmacy.put(updatedStock);

      const packPrice = hospitalType === "private" ? Number(stock.retailPrice) || 0 : 0;
      const unitPrice = unit === "piece" ? packPrice / packing : packPrice;
      const lineTotal = unitPrice * qty;
      totalAmount += lineTotal;
      dispensedItems.push({
        product_id: stock.product_id,
        productName: productMap[stock.product_id]?.name || "",
        category_id: productMap[stock.product_id]?.category_id || "",
        stock_id: stock._id,
        batchNumber: stock.batchNumber,
        qty,
        unit,
        qtyUnits,
        unitPrice,
        lineTotal,
      });
    }

    const now = new Date().toISOString();
    const dispense = {
      _id: uuid(),
      type: "dispense",
      patient_id: patient._id,
      patientRef: patient.patient_id,
      patientName: patient.name,
      items: dispensedItems,
      hospitalType,
      totalAmount,
      dispensedBy: req.user._id,
      dispensedByName: req.user.name || req.user.username || "",
      dispensedAt: now,
      dispensedDate: now.slice(0, 10), // YYYY-MM-DD, for day/month/year reports
      createdAt: now,
    };
    if (req.user.role !== "admin") dispense.admin = req.user.adminId;
    await dbPharmacy.put(dispense);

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
    let records = await listByType(key, "dispense");

    const startDate = `${req.query.startDate || ""}`.trim();
    const endDate = `${req.query.endDate || ""}`.trim();
    if (startDate) records = records.filter((d) => d.dispensedDate >= startDate);
    if (endDate) records = records.filter((d) => d.dispensedDate <= endDate);

    const categoryId = `${req.query.category_id || ""}`.trim();
    if (categoryId) records = records.filter((d) => (d.items || []).some((i) => i.category_id === categoryId));

    const filter = `${req.query.filter || ""}`.trim().toLowerCase();
    if (filter) {
      records = records.filter(
        (d) =>
          d.patientName?.toLowerCase().includes(filter) ||
          d.patientRef?.toLowerCase().includes(filter) ||
          (d.items || []).some((i) => i.productName?.toLowerCase().includes(filter))
      );
    }

    records.sort((a, b) => (b.dispensedAt || "").localeCompare(a.dispensedAt || ""));
    res.status(200).json({ dispenses: records, dispensesCount: records.length });
  } catch (err) {
    logError("PHARMACY DISPENSE - GET: ", err.message);
    res.status(500).json({ message: "Error fetching dispense records", error: err.message });
  }
};

module.exports = { createDispense, getDispenses };
