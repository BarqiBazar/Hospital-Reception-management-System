import { test } from "node:test";
import assert from "node:assert";
import { flagOf, groupMessages } from "../src/features/lm/utils/resultHelpers.js";

test("Laboratory app result screen: H / L / Normal / CRITICAL flags per field from the server evaluation", () => {
  const m = groupMessages({ evaluations: [
    { fieldCode: "A", outcome: "above", flag: "H" }, { fieldCode: "B", outcome: "below" }, { fieldCode: "C", outcome: "within", flag: "N" },
    { fieldCode: "D", outcome: "critical_below", flag: "L", critical: true }, { fieldCode: "E", outcome: "no_range" } ] });
  assert.equal(m.A.flag.text, "H"); assert.equal(m.B.flag.text, "L"); assert.equal(m.C.flag.text, "Normal");
  assert.equal(m.D.flag.text, "CRITICAL L"); assert.equal(m.D.flag.critical, true);
  assert.equal(m.E, undefined, "no configured range: no flag");
  assert.equal(flagOf(null), null);
});
