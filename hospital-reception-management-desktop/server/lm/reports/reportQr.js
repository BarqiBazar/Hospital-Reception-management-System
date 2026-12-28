/**
 * @module LM/Reports/ReportQr
 *
 * The QR code printed on every laboratory report.
 *
 *   - A generated report: a LINK (facts.url) that opens this report on the phone that scans it (GET /r/<code>-<line>,
 *     controllers/publicReport.controller). The link is unguessable; the server checks it, the payment and the release on
 *     every scan, and always gives the current version, so a corrected report opens the correction.
 *   - Previews, samples, or a computer with no network address: the report's own facts as PLAIN TEXT, which a phone can
 *     read with no internet and no server. That copy is NOT proof that a report is genuine.
 *
 * Drawn as vector squares (no image), so it is sharp at any print size and survives pdfMerge unchanged.
 */
const QRCode = require("qrcode");

// The first line must never look like "word:...": phone cameras read that as a web or app address and then show
// "No usable data found" instead of the text. A heading with a space in it cannot be mistaken for one.
const HEADING = "LABORATORY REPORT";
const SIZE = 62;                      // points (about 21.9 mm): fits under the letterhead rule, beside the title block
const MAX_VALUE = 60;                 // characters per fact, so the code never becomes too fine to scan
const FINE_GRID = 49;                 // modules; above this the lighter error correction is used to keep the squares large

/** One fact on one line: line breaks and runs of spaces collapse (a value can never add a line of its own). */
const oneLine = (v) => Array.from(String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\s]+/g, " ").trim()).slice(0, MAX_VALUE).join("").trim();

/** DD Mon YYYY in the server computer's local time; empty when the time is missing or invalid. */
const dateText = (iso) => {
  const d = new Date(iso || "");
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${d.getFullYear()}`;
};

/** @param {object} facts  { hospitalName, reportId, patientId, patientName, testName, reportDate (ISO), status } */
const qrFacts = (facts) => [
  HEADING,
  ...[
    ["Hospital", facts.hospitalName], ["Report ID", facts.reportId], ["Patient ID", facts.patientId], ["Patient Name", facts.patientName],
    ["Test", facts.testName], ["Report Date", dateText(facts.reportDate)], ["Status", facts.status],
  ].map(([label, value]) => `${label}: ${oneLine(value) || "-"}`),
].join("\n");

/** What the code holds: the report's link when there is one, otherwise its facts as text. */
const qrText = (facts) => (facts && /^https?:\/\//i.test(`${facts.url || ""}`) ? `${facts.url}` : qrFacts(facts));

/** The module grid for a text (medium error correction, low only when medium would make the squares small). */
const modulesFor = (text) => {
  const medium = QRCode.create(text, { errorCorrectionLevel: "M" }).modules;
  return medium.size <= FINE_GRID ? medium : QRCode.create(text, { errorCorrectionLevel: "L" }).modules;
};

/** Draw the code with its top-right corner at (right, top), at most SIZE points wide, on a white patch. */
const drawReportQr = (canvas, facts, { right, top }) => {
  const modules = modulesFor(qrText(facts));
  const n = modules.size;
  const cell = Math.floor((SIZE / n) * 100) / 100;                     // two decimals = exact in the PDF, so no hairline gaps
  const side = cell * n;
  const x = right - side; const y = top - side;
  const squares = [];
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col < n; col += 1) {
      if (!modules.get(row, col)) continue;
      let end = col + 1;
      while (end < n && modules.get(row, end)) end += 1;               // neighbours in a row are one rectangle
      squares.push([x + col * cell, y + (n - 1 - row) * cell, (end - col) * cell, cell]);
      col = end - 1;
    }
  }
  canvas.fillRect(x - 1, y - 1, side + 2, side + 2, [1, 1, 1]);
  canvas.fillRects(squares);
  return { x, y, side, modules: n };
};

module.exports = { drawReportQr, qrText, qrFacts, modulesFor, dateText, SIZE, HEADING, MAX_VALUE };
