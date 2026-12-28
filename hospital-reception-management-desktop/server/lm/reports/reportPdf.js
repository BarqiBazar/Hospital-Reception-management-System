/**
 * @module LM/Reports/ReportPdf
 *
 * Lays out ONE laboratory report from stored data (pure: no database, no clock). Three separate concerns:
 *   1. data preparation   reportModel.js     the stored result, pinned configuration and order -> a neutral model
 *   2. outer design       reportDesigns.js   one of five blue designs decides ONLY where things are drawn
 *   3. letterhead         letterhead.js      the official Government of AJK / DHQ Hospital header, same in every design
 * The result is the same clinical content whichever design is chosen.
 */
const { createPdfBuilder } = require("./pdfWriter");
const { buildReportModel, utc } = require("./reportModel");
const { getDesign, createLetterhead } = require("./reportDesigns");

const MARGIN = 36;

/**
 * @param {object} p
 * @param {object} p.settings     { hospitalName, labName, address, phone, email, footerNote }
 * @param {object} p.order        { orderNumber, token, deskName, orderedAt, patient: { name, patientRef } }
 * @param {object} p.basis        { age, gender } as recorded on the order
 * @param {object} p.test         { name, code }
 * @param {Array}  p.sections     template definition sections (code, title, fields[{code,label,type}])
 * @param {object} p.fieldConfig  pinned test settings by field code
 * @param {object} p.version      the submitted result version document
 * @param {object|null} p.approval { at, by: { name } }; null renders a clearly marked NOT APPROVED preview
 * @param {string} p.reportRef
 * @param {string} p.generatedAt  ISO time
 * @param {string} [p.design]     report design id (default blue-classic)
 * @param {Array}  [p.samples]    sample documents for version.sampleIds (optional)
 * @returns {{ buffer: Buffer, pages: number, unsupported: number, design: string }}
 */
const buildReportPdf = ({ design, watermark = null, ...input }) => {
  const d = getDesign(design);
  const m = buildReportModel(input);
  const b = createPdfBuilder({
    title: `Laboratory report ${m.reportRef}`, subject: `${m.test.name} - order ${input.order.orderNumber}`, createdAt: input.generatedAt,
    margin: MARGIN, footerHeight: d.footerHeight, drawFooter: d.footer(m),
  });
  const letterhead = createLetterhead(b, m.hospital.hospitalName);
  // The watermark (DEMO samples only) is drawn first on each page so it sits behind everything else.
  b.setPageHeader(watermark ? () => { b.canvas().rotatedText(watermark, { cx: b.pageW / 2, cy: b.pageH / 2 - 20, size: 58 }); letterhead(); } : letterhead);   // official letterhead on EVERY page; also draws the first one
  d.render(b, m);
  return { ...b.finish(), design: d.id };
};

module.exports = { buildReportPdf, utc };
