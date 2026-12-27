/**
 * @module Pharmacy/Common/RedactCost
 * Strips the hospital's purchase-cost figures from a pharmacy document (or array/object tree) before
 * it reaches any response the caller's permissions don't cover. `retailPrice` is NEVER touched — the
 * pharmacist sets it (private hospitals only) and must see it again at the sale counter.
 */
const { can } = require("../authorization/access");

const COST_FIELDS = ["purchasePrice", "tradePrice", "decreaseSalePercent", "withHoldingTax", "purchaseDate"];

const stripCost = (value) => {
  if (Array.isArray(value)) return value.map(stripCost);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      // ledger/outstandingBalance = the distributor's financial ledger and its running balance
      if (COST_FIELDS.includes(k) || k === "ledger" || k === "outstandingBalance") continue;
      out[k] = stripCost(v);
    }
    return out;
  }
  return value;
};

/** @param {object} user req.user  @param {*} payload a pharmacy document, or an array/object of them */
const redactCost = (user, payload) =>
  can(user, "pharmacy.purchase.view") || can(user, "pharmacy.purchase.manage") ? payload : stripCost(payload);

module.exports = { redactCost, stripCost, COST_FIELDS };
