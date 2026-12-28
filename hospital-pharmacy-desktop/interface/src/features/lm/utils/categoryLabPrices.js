/**
 * What each patient category (Civil, Zakat, Health Card ...) pays for each laboratory test: the pure logic behind Configuration > Laboratory >
 * Price list > "Prices for". It writes the SAME billing rules the fee engine already reads (`type.billing.laboratory`, with one rule per test in
 * `items`), so reception, receipts and reports price visits exactly as before; only the screen that edits them moved here from Hospital Setup.
 *
 * No React, no network. A "type" is a normalised patient category; every function returns a NEW type and never changes its argument.
 */
import { applyBilling, isCardPays, itemKey, normalizeItemRule, ruleFor, ruleForItem } from "../../settings/utils/patientBilling.js";

const SERVICE = "laboratory";
const RULE_STANDARD = { mode: "charge", value: 0 };
const RULE_FREE = { mode: "free", value: 0, method: "cash" };

/** What this category pays for one test whose standard price is `base`. */
export const categoryPrice = (type, item, base) => applyBilling(Number(base) || 0, ruleForItem(type, SERVICE, item));

/** Does this category have a price of its own for the test (not just the standard one)? */
export const hasOwnPrice = (type, item) => {
  const items = ruleFor(type, SERVICE).items || {};
  return !!(items[itemKey(item)] || items[item.name]);
};

const withLab = (type, svc) => ({ ...type, billing: { ...(type.billing || {}), [SERVICE]: svc } });

/** Back to the standard price for one test. Older data keyed a price by the bare name, so both keys are cleared. */
export const clearPrice = (type, item) => {
  const svc = ruleFor(type, SERVICE);
  const items = { ...(svc.items || {}) };
  delete items[itemKey(item)];
  delete items[item.name];
  return withLab(type, { ...svc, items });
};

/**
 * Set what this category pays for one test.
 *  - typing the price it would pay anyway means "follow the standard price", not "pin it here" (otherwise raising the standard price would
 *    silently leave this category on the old amount);
 *  - 0 means free; any other different number is a fixed price. How the amount is settled (cash or a card scheme) is kept as it was.
 */
export const setPrice = (type, item, price, base) => {
  const p = Math.max(0, Math.round(Number(price) || 0));
  const current = ruleForItem(type, SERVICE, item);
  if (p === applyBilling(Number(base) || 0, ruleFor(type, SERVICE))) return clearPrice(type, item);
  const method = isCardPays(current.method) ? "health_card" : "cash";
  const next = p === 0 ? { ...RULE_FREE } : { mode: "fixed", value: p, method };
  const svc = ruleFor(type, SERVICE);
  return withLab(type, { ...svc, items: { ...(svc.items || {}), [itemKey(item)]: normalizeItemRule({ ...current, ...next }) } });
};

/** "Full price" / "All free" for the whole laboratory service of this category (every own test price is cleared). */
export const setAll = (type, mode) => (mode === "free"
  ? withLab(type, { ...RULE_FREE, items: {} })
  : withLab(type, { ...ruleFor(type, SERVICE), ...RULE_STANDARD, items: {} }));

/** How the category pays for laboratory overall: "free", "standard" or "custom" (some tests have their own price). */
export const labModeOf = (type) => {
  const svc = ruleFor(type, SERVICE);
  const own = Object.keys(svc.items || {}).length;
  if (svc.mode === "free" && !own) return "free";
  if (svc.mode === "charge" && !own) return "standard";
  return "custom";
};

/** How many tests this category has its own price for. */
export const ownPriceCount = (type) => Object.keys(ruleFor(type, SERVICE).items || {}).length;
