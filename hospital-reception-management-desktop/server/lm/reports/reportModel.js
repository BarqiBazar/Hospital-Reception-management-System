/**
 * @module LM/Reports/ReportModel
 *
 * REPORT DATA PREPARATION (pure: no database, no clock, no drawing).
 *
 * Turns the stored result version, the pinned test configuration and the order into ONE neutral model. Every outer
 * report design renders this same model, so changing the design can never change a clinical value, unit, reference
 * range or flag: this file is the only place those are read, and the designs only decide where things are drawn.
 *
 * Nothing medical is invented: parameters, units and reference texts come from the configuration the result was
 * entered against (stored with the result version). No prices appear on a report.
 *
 * NOT PART OF THE PRINTED REPORT (by decision of the hospital): the order / token / dates block, the sample details, the manual-approval
 * notice and the "result entered by / at" lines. Those facts stay in the database (the order, the sample, the result version and the
 * approval record) and in the screens; the report simply does not draw them. The approved / NOT APPROVED status label stays.
 * The one exception (by later decision): the sample's Technician and the approval's Pathologist, when either was recorded, print as
 * one small "Performed by / Verified by" line near the foot of the report (see reportDesigns.js `signoff`).
 * (The QR code in the corner holds a link that opens this report on a phone when one is given (qrUrl); otherwise the report's
 * facts, the date included, as text. It adds no printed text.)
 */
const { flagOf } = require("../results/validator");
const { unwrapBrackets } = require("../common/text");
const { HOSPITAL_LINE } = require("./letterhead");
const { FOOTER_NOTE } = require("../common/brand");

const utc = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`; };
const cap = (s) => (typeof s === "string" && s ? s[0].toUpperCase() + s.slice(1) : s);

const valueText = (field, v) => {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (field.type === "posneg") return cap(v);
  return String(v);
};


/**
 * @param {object} p  see reportPdf.buildReportPdf (same inputs) plus:
 * @param {Array}  p.samples   sample details are not drawn, except each sample's `performedBy` (see performedBy below)
 * @param {object|null} p.approval   null = NOT approved (a preview of an unapproved result); `approval.pathologist` feeds `verifiedBy`
 */
const buildReportModel = ({ settings = {}, order, basis = {}, test, sections, fieldConfig = {}, version, approval, reportRef, generatedAt, samples = [], demo = false, qrUrl = "" }) => {
  const p = order.patient || {};
  const approved = !!approval;
  const evalBy = new Map((version.evaluations || []).map((e) => [e.fieldCode, e]));

  const rows = [];
  let flagged = 0; let critical = 0;
  for (const s of sections || []) {
    const fields = (s.fields || []).filter((f) => version.values[f.code] !== undefined || f.required);
    if (!fields.length) continue;
    if ((sections || []).length > 1 || (s.title && s.title !== test.name)) rows.push({ section: s.title || s.code });
    for (const f of fields) {
      const cfg = fieldConfig[f.code] || {};
      const e = evalBy.get(f.code);
      const ref = (e && e.range) || cfg.referenceText || "";
      // H / L / Normal / CRITICAL from the stored comparison against the CONFIGURED range and critical limits (never invented).
      const fl = flagOf(e);
      const isOut = !!fl && fl.flag !== "N";
      if (isOut) flagged += 1;
      if (fl && fl.critical) critical += 1;
      rows.push({ cells: [cfg.label || f.label || f.code, valueText(f, version.values[f.code]), cfg.unit || "", ref, fl ? fl.text : ""], flag: fl && fl.critical ? "critical" : isOut ? "out" : null });
    }
  }

  const hospitalName = unwrapBrackets(settings.hospitalName);
  const patientName = p.name || "Walk-in"; const patientId = p.patientRef || "";
  const statusLabel = demo ? "DEMO - sample report, not a real report" : approved ? "Approved" : "NOT APPROVED - preliminary";
  // Distinct technician names across the sample(s) behind this result (normally just one tube -> one name).
  const performedBy = demo ? "" : [...new Set((samples || []).map((s) => s.performedBy && s.performedBy.name).filter(Boolean))].join(", ");
  const verifiedBy = demo ? "" : (approval && approval.pathologist && approval.pathologist.name) || "";

  return {
    title: "LABORATORY REPORT",
    reportRef, generatedAt, approved,
    demo,
    statusLabel,
    // What the report's QR code says (reportQr.js). The date is the approval date (the submission date before approval), so
    // every copy of one report, stored or reprinted in another design, carries the same date.
    qr: {
      hospitalName: hospitalName || HOSPITAL_LINE, reportId: reportRef, patientId, patientName, testName: test.name,
      reportDate: (approval && approval.at) || version.submittedAt || generatedAt, status: statusLabel,
      url: demo ? "" : qrUrl,
    },
    corrected: version.version > 1 ? `Corrected report - version ${version.version} replaces version ${version.previousVersion}.${version.reason ? ` Reason: ${version.reason}` : ""}` : "",
    // Configured header texts only: placeholder brackets are removed; clinical content is never touched.
    hospital: { hospitalName, labName: unwrapBrackets(settings.labName), address: unwrapBrackets(settings.address), phone: unwrapBrackets(settings.phone), email: unwrapBrackets(settings.email), footerNote: FOOTER_NOTE },
    patient: [
      ["Patient", patientName], ["Patient ID", patientId],
      ["Age", basis.age !== null && basis.age !== undefined && basis.age !== "" ? `${basis.age} years` : ""], ["Gender", cap(basis.gender || "")],
      ["Father/Husband", p.fatherHusbandName || ""], ["Department", order.deskName || ""],
    ],
    test: { name: test.name },
    performedBy, verifiedBy,
    rows, flagged, critical,
    flagNote: flagged ? "H = above and L = below the reference range shown. Flags are for information only and are not a diagnosis; results are to be interpreted by a qualified clinician." : "",
    criticalNote: critical ? "CRITICAL: one or more values are beyond the laboratory's critical limit shown." : "",
  };
};

module.exports = { buildReportModel, utc, cap };
