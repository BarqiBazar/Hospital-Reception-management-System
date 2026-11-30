/**
 * @module LM/Reports/SampleReport
 * A clearly labelled SAMPLE report (invented, non-clinical values) so the Super Admin can see each outer design with the
 * hospital's own branding text before choosing a default. It reads no patient or result data and is never stored.
 */
const { buildReportPdf } = require("./reportPdf");

const SAMPLE_FIELDS = [
  ["P1", "Sample parameter A", "decimal", "12.5", "g/dL", "11.0 - 16.0", "within"],
  ["P2", "Sample parameter B", "decimal", "18.2", "g/dL", "11.0 - 16.0", "above"],
  ["P3", "Sample parameter C", "decimal", "4.1", "x10^9/L", "4.0 - 10.0", "within"],
  ["P4", "Sample parameter D", "decimal", "1.2", "mg/dL", "7.0 - 9.0", "critical_below"],
  ["P5", "Sample result E", "posneg", "negative", "", "Negative", "within"],
  ["P6", "Sample comment", "text", "Sample text result", "", "", "no_range"],
];

const buildSamplePdf = ({ design, settings, now = new Date() }) => {
  const iso = now.toISOString();
  const values = {}; const evaluations = []; const fieldConfig = {};
  for (const [code, , , v, unit, range, outcome] of SAMPLE_FIELDS) {
    values[code] = v; fieldConfig[code] = { unit, referenceText: range };
    if (outcome !== "no_range") evaluations.push({ fieldCode: code, outcome, range });
  }
  return buildReportPdf({
    design, settings, demo: true, watermark: "DEMO / SAMPLE REPORT",
    order: { orderNumber: "SAMPLE-0001", token: 1, deskName: "Laboratory", orderedAt: iso, patient: { name: "SAMPLE PATIENT (not a real person)", patientRef: "THQ-KH-SAMPLE", fatherHusbandName: "Sample Guardian" } },
    basis: { age: 30, gender: "female" }, test: { name: "Sample Test (layout preview)", code: "SAMPLE" },
    sections: [{ code: "S", title: "Sample Test (layout preview)", fields: SAMPLE_FIELDS.map(([code, label, type]) => ({ code, label, type })) }],
    fieldConfig, version: { version: 1, submittedAt: iso, submittedBy: { name: "Sample technician" }, sampleIds: ["SAMPLE-ID"], values, evaluations },
    approval: { at: iso, by: { name: "DEMO (not a real approval)" } }, reportRef: "DEMO-0001", generatedAt: iso,
    samples: [{ sampleTypeName: "Sample specimen", status: "completed", collectedAt: iso, receivedAt: iso, startedAt: iso }],
  });
};

module.exports = { buildSamplePdf };
