/**
 * @module LMS/Reports/ReportPdf
 *
 * Lays out ONE laboratory report from stored data (pure: no database, no clock):
 *   header (names from the report settings the Super Admin entered), patient and order block, the test, a table of
 *   parameter / result / unit / reference range, an optional note about values outside the reference range
 *   (neutral wording, informational only), correction information for corrected versions, the manual-approval
 *   record, and a footer.
 *
 * Nothing medical is invented: parameters, units and reference texts come from the configuration the result was
 * entered against (stored with the result version), never from this file. No prices appear on a report.
 */
const { createPdfBuilder } = require("./pdfWriter");

const utc = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`; };
const cap = (s) => (typeof s === "string" && s ? s[0].toUpperCase() + s.slice(1) : s);

const valueText = (field, v) => {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (field.type === "posneg") return cap(v);
  return String(v);
};

/**
 * @param {object} p
 * @param {object} p.settings     { hospitalName, labName, address, footerNote }
 * @param {object} p.order        { orderNumber, token, deskName, orderedAt, patient: { name, patientRef } }
 * @param {object} p.basis        { age, gender } as recorded on the order
 * @param {object} p.test         { name, code, version, templateVersion }
 * @param {Array}  p.sections     template definition sections (code, title, fields[{code,label,type}])
 * @param {object} p.fieldConfig  pinned test settings by field code
 * @param {object} p.version      the submitted result version document
 * @param {object} p.approval     { at, by: { name } }
 * @param {string} p.reportRef
 * @param {string} p.generatedAt  ISO time
 * @returns {{ buffer: Buffer, pages: number, unsupported: number }}
 */
const buildReportPdf = ({ settings = {}, order, basis = {}, test, sections, fieldConfig = {}, version, approval, reportRef, generatedAt }) => {
  const b = createPdfBuilder({
    title: `Laboratory report ${reportRef}`, subject: `${test.name} - order ${order.orderNumber}`, createdAt: generatedAt,
    footer: [settings.footerNote, `Report ${reportRef}`].filter(Boolean).join("  |  "),
  });

  if (settings.hospitalName) b.text(settings.hospitalName, { size: 15, bold: true, align: "center", gap: 1 });
  if (settings.labName) b.text(settings.labName, { size: 11, bold: true, align: "center", gap: 1 });
  if (settings.address) b.text(settings.address, { size: 8.5, align: "center", gap: 1 });
  b.rule();
  b.text("LABORATORY REPORT", { size: 13, bold: true, align: "center", gap: 4 });
  if (version.version > 1) b.text(`Corrected report - version ${version.version} replaces version ${version.previousVersion}.${version.reason ? ` Reason: ${version.reason}` : ""}`, { size: 9, bold: true, align: "center", gap: 4 });

  const p = order.patient || {};
  b.keyValues([
    ["Patient", p.name || "Walk-in"], ["Patient ID", p.patientRef || ""],
    ["Age", basis.age !== null && basis.age !== undefined && basis.age !== "" ? `${basis.age} years` : ""], ["Gender", cap(basis.gender || "")],
    ["Order no.", order.orderNumber], ["Token", order.token !== null && order.token !== undefined ? `${order.token}${order.deskName ? ` (${order.deskName})` : ""}` : ""],
    ["Ordered", utc(order.orderedAt)], ["Report no.", reportRef],
    ["Sample ID(s)", (version.sampleIds || []).join(", ")], ["Reported", utc(version.submittedAt)],
  ]);
  b.rule();
  b.text(test.name, { size: 12, bold: true, gap: 4 });

  const evalBy = new Map((version.evaluations || []).map((e) => [e.fieldCode, e]));
  const rows = [];
  let flagged = 0;
  for (const s of sections || []) {
    const fields = (s.fields || []).filter((f) => version.values[f.code] !== undefined || f.required);
    if (!fields.length) continue;
    if ((sections || []).length > 1 || (s.title && s.title !== test.name)) rows.push({ section: s.title || s.code });
    for (const f of fields) {
      const cfg = fieldConfig[f.code] || {};
      const e = evalBy.get(f.code);
      const ref = (e && e.range) || cfg.referenceText || "";
      const out = e && (e.outcome === "below" || e.outcome === "above");
      if (out) flagged += 1;
      rows.push([cfg.label || f.label || f.code, valueText(f, version.values[f.code]), cfg.unit || "", ref, out ? `* ${e.outcome}` : ""]);
    }
  }
  b.table({
    columns: [{ title: "Parameter", width: 0.30 }, { title: "Result", width: 0.20 }, { title: "Unit", width: 0.12 }, { title: "Reference range", width: 0.26 }, { title: "", width: 0.12 }],
    rows,
  });
  if (flagged) b.text("* The value is outside the reference range shown. This note is for information only and is not a diagnosis; results are to be interpreted by a qualified clinician.", { size: 8.5, gap: 4 });

  b.space(6);
  b.text(`Manual approval completed by the hospital on ${utc(approval.at)}; recorded by ${approval.by && approval.by.name ? approval.by.name : "laboratory staff"}. This record is not a signature.`, { size: 8.5, gap: 2 });
  return b.finish();
};

module.exports = { buildReportPdf, utc };
