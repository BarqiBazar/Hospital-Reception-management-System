"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRegistrationCatalogue, buildTokenStatus, findInactive } = require("../../lm/catalogue/registrationCatalogue");
const feeEngine = require("../../utils/feeEngine");

test("registration catalogue joins Hospital Setup prices with groups; inactive test not selectable; unconfigured stays billable", async () => {
  const items = [{ id: "cbc", name: "CBC", price: 800 }, { id: "esr", name: "ESR", price: 300 }, { id: "new", name: "New", price: 50 }];
  const defs = [
    { hmsTestId: "cbc", code: "CBC", categoryCode: "BT", active: true },
    { hmsTestId: "esr", code: "ESR", categoryCode: "BT", active: false },
  ];
  const cats = [{ code: "HEM", name: "Hematology", active: true }, { code: "BT", name: "Blood Tests", parentCode: "HEM", active: true }];
  const { registrationCatalogue } = createRegistrationCatalogue({ fetchCatalogue: async () => items, tests: { list: async () => defs }, categories: { list: async () => cats } });
  const { tests } = await registrationCatalogue("h1");
  const by = Object.fromEntries(tests.map((t) => [t.name, t]));
  assert.equal(by.CBC.group, "Hematology"); assert.equal(by.CBC.subgroup, "Blood Tests"); assert.equal(by.CBC.price, 800); assert.equal(by.CBC.selectable, true);
  assert.equal(by.ESR.selectable, false);
  assert.equal(by.New.group, "Not yet grouped"); assert.equal(by.New.selectable, true);
});

test("token status: submitted only when a sample exists; payment is never consulted", () => {
  const lines = [{ lineNo: 1, name: "CBC", hmsTestId: "cbc", lineStatus: "received", sampleIds: ["S1"] }, { lineNo: 2, name: "LFT", hmsTestId: "lft", lineStatus: "awaiting_sample", sampleIds: [] }, { lineNo: 3, name: "RFT", lineStatus: "partial_samples", sampleIds: [] }];
  const out = buildTokenStatus({ lines, samples: [{ sampleId: "S1", collectedAt: "2026-01-01T10:00:00Z" }], groupOf: () => ({ group: "G", subgroup: "S" }) });
  assert.deepEqual(out.map((x) => x.submitted), [true, false, false]);
  assert.equal(out[0].submittedAt, "2026-01-01T10:00:00Z"); assert.equal(out[1].submittedAt, null);
});

test("fee engine bills a duplicated test once and ignores client prices", () => {
  const settings = { labTests: [{ id: "cbc", name: "CBC", price: 800 }], patientTypes: [{ name: "Civil" }] };
  const out = feeEngine.computeBill ? feeEngine.computeBill(settings, { patientType: "Civil" }, { deskCode: "laboratory", testNames: ["CBC", "CBC"], prices: { CBC: 1 } }) : null;
  assert.equal(out.fee.tests.length, 1); assert.equal(out.fee.tests[0].price, 800);
});

test("billing guard: inactive test or inactive category is refused; unconfigured and active tests are not", () => {
  const defs = [{ hmsTestId: "a", categoryCode: "C1", active: true }, { hmsTestId: "b", categoryCode: "C1", active: false }, { hmsTestId: "c", categoryCode: "C2", active: true }];
  const cats = [{ code: "C1", active: true }, { code: "C2", active: false }];
  const billed = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }, { id: "z", name: "Z" }, { name: "NoId" }];
  assert.deepEqual(findInactive({ tests: billed, defs, cats }), ["B", "C"]);
});
