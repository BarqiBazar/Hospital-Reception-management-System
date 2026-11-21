/**
 * Test pricing screens: the pure logic (parsing, joining, filtering, category totals). Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildPriceTree, filterTests, hasPrice, joinTests, missingPrice, parsePrice, pathOf, pkr, rowHasPrice, unconfigured } from "../src/features/lm/utils/priceListHelpers.js";

const CATS = [
  { code: "HEM", name: "Hematology", parentCode: "", active: true },
  { code: "HEM-COAG", name: "Coagulation", parentCode: "HEM", active: true },
  { code: "BIO", name: "Clinical Biochemistry", parentCode: "", active: true },
];
const CAT = [{ id: "a", name: "CBC", price: 800 }, { id: "b", name: "ESR", price: 300 }, { id: "c", name: "PT", price: 0 }, { id: "d", name: "LFT", price: 1200 }, { id: "e", name: "Orphan", price: 5, status: "needs_configuration" }];
const TESTS = [
  { code: "CBC", name: "CBC", hmsTestId: "a", categoryCode: "HEM", active: true },
  { code: "ESR", name: "ESR", hmsTestId: "b", categoryCode: "HEM", active: false },
  { code: "PT", name: "Prothrombin time", hmsTestId: "c", categoryCode: "HEM-COAG", active: true },
  { code: "LFT", name: "LFT", hmsTestId: "d", categoryCode: "BIO", active: true },
  { code: "GONE", name: "Gone", hmsTestId: "zz", categoryCode: "BIO", active: true },
];
const rows = joinTests(TESTS, CAT);

test("PKR formatting is consistent", () => {
  assert.equal(pkr(1200), "PKR 1,200"); assert.equal(pkr(275.5), "PKR 275.5"); assert.equal(pkr(0), "PKR 0"); assert.equal(pkr(undefined), "PKR 0");
});

test("price input: numbers of 0 or more with at most two decimals; zero is flagged for confirmation", () => {
  assert.deepEqual(parsePrice("800"), { ok: true, value: 800, zero: false });
  assert.equal(parsePrice("275.50").value, 275.5);
  assert.equal(parsePrice("0").zero, true);
  for (const bad of ["", "  ", "-5", "abc", "1,200", "1.234", "1e3", "99999999999"]) assert.equal(parsePrice(bad).ok, false, bad);
});

test("tests are joined with the Hospital Setup price; a missing Hospital Setup test shows no price", () => {
  assert.equal(rows.find((r) => r.code === "CBC").price, 800);
  assert.equal(rows.find((r) => r.code === "GONE").price, null);
  assert.equal(hasPrice(0), false); assert.equal(hasPrice(null), false); assert.equal(hasPrice(1), true);
});

test("tests without a price are found (active ones are the warning)", () => {
  assert.deepEqual(filterTests(rows, CATS, { status: "noprice" }).map((t) => t.code).sort(), ["GONE", "PT"]);
  assert.deepEqual(missingPrice(rows).map((t) => t.code).sort(), ["GONE", "PT"]);
});

test("search, category (with its subcategories) and status filters combine", () => {
  assert.deepEqual(filterTests(rows, CATS, { query: "lft" }).map((t) => t.code), ["LFT"]);
  assert.deepEqual(filterTests(rows, CATS, { categoryCode: "HEM" }).map((t) => t.code).sort(), ["CBC", "ESR", "PT"], "subcategory tests are included");
  assert.deepEqual(filterTests(rows, CATS, { categoryCode: "HEM", status: "active" }).map((t) => t.code).sort(), ["CBC", "PT"]);
  assert.deepEqual(filterTests(rows, CATS, { status: "inactive" }).map((t) => t.code), ["ESR"]);
});

test("price list tree: department -> subcategory -> tests; totals come from active priced tests only and roll up", () => {
  const tree = buildPriceTree(CATS, rows);
  const hem = tree.nodes.find((n) => n.code === "HEM"); const coag = tree.nodes.find((n) => n.code === "HEM-COAG"); const bio = tree.nodes.find((n) => n.code === "BIO");
  assert.equal(hem.ownTotal, 800, "inactive ESR (300) is not in the total");
  assert.equal(coag.ownTotal, 0, "a zero-priced test adds nothing");
  assert.equal(hem.total, 800); assert.equal(hem.count, 3);
  assert.equal(bio.total, 1200);
  assert.deepEqual(hem.tests.map((t) => t.code), ["CBC", "ESR"]);
  assert.equal(coag.depth, 2);
});

test("a changed price flows into the tree; filters hide empty categories", () => {
  const changed = joinTests(TESTS, CAT.map((c) => (c.id === "a" ? { ...c, price: 1000 } : c)));
  assert.equal(buildPriceTree(CATS, changed).nodes.find((n) => n.code === "HEM").total, 1000);
  const t = buildPriceTree(CATS, rows, { query: "lft" });
  assert.deepEqual(t.nodes.map((n) => n.code), ["BIO"]);
});

test("a test priced BY FIELD: its total is the exact sum of its field prices, whatever the old Hospital Setup price was", () => {
  const priced = joinTests([
    { code: "CBC", name: "CBC", hmsTestId: "a", categoryCode: "HEM", active: true, fieldPrices: { HGB: 66.67, RBC: 66.67, WBC: 66.66 } },       // Hospital Setup price 800 is stale
    { code: "PT", name: "PT", hmsTestId: "c", categoryCode: "HEM-COAG", active: true, fieldPrices: { A: 0, B: 0 } },                           // deliberately free
    { code: "LFT", name: "LFT", hmsTestId: "d", categoryCode: "BIO", active: true },
  ], CAT);
  const cbc = priced.find((r) => r.code === "CBC"); const pt = priced.find((r) => r.code === "PT"); const lft = priced.find((r) => r.code === "LFT");
  assert.deepEqual([cbc.fieldPriced, cbc.fieldSum, cbc.price, cbc.wholePrice], [true, 200, 200, 800]);
  assert.deepEqual([pt.fieldPriced, pt.price, rowHasPrice(pt)], [true, 0, true], "all-zero field prices are a price (free on purpose), never 'No price set'");
  assert.deepEqual([lft.fieldPriced, lft.fieldSum, lft.price], [false, null, 1200], "an unpriced-by-field test keeps its Hospital Setup price");
  assert.deepEqual(missingPrice(priced).map((t) => t.code), []);                                    // PT has Hospital Setup price 0 but is priced by field
  assert.deepEqual(filterTests(priced, CATS, { status: "noprice" }), []);
  const tree = buildPriceTree(CATS, priced);
  assert.equal(tree.nodes.find((n) => n.code === "HEM").ownTotal, 200, "the Price-list total uses the field sum, not 800");
  // a field-priced test whose Hospital Setup item is missing still has no price to show
  assert.equal(joinTests([{ code: "X", hmsTestId: "zz", fieldPrices: { A: 5 } }], CAT)[0].price, null);
});

test("category paths and unconfigured Hospital Setup items", () => {
  assert.deepEqual(pathOf("HEM-COAG", CATS), { department: "Hematology", subcategory: "Coagulation" });
  assert.deepEqual(pathOf("BIO", CATS), { department: "Clinical Biochemistry", subcategory: "" });
  assert.deepEqual(unconfigured(CAT).map((c) => c.id), ["e"]);
});
