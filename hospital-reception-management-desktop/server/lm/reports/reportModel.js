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
 */
const { flagOf } = require("../results/validator");
const { unwrapBrackets } = require("../common/text");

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
 * @param {Array}  p.samples   [{ id, sampleTypeName, status, collectedAt, receivedAt, startedAt }] for version.sampleIds (optional)
 * @param {object|null} p.approval   null = NOT approved (a preview of an unapproved result)
 */
const buildReportModel = ({ settings = {}, order, basis = {}, test, sections, fieldConfig = {}, version, approval, reportRef, generatedAt, samples = [], demo = false }) => {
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

  const sampleType = [...new Set(samples.map((s) => s.sampleTypeName).filter(Boolean))].join(", ");
  const first = (k) => samples.map((s) => s[k]).filter(Boolean).sort()[0] || "";
  const ids = (version.sampleIds || []).join(", ");

  return {
    title: "LABORATORY REPORT",
    reportRef, generatedAt, approved,
    demo,
    statusLabel: demo ? "DEMO - sample report, not a real report" : approved ? "Approved (manual approval recorded)" : "NOT APPROVED - preliminary",
    corrected: version.version > 1 ? `Corrected report - version ${version.version} replaces version ${version.previousVersion}.${version.reason ? ` Reason: ${version.reason}` : ""}` : "",
    // Configured header texts only: placeholder brackets are removed; clinical content is never touched.
    hospital: { hospitalName: unwrapBrackets(settings.hospitalName), labName: unwrapBrackets(settings.labName), address: unwrapBrackets(settings.address), phone: unwrapBrackets(settings.phone), email: unwrapBrackets(settings.email), footerNote: unwrapBrackets(settings.footerNote) },
    identity: [
      ["Report no.", reportRef], ["Order no.", order.orderNumber],
      ["Token", order.token !== null && order.token !== undefined ? `${order.token}${order.deskName ? ` (${order.deskName})` : ""}` : ""],
      ["Ordered", utc(order.orderedAt)], ["Reported", utc(version.submittedAt)], ["Generated", utc(generatedAt)],
    ],
    patient: [
      ["Patient", p.name || "Walk-in"], ["Patient ID", p.patientRef || ""],
      ["Age", basis.age !== null && basis.age !== undefined && basis.age !== "" ? `${basis.age} years` : ""], ["Gender", cap(basis.gender || "")],
      ["Father/Husband", p.fatherHusbandName || ""], ["Department", order.deskName || ""],
    ],
    sample: [
      ["Sample type", sampleType], ["Sample ID(s)", ids],
      ["Collected", utc(first("collectedAt"))], ["Received", utc(first("receivedAt"))],
      ["Processing", utc(first("startedAt"))], ["Sample status", samples.length ? cap([...new Set(samples.map((s) => s.status))].join(", ")) : ""],
    ],
    test: { name: test.name },
    rows, flagged, critical,
    flagNote: flagged ? "H = above and L = below the reference range shown. Flags are for information only and are not a diagnosis; results are to be interpreted by a qualified clinician." : "",
    criticalNote: critical ? "CRITICAL: one or more values are beyond the laboratory's critical limit shown." : "",
    approvalText: demo ? "DEMO approval information only: no real approval was recorded and this sample is not a real report."
      : approved
      ? `Manual approval completed by the hospital on ${utc(approval.at)}; recorded by ${approval.by && approval.by.name ? approval.by.name : "laboratory staff"}. This record is not a signature.`
      : "Manual approval has not been recorded for this result. This is a preliminary preview and is not a finalised report.",
    people: [
      ["Result entered by", version.submittedBy && version.submittedBy.name ? version.submittedBy.name : ""],
      ["Result entered at", utc(version.submittedAt)],
      ["Manual approval recorded by", approved && approval.by && approval.by.name ? approval.by.name : ""],
      ["Approval recorded at", approved ? utc(approval.at) : ""],
    ],
  };
};

module.exports = { buildReportModel, utc, cap };
