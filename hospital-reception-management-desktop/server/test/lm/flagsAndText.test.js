const { test } = require("node:test");
const assert = require("node:assert");
const { evaluate, flagOf } = require("../../lm/results/validator");
const { buildReportModel } = require("../../lm/reports/reportModel");
const { unwrapBrackets } = require("../../lm/common/text");
const { buildReportPdf } = require("../../lm/reports/reportPdf");
const { DESIGNS } = require("../../lm/reports/reportDesigns");

const fields = [{ code: "A", label: "Analyte", type: "decimal" }];
const cfg = { A: { unit: "g/dL", referenceRanges: [{ gender: "male", ageMinYears: 18, low: 3, high: 4, criticalLow: 1, criticalHigh: 8 }, { gender: "female", low: 10, high: 12 }] } };
const flag = (v, patient) => { const r = evaluate({ fields, fieldConfig: cfg, values: { A: v }, patient }); return { ev: r.evaluations[0], f: flagOf(r.evaluations[0]) }; };

test("FLAGS: H above, L below, Normal within, CRITICAL beyond configured critical limits", () => {
  const m = { gender: "male", age: 30 };
  assert.equal(flag("3.5", m).f.text, "Normal");
  assert.equal(flag("3", m).f.text, "Normal", "limits are inclusive");
  assert.equal(flag("4.01", m).f.text, "H");
  assert.equal(flag("2.99", m).f.text, "L");
  assert.equal(flag("9", m).f.text, "CRITICAL H"); assert.equal(flag("9", m).f.critical, true);
  assert.equal(flag("0.5", m).f.text, "CRITICAL L");
});

test("FLAGS: the range follows the patient's gender and age; nothing is invented when none applies", () => {
  assert.equal(flag("5", { gender: "female", age: 30 }).f.text, "L", "the female range 10-12 applies");
  assert.equal(flag("11", { gender: "female", age: 30 }).f.text, "Normal");
  assert.equal(flag("3.5", { gender: "male", age: 10 }).f, null, "no range for a 10-year-old male: no flag");
  assert.equal(flag("3.5", {}).f, null, "no age/gender: no flag");
  const noRange = evaluate({ fields, fieldConfig: { A: { unit: "u" } }, values: { A: "99" }, patient: { gender: "male", age: 30 } });
  assert.equal(flagOf(noRange.evaluations[0]), null, "no configured range: never a flag");
});

test("FLAGS: recomputed on every evaluation, so a changed value or a corrected age changes the flag", () => {
  assert.equal(flag("3.5", { gender: "male", age: 30 }).f.text, "Normal");
  assert.equal(flag("4.5", { gender: "male", age: 30 }).f.text, "H");
  assert.equal(flag("3.5", { gender: "female", age: 30 }).f.text, "L");
});

test("FLAGS: evaluations stored before flags existed are read through their outcome", () => {
  assert.equal(flagOf({ fieldCode: "A", outcome: "above" }).text, "H");
  assert.equal(flagOf({ fieldCode: "A", outcome: "critical_below" }).text, "CRITICAL L");
  assert.equal(flagOf({ fieldCode: "A", outcome: "within" }).text, "Normal");
  assert.equal(flagOf({ fieldCode: "A", outcome: "no_range" }), null);
});

test("TEXT: only placeholder brackets around configured header text are removed; real brackets are kept", () => {
  assert.equal(unwrapBrackets("[LAB1]"), "LAB1"); assert.equal(unwrapBrackets("[ skdksjd ]"), "skdksjd"); assert.equal(unwrapBrackets("[[x]]"), "x");
  assert.equal(unwrapBrackets("[LAB"), "LAB"); assert.equal(unwrapBrackets("LAB]"), "LAB");
  assert.equal(unwrapBrackets("Fasting [8 h]"), "Fasting [8 h]"); assert.equal(unwrapBrackets("[a] and [b]"), "[a] and [b]"); assert.equal(unwrapBrackets("a [b [c]] d"), "a [b [c]] d");
  assert.equal(unwrapBrackets(undefined), ""); assert.equal(unwrapBrackets("Plain"), "Plain");
});

