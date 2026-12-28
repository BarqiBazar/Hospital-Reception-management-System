"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { splitEqually, sumPrices } = require("../../lm/config/fieldPriceSplit");

test("an equal split adds up to EXACTLY the whole price, in paisa", () => {
  assert.deepEqual(splitEqually(800, ["A", "B", "C"]), { A: 266.67, B: 266.67, C: 266.66 });
  assert.deepEqual(splitEqually(300, ["A", "B"]), { A: 150, B: 150 });
  assert.deepEqual(splitEqually(1000, ["ONLY"]), { ONLY: 1000 });
  assert.deepEqual(splitEqually(0.02, ["A", "B", "C"]), { A: 0.01, B: 0.01, C: 0 });
  // every total x field count: the sum is exact and no two shares differ by more than one paisa
  for (const total of [1, 99.99, 250, 333.33, 1000, 1500.5, 9999.99, 10000000]) {
    for (let n = 1; n <= 40; n += 1) {
      const codes = Array.from({ length: n }, (_, i) => `F${i}`);
      const out = splitEqually(total, codes);
      assert.equal(Object.keys(out).length, n);
      assert.equal(sumPrices(out), total, `${total} over ${n}`);
      const vals = Object.values(out).map((v) => Math.round(v * 100));
      assert.ok(Math.max(...vals) - Math.min(...vals) <= 1, `${total} over ${n}: shares differ by at most 1 paisa`);
    }
  }
});

test("nothing to split gives no prices", () => {
  assert.deepEqual(splitEqually(500, []), {});
  assert.deepEqual(splitEqually(500, undefined), {});
  assert.deepEqual(splitEqually(-5, ["A"]), {});
  assert.deepEqual(splitEqually("abc", ["A"]), { A: 0 });
});

test("the Comments field is never priced: it gets no share and a stored price on it is ignored", () => {
  const { splitEqually, sumPrices } = require("../../lm/config/fieldPriceSplit");
  const { isCommentField, withoutCommentPrices } = require("../../lm/config/common");
  assert.deepEqual(splitEqually(800, ["ABO", "RH", "COMMENTS"]), { ABO: 400, RH: 400 });
  assert.deepEqual(splitEqually(100, ["COMMENTS"]), {});
  assert.equal(sumPrices({ ABO: 400, RH: 400, COMMENTS: 266.66 }), 800);
  assert.ok(isCommentField("COMMENTS") && isCommentField("x", "Comment") && !isCommentField("RESULT", "Result"));
  assert.deepEqual(withoutCommentPrices({ A: 1, COMMENTS: 5 }), { A: 1 });
});
