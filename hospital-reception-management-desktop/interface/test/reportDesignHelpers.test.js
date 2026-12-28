/**
 * Outer report designs: the pure logic behind the technician chooser and the Super Admin settings. Presentation only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DESIGN_IDS, defaultAfter, designName, designPdfName, designProblem, rowKey, toggleActive } from "../src/features/lm/utils/reportDesignHelpers.js";

test("there are five designs, in a fixed order", () => {
  assert.deepEqual(DESIGN_IDS, ["blue-classic", "blue-modern", "blue-corporate", "blue-premium", "blue-clinical"]);
});

test("toggling keeps the canonical order and never leaves zero active designs", () => {
  assert.deepEqual(toggleActive(["blue-classic"], "blue-premium", true), ["blue-classic", "blue-premium"]);
  assert.deepEqual(toggleActive(["blue-premium", "blue-classic"], "blue-classic", false), ["blue-premium"]);
  assert.deepEqual(toggleActive(["blue-modern"], "blue-modern", false), ["blue-modern"], "the last active design cannot be switched off");
  assert.deepEqual(toggleActive(["blue-modern"], "blue-modern", true), ["blue-modern"]);
});

test("switching off the default design moves the default to an active one", () => {
  assert.equal(defaultAfter("blue-classic", ["blue-modern", "blue-clinical"]), "blue-modern");
  assert.equal(defaultAfter("blue-clinical", ["blue-modern", "blue-clinical"]), "blue-clinical");
});

test("the settings are refused with a plain reason when nothing is active or the default is inactive", () => {
  assert.match(designProblem({ defaultDesign: "blue-classic", enabledDesigns: [] }), /At least one/);
  assert.match(designProblem({ defaultDesign: "blue-classic", enabledDesigns: ["blue-modern"] }), /default design must be/);
  assert.equal(designProblem({ defaultDesign: "blue-modern", enabledDesigns: ["blue-modern", "blue-classic"] }), "");
});

test("names, keys and file names are safe", () => {
  assert.equal(designName([{ id: "blue-modern", name: "Blue Modern" }], "blue-modern"), "Blue Modern");
  assert.equal(designName([], "x"), "x");
  assert.equal(rowKey({ transactionId: "tx-1", lineNo: 2 }), "tx-1:2");
  assert.equal(designPdfName({ orderNumber: "R-1001", lineNo: 2 }, "blue-modern"), "report-R-1001-2-blue-modern.pdf");
  assert.ok(!/[\/ ]/.test(designPdfName({ orderNumber: "R/10 01\\x", lineNo: 1 }, "blue-classic")), "no path characters in the file name");
});