const build = (design, settings, values, evaluations, patient = { name: "[Pat]", patientRef: "P-1" }) => buildReportPdf({
  settings, design, order: { orderNumber: "R-1", token: 1, orderedAt: "2026-01-01T00:00:00Z", patient },
  basis: { age: 30, gender: "male" }, test: { name: "Test", code: "T" }, sections: [{ code: "S", title: "Test", fields: [{ code: "A", label: "Analyte", type: "decimal" }, { code: "B", label: "[Note]", type: "text" }] }],
  fieldConfig: { A: { unit: "g/dL", referenceText: "3 - 4" } }, version: { version: 1, submittedAt: "2026-01-01T00:00:00Z", values, evaluations },
  approval: null, reportRef: "RPT-1", generatedAt: "2026-01-01T00:00:00Z", samples: [],
});
const texts = (buf) => [...buf.toString("latin1").matchAll(/\(((?:\.|[^\()])*)\) Tj/g)].map((m) => m[1]);

test("PDF (all five designs): clean header text; clinical content and its brackets are untouched; flag column", () => {
  for (const d of DESIGNS.map((x) => x.id)) {
    const out = build(d, { hospitalName: "[LAB]", labName: "[LAB1]", address: "[skdksjd]" }, { A: "4.5", B: "[+] positive" }, [{ fieldCode: "A", outcome: "above", range: "3 - 4 [fasting]" }]);
    const t = texts(out.buffer);
    for (const w of ["LAB", "LAB1", "skdksjd", "H", "[Pat]", "[Note]", "[+] positive", "3 - 4 [fasting]"]) assert.ok(t.includes(w), `${d}: shows "${w}"`);
    for (const bad of ["[LAB]", "[LAB1]", "[skdksjd]"]) assert.ok(!t.includes(bad), `${d}: no placeholder brackets in header: ${bad}`);
  }
  const flagsOf = (ev, v) => texts(build("blue-classic", {}, { A: v }, [ev]).buffer);
  assert.ok(flagsOf({ fieldCode: "A", outcome: "within", flag: "N", range: "3 - 4" }, "3.5").includes("Normal"));
  assert.ok(flagsOf({ fieldCode: "A", outcome: "below", flag: "L", range: "3 - 4" }, "2").includes("L"));
  assert.ok(flagsOf({ fieldCode: "A", outcome: "critical_above", flag: "H", critical: true, range: "3 - 4" }, "9").includes("CRITICAL H"));
  const m = buildReportModel({ settings: {}, order: { orderNumber: "R", patient: {} }, test: { name: "T" }, sections: [{ code: "S", title: "T", fields: [{ code: "A", label: "A", type: "decimal" }] }], fieldConfig: {}, version: { version: 1, values: { A: "9" }, evaluations: [{ fieldCode: "A", outcome: "critical_above", critical: true, flag: "H" }] }, approval: null, reportRef: "R", generatedAt: "" });
  assert.equal(m.critical, 1); assert.equal(m.rows[0].flag, "critical");
});

test("report header settings: placeholder brackets are cleaned when saved, other text is stored as typed", async () => {
  const { setup, H, admin } = require("./phase5Env");
  const s = await setup();
  try {
    await s.settings.save({ hospitalId: H, user: admin, body: { hospitalName: "[LAB]", labName: "[LAB1]", address: "[skdksjd]", footerNote: "Open [24 h]" } });
    const cfg = await s.settings.get(H);
    assert.equal(cfg.hospitalName, "", "the hospital name is not stored here: it comes from the system configuration"); assert.equal(cfg.labName, "LAB1"); assert.equal(cfg.address, "skdksjd"); assert.equal(cfg.footerNote, "Powered by DoonKhav Technologies - 0316-9284259 - doonkhav.com", "the footer note is fixed: what a client sends is ignored");
  } finally { await s.cleanup(); }
});
