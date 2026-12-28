/**
 * @module LM/Config/FieldPriceSplit
 * Pure helper (no database, no clock): divide a test's whole price equally over its template fields so that the field prices add up to
 * EXACTLY that price. Money is handled in whole paisa: every field gets floor(total / n) and the few paisa left over go one each to the
 * first fields (ABO-RH 800 over 3 fields = 266.67 + 266.67 + 266.66). Used by the Super Admin "Price all tests by field" action and by the
 * script that prepares the default package, so both produce identical numbers.
 */
const { isCommentField, withoutCommentPrices } = require("./common");

const splitEqually = (totalPKR, fieldCodes) => {
  const codes = (Array.isArray(fieldCodes) ? fieldCodes : []).filter((c) => !isCommentField(c));   // Comments is never priced
  const total = Math.round((Number(totalPKR) || 0) * 100);
  if (!codes.length || !Number.isFinite(total) || total < 0) return {};
  const base = Math.floor(total / codes.length);
  const extra = total - base * codes.length;                 // 0 .. n-1 paisa
  const out = {};
  codes.forEach((c, i) => { out[c] = (base + (i < extra ? 1 : 0)) / 100; });
  return out;
};

/** Sum of a { code: PKR } map in exact paisa (for checks and for showing a total). */
const sumPrices = (prices) => Object.values(withoutCommentPrices(prices)).reduce((s, v) => s + Math.round((Number(v) || 0) * 100), 0) / 100;

module.exports = { splitEqually, sumPrices };
