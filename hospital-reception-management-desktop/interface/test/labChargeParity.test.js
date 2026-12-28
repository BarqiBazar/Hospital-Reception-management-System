/**
 * The reception preview of an attribute-priced test (interface mirror) must equal the server's rule on the same inputs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chargeFor as ui, testPrices as uiPrices, parsePercent as uiParse } from "../src/features/lm/utils/labCharge.js";

const server = createRequire(import.meta.url)("../../server/utils/labCharge.js");

const attrs = (prices) => prices.map((p, i) => ({ id: `T:${i}`, price: p }));
const strip = (c) => ({ ...c, chosen: c.chosen.map((a) => a.id) });

test("worked example: full 1,000 at 40% -> minimum 400; 250 / 400 / 600 / 1,000 charge 400 / 400 / 600 / 1,000 on both sides", () => {
  const all = attrs([250, 150, 100, 100, 100, 100, 50, 50, 50, 50]);
  for (const [ids, want] of [[["T:0"], 400], [["T:0", "T:1"], 400], [["T:0", "T:1", "T:2", "T:3"], 600], [all.map((a) => a.id), 1000]]) {
    const a = ui({ attributes: all, selectedIds: ids, minPercent: 40 }); const b = server.chargeFor({ attributes: all, selectedIds: ids, minPercent: 40 });
    assert.deepEqual(strip(a), strip(b)); assert.equal(a.finalPrice, want);
  }
});

test("identical results across percentages, odd prices, empty/duplicate/unknown selections and bad percentages", () => {
  const lists = [attrs([200, 200, 200, 200, 200]), attrs([33.33, 33.33, 33.33]), attrs([0.1, 0.2, 0.3]), attrs([1234.56, 78.9, 0.01]), attrs([]), attrs([0])];
  const pcts = [0, 1, 12.5, 25, 33.33, 40, 50, 66.67, 99.99, 100, undefined, null, "", "40", "x", -1, 101, 12.345, NaN];
  for (const l of lists) for (const p of pcts) for (const ids of [[], ["T:0"], ["T:0", "T:0"], ["T:0", "T:1"], ["T:9"], l.map((a) => a.id)]) {
    assert.deepEqual(strip(ui({ attributes: l, selectedIds: ids, minPercent: p })), strip(server.chargeFor({ attributes: l, selectedIds: ids, minPercent: p })), `${JSON.stringify(l.map((a) => a.price))} ${p} ${ids}`);
    assert.deepEqual(uiPrices(l, p), server.testPrices(l, p));
  }
});

test("random catalogues: 2,000 cases agree exactly", () => {
  let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 2000; i += 1) {
    const n = 1 + Math.floor(rnd() * 12);
    const l = attrs(Array.from({ length: n }, () => Math.round(rnd() * 100000) / 100));
    const pct = Math.round(rnd() * 10000) / 100;
    const ids = l.filter(() => rnd() > 0.5).map((a) => a.id);
    assert.deepEqual(strip(ui({ attributes: l, selectedIds: ids, minPercent: pct })), strip(server.chargeFor({ attributes: l, selectedIds: ids, minPercent: pct })));
  }
});

test("percentage parsing accepts and rejects the same values", () => {
  for (const v of [0, 40, "40", 12.5, 100, "", undefined, null, -1, 100.01, "abc", NaN, 12.345, {}, []]) {
    let a; let b;
    try { a = uiParse(v); } catch (e) { a = `error:${e.message}`; }
    try { b = server.parsePercent(v); } catch (e) { b = `error:${e.message}`; }
    assert.equal(a, b, `parse ${JSON.stringify(v)}`);
  }
});

test("the stored snapshot has the same shape on both sides and a display charge can be rebuilt from it", async () => {
  const { snapshotOf, chargeOfLine } = await import("../src/features/lm/utils/labCharge.js");
  const all = attrs([250, 150, 100, 100, 100, 100, 50, 50, 50, 50]);
  const c = ui({ attributes: all, selectedIds: ["T:0"], minPercent: 40 });
  assert.deepEqual(snapshotOf(c), server.snapshotOf(server.chargeFor({ attributes: all, selectedIds: ["T:0"], minPercent: 40 })));
  const back = chargeOfLine({ attributes: c.chosen, pricing: snapshotOf(c) });
  assert.equal(back.finalPrice, 400); assert.equal(back.minimumApplied, true); assert.equal(back.chosen.length, 1);
  assert.equal(chargeOfLine({ name: "CBC" }), null);
});
