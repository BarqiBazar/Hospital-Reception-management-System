/**
 * Pure helpers for test prices in Laboratory Configuration (no React, no network). Prices live in Hospital Setup; these only
 * join, filter, total and format what the server returns. Currency is PKR.
 */
import { flattenTree, descendantsOf } from "./categoryTree.js";
import { testPrices } from "./labCharge.js";

export const pkr = (n) => `PKR ${Number(n || 0).toLocaleString("en-PK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
export const hasPrice = (price) => Number(price) > 0;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Text from a price box -> { ok, value, zero, error }. Zero is valid only with explicit confirmation (the caller checks `zero`). */
export const parsePrice = (text) => {
  const t = String(text === undefined || text === null ? "" : text).trim();
  if (t === "") return { ok: false, error: "Enter the price in PKR." };
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return { ok: false, error: "The price must be a number of 0 or more with at most 2 decimals (no minus sign or letters)." };
  const value = Number(t);
  if (value > 10000000) return { ok: false, error: "The price is too large." };
  return { ok: true, value, zero: value === 0 };
};

/**
 * Tests joined with their Hospital Setup price: `price` is null when the Hospital Setup test is missing.
 * A test priced BY FIELD (it has `fieldPrices`) has no price of its own: its total IS the sum of its field prices, so `price` is that sum
 * (`fieldSum`, exact in paisa), `fieldPriced` is true and the Hospital Setup price stays available as `wholePrice` (it is not used for billing).
 */
export const joinTests = (tests, catalogue) => {
  const byId = new Map((catalogue || []).map((c) => [c.id, c]));
  return (tests || []).map((t) => {
    const c = byId.get(t.hmsTestId);
    const fp = t.fieldPrices && typeof t.fieldPrices === "object" ? t.fieldPrices : {};
    const fieldPriced = Object.keys(fp).length > 0;
    const fieldSum = fieldPriced ? testPrices(Object.values(fp).map((price) => ({ price })), 0).fullPrice : null;
    const whole = c ? Number(c.price) || 0 : null;
    return { ...t, fieldPriced, fieldSum, wholePrice: whole, price: c ? (fieldPriced ? fieldSum : whole) : null, demoPrice: !fieldPriced && !!(c && c.demoPrice), priceItem: c || null };
  });
};

/** Does this joined row have a price? A test priced by field always has one (even if every field is free: that is deliberate). */
export const rowHasPrice = (t) => (t.fieldPriced ? t.price !== null : hasPrice(t.price));

export const STATUS_FILTERS = [{ label: "All tests", value: "all" }, { label: "Active", value: "active" }, { label: "Draft / inactive", value: "inactive" }, { label: "No price set", value: "noprice" }];

/** The Hospital Setup test this laboratory test was linked to no longer exists: it cannot be ordered. */
export const notInHospitalSetup = (t) => !t.priceItem;
/** Active tests that can be removed (deactivated) because they are no longer in Hospital Setup. */
export const removable = (rows) => rows.filter((t) => t.active && notInHospitalSetup(t));

const matches = (t, { query, status }) => {
  const q = String(query || "").trim().toLowerCase();
  if (q && !`${t.code} ${t.name} ${t.hmsTestName || ""}`.toLowerCase().includes(q)) return false;
  if (status === "active") return !!t.active;
  if (status === "inactive") return !t.active;
  if (status === "noprice") return !rowHasPrice(t);
  // A removed test (inactive and gone from Hospital Setup) stays out of the normal list; "Draft / inactive" still shows it so it can be restored.
  if (!t.active && notInHospitalSetup(t)) return false;
  return true;
};

/** Filter flat test rows (search text, category incl. its subcategories, status). */
export const filterTests = (rows, categories, { query = "", categoryCode = "", status = "all" } = {}) => {
  const codes = categoryCode ? new Set([categoryCode, ...descendantsOf(categoryCode, categories || [])]) : null;
  return rows.filter((t) => (!codes || codes.has(t.categoryCode)) && matches(t, { query, status }));
};

/** Department / subcategory path of a category code: { department, subcategory } (names). */
export const pathOf = (code, categories) => {
  const by = new Map((categories || []).map((c) => [c.code, c]));
  const chain = []; let cur = by.get(code); const seen = new Set();
  while (cur && !seen.has(cur.code)) { seen.add(cur.code); chain.unshift(cur); cur = cur.parentCode ? by.get(cur.parentCode) : null; }
  return { department: chain[0] ? chain[0].name : "", subcategory: chain.length > 1 ? chain.slice(1).map((c) => c.name).join(" > ") : "" };
};

/**
 * The price list as a tree: Department -> Subcategory -> Tests. A node's `ownTotal` sums its own ACTIVE tests with a price and
 * `total` adds its subcategories. Totals are derived from the tests only; nothing is written back as a category price.
 */
export const buildPriceTree = (categories, rows, filters = {}) => {
  const shown = filterTests(rows, categories, filters);
  const flat = flattenTree(categories || []);
  const nodes = flat.map((c) => {
    const tests = shown.filter((t) => t.categoryCode === c.code).sort((a, b) => a.name.localeCompare(b.name));
    const ownTotal = r2(tests.filter((t) => t.active && rowHasPrice(t)).reduce((s, t) => s + (t.price || 0), 0));
    return { code: c.code, name: c.name, depth: c.depth, parentCode: c.parentCode || "", active: c.active, tests, ownTotal, ownCount: tests.length };
  });
  const byCode = new Map(nodes.map((n) => [n.code, n]));
  const sum = (n) => { const kids = nodes.filter((k) => k.parentCode === n.code); n.total = r2(n.ownTotal + kids.reduce((s, k) => s + sum(k), 0)); n.count = n.ownCount + kids.reduce((s, k) => s + k.count, 0); return n.total; };
  nodes.filter((n) => !n.parentCode || !byCode.has(n.parentCode)).forEach(sum);
  nodes.forEach((n) => { if (n.total === undefined) sum(n); });
  const filtered = !!(String(filters.query || "").trim() || filters.categoryCode || (filters.status && filters.status !== "all"));
  const visible = nodes.filter((n) => (filtered ? n.count > 0 : true));
  const known = new Set(categories.map((c) => c.code));
  const uncategorised = shown.filter((t) => !known.has(t.categoryCode));
  return { nodes: visible, uncategorised, shownCount: shown.length };
};

/** Active tests that still have no price (price list warning). */
export const missingPrice = (rows) => rows.filter((t) => t.active && !rowHasPrice(t));

/** Hospital Setup items that have no laboratory configuration yet (they can be billed but not processed). */
export const unconfigured = (catalogue) => (catalogue || []).filter((c) => c.status === "needs_configuration");
