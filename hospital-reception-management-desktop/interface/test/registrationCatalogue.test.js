import test from "node:test";
import assert from "node:assert/strict";
import { buildGroups, filterRows, selectionSummary, rowsOrFallback, UNGROUPED } from "../src/features/lm/utils/registrationCatalogue.js";
import { submissionSummary } from "../src/utils/submissionSummary.js";

const rows = [
  { id: "cbc", name: "CBC", code: "CBC", price: 800, group: "Hematology", subgroup: "Blood Tests", selectable: true },
  { id: "esr", name: "ESR", code: "ESR", price: 300, group: "Hematology", subgroup: "Blood Tests", selectable: true },
  { id: "lft", name: "LFT", code: "LFT", price: 1200, group: "Biochemistry", subgroup: "Liver Function", selectable: true },
  { id: "x", name: "Old", code: "OLD", price: 10, group: UNGROUPED, subgroup: "", selectable: false },
];

test("groups -> subgroups -> tests, ungrouped last", () => {
  const g = buildGroups(rows);
  assert.deepEqual(g.map((x) => x.group), ["Biochemistry", "Hematology", UNGROUPED]);
  assert.equal(g[1].subgroups[0].tests.length, 2);
});
test("search by name or code, group and subgroup filters", () => {
  assert.equal(filterRows(rows, { query: "cbc" }).length, 1);
  assert.equal(filterRows(rows, { query: "LFT" })[0].name, "LFT");
  assert.equal(filterRows(rows, { group: "Hematology" }).length, 2);
  assert.equal(filterRows(rows, { group: "Hematology", subgroup: "Liver Function" }).length, 0);
});
test("selection total follows selection", () => {
  assert.equal(selectionSummary(rows, ["CBC", "LFT", "ESR"]).total, 2300);
  assert.equal(selectionSummary(rows, ["CBC"]).total, 800);
  assert.equal(selectionSummary(rows, []).total, 0);
});
test("falls back to the flat Hospital Setup list", () => {
  const r = rowsOrFallback(null, [{ id: "a", name: "A", price: "5" }]);
  assert.equal(r[0].group, UNGROUPED); assert.equal(r[0].price, 5);
});
test("submission is independent of payment: paid but not submitted stays not submitted", () => {
  const tests = [{ id: "cbc", name: "CBC", price: 800 }, { id: "lft", name: "LFT", price: 1200 }, { id: "esr", name: "ESR", price: 300 }];
  const status = { lines: [
    { lineNo: 1, hmsTestId: "cbc", name: "CBC", group: "Hematology", submitted: true, submittedAt: "2026-01-01T10:00:00Z" },
    { lineNo: 2, hmsTestId: "lft", name: "LFT", group: "Biochemistry", submitted: false },
    { lineNo: 3, hmsTestId: "esr", name: "ESR", group: "Hematology", submitted: true },
  ] };
  const s = submissionSummary(tests, status);
  assert.equal(s.submittedCount, 2); assert.equal(s.submittedValue, 1100);
  assert.equal(s.notSubmittedCount, 1); assert.equal(s.notSubmittedValue, 1200);
  const none = submissionSummary(tests, null);
  assert.equal(none.submittedCount, 0); assert.equal(none.notSubmittedValue, 2300); assert.equal(none.live, false);
});
