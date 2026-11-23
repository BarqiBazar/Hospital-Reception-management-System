/**
 * What a patient category pays for each laboratory test: set, reset, free, full price. Same rules the fee engine reads. Fixtures only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizePatientTypes } from "../src/features/settings/utils/patientBilling.js";
import { categoryPrice, clearPrice, hasOwnPrice, labModeOf, ownPriceCount, setAll, setPrice } from "../src/features/lm/utils/categoryLabPrices.js";

const civil = () => normalizePatientTypes([{ name: "Civil" }])[0];
const CBC = { id: "i-cbc", name: "CBC", price: 1000 };
const LFT = { id: "i-lft", name: "LFT", price: 800 };

test("a category pays the standard price until it is given its own", () => {
  const t = civil();
  assert.equal(categoryPrice(t, CBC, 1000), 1000);
  assert.equal(hasOwnPrice(t, CBC), false);
  assert.equal(labModeOf(t), "standard");
});

test("an own price replaces the standard one for that test only; 0 means free", () => {
  let t = setPrice(civil(), CBC, 600, 1000);
  assert.equal(categoryPrice(t, CBC, 1000), 600);
  assert.equal(categoryPrice(t, LFT, 800), 800, "another test is untouched");
  assert.equal(hasOwnPrice(t, CBC), true); assert.equal(ownPriceCount(t), 1); assert.equal(labModeOf(t), "custom");
  t = setPrice(t, CBC, 0, 1000);
  assert.equal(categoryPrice(t, CBC, 1000), 0, "0 is free");
});

test("typing the price it would pay anyway follows the standard price instead of pinning it", () => {
  const t = setPrice(civil(), CBC, 1000, 1000);
  assert.equal(hasOwnPrice(t, CBC), false);
  // the standard price later changes: this category follows
  assert.equal(categoryPrice(t, CBC, 1200), 1200);
  // and an earlier own price is removed by typing the standard one
  const back = setPrice(setPrice(civil(), CBC, 600, 1000), CBC, 1000, 1000);
  assert.equal(hasOwnPrice(back, CBC), false);
});

test("clearPrice goes back to the standard price, including a price stored under the bare test name", () => {
  const t = setPrice(civil(), CBC, 600, 1000);
  assert.equal(categoryPrice(clearPrice(t, CBC), CBC, 1000), 1000);
  const legacy = { ...civil() }; legacy.billing = { ...legacy.billing, laboratory: { ...legacy.billing.laboratory, items: { CBC: { mode: "fixed", value: 500, method: "cash" } } } };
  assert.equal(categoryPrice(legacy, CBC, 1000), 500);
  assert.equal(categoryPrice(clearPrice(legacy, CBC), CBC, 1000), 1000);
});

test("All free and Full price set the whole laboratory service and clear every own price", () => {
  const priced = setPrice(setPrice(civil(), CBC, 600, 1000), LFT, 500, 800);
  const free = setAll(priced, "free");
  assert.equal(labModeOf(free), "free"); assert.equal(categoryPrice(free, CBC, 1000), 0); assert.equal(categoryPrice(free, LFT, 800), 0); assert.equal(ownPriceCount(free), 0);
  const full = setAll(free, "standard");
  assert.equal(labModeOf(full), "standard"); assert.equal(categoryPrice(full, CBC, 1000), 1000);
});

test("nothing is changed in place, and other services of the category are never touched", () => {
  const t = civil(); const before = JSON.stringify(t);
  const out = setPrice(t, CBC, 600, 1000);
  assert.equal(JSON.stringify(t), before, "the argument is not modified");
  assert.deepEqual(out.billing.general, t.billing.general); assert.deepEqual(out.billing.specialist, t.billing.specialist);
  const free = setAll(t, "free");
  assert.deepEqual(free.billing.general, t.billing.general, "All free here means laboratory only");
});

test("a card-scheme category keeps being settled by the scheme when a price is set", () => {
  let t = normalizePatientTypes([{ name: "Health Card", requiresCard: true, cardLabel: "Card #", billing: { laboratory: { mode: "charge", value: 0, method: "health_card", items: {} } } }])[0];
  t = setPrice(t, CBC, 700, 1000);
  assert.equal(t.billing.laboratory.items["i-cbc"].method, "health_card");
  assert.equal(categoryPrice(t, CBC, 1000), 700);
});
