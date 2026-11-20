import { rangeText, typeLabel } from "./templateHelpers.js";

/** Pure helpers for test attributes (no React, no network). Prices are PKR. The server validates and prices everything again. */
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** A suggested attribute code from its name: "Hemoglobin (Hb)" -> "HEMOGLOBIN_HB" (letters/digits/underscore, at most 32). */
export const suggestCode = (name) => String(name || "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32);

/** Active attributes of a test and their total: a test with at least one active attribute is billed by attribute. */
export const attributeSummary = (attrs) => {
  const active = (attrs || []).filter((a) => a.active);
  return { count: (attrs || []).length, activeCount: active.length, total: r2(active.reduce((s, a) => s + (Number(a.price) || 0), 0)), byAttribute: active.length > 0 };
};

/** Sum of the ticked attributes of one catalogue row (attribute-priced test). */
export const selectedSum = (row, ids) => {
  const set = new Set(ids || []);
  return r2(((row && row.attributes) || []).reduce((s, a) => s + (set.has(a.id) ? Number(a.price) || 0 : 0), 0));
};

/** Client-side checks for the attribute form; returns { field: message } (empty = fine). The server repeats them. */
export const validateAttributeForm = (f, { editing = false } = {}) => {
  const errs = {};
  if (!String(f.name || "").trim()) errs.name = "Enter the attribute name.";
  if (!editing && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(String(f.code || "").trim())) errs.code = "Use 1-32 letters, digits, dash, underscore or dot.";
  const p = f.price;
  if (p === null || p === undefined || p === "" || !Number.isFinite(Number(p))) errs.price = "Enter the price (PKR).";
  else if (Number(p) < 0) errs.price = "The price cannot be negative.";
  if (f.active && !(f.fieldCodes || []).length) errs.fieldCodes = "Map at least one result field so the technician has something to enter (or switch the attribute off).";
  return errs;
};

/**
 * What the technician will enter for one attribute, read from the result fields it is mapped to: input type, unit and reference
 * range come from the test's template field and its settings (`fieldConfig`), so the Administrator sees them next to the price.
 * @param {{fieldCodes?:string[]}} attr   @param {Array<{code,label,type}>} fields (template)   @param {object} fieldConfig (test.fieldConfig)
 */
export const describeAttributeFields = (attr, fields, fieldConfig) => (attr.fieldCodes || []).map((code) => {
  const f = (fields || []).find((x) => x.code === code) || {};
  const cfg = (fieldConfig || {})[code] || {};
  const ranges = (cfg.referenceRanges || []).map(rangeText).filter(Boolean);
  const range = [cfg.referenceText, ...ranges].filter(Boolean).join("; ");
  return { code, label: cfg.label || f.label || code, type: f.type || "", typeLabel: f.type ? typeLabel(f.type) : "", unit: cfg.unit || "", range, options: cfg.options || [] };
});
