// jsPDF v2 exports the constructor as a NAMED export — a default import yields the module object, not
// a constructor. jspdf-autotable is imported for its side effect: it registers `doc.autoTable(...)`,
// which is the form that behaves identically across bundlers.
import { jsPDF } from "jspdf";
import "jspdf-autotable";
import Papa from "papaparse";

/**
 * Shared table export — PDF and CSV — for any list screen.
 *
 * The PDF is laid out to match the app's printed paperwork: hospital name, the report's own title and
 * period, a summary strip, then the table, with a page footer. Everything is drawn by jsPDF, so there
 * is no html2canvas round-trip and the text stays selectable/searchable in the produced file.
 *
 * Both helpers take the SAME `columns` / `rows` description, so a screen defines its export once and
 * gets either format from it.
 */

const A4 = { marginX: 36, headerBottom: 96 };
const INK = { text: [17, 24, 39], muted: [100, 116, 139], rule: [17, 24, 39], head: [37, 99, 235] };

const safe = (s) => `${s ?? ""}`;

// Windows-safe file name: no reserved characters, no trailing dots/spaces.
const fileSafe = (s) =>
  safe(s).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "_").replace(/[.\s]+$/, "").slice(0, 120) || "export";

const stamp = () => {
  const d = new Date();
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};

/**
 * @typedef {{ header: string, field?: string, body?: (row:any)=>any, align?: "left"|"right"|"center", width?: number }} ExportColumn
 */

const cellValue = (col, row) => {
  const v = col.body ? col.body(row) : row?.[col.field];
  if (v === undefined || v === null) return "";
  return typeof v === "object" ? safe(v.value ?? "") : safe(v);
};

/**
 * Download the rows as a PDF.
 *
 * @param {object}  o
 * @param {string}  o.title          e.g. "EXPENSE REGISTER"
 * @param {string}  [o.subtitle]     e.g. "01 Jul 2026 – 31 Jul 2026"
 * @param {string}  [o.hospitalName] printed as the letterhead
 * @param {string}  [o.badge]        small tag beside the title
 * @param {ExportColumn[]} o.columns
 * @param {any[]}   o.rows
 * @param {Array<{label:string,value:string}>} [o.summary] key figures printed above the table
 * @param {string}  [o.fileName]     without extension
 * @param {"portrait"|"landscape"}   [o.orientation]
 */
export const exportTablePdf = ({
  title = "REPORT",
  subtitle = "",
  hospitalName = "",
  badge = "",
  columns = [],
  rows = [],
  summary = [],
  fileName,
  orientation = "portrait",
}) => {
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();

  const drawHeader = () => {
    let y = 44;
    if (hospitalName) {
      doc.setFont("helvetica", "bold").setFontSize(13).setTextColor(...INK.text);
      doc.text(safe(hospitalName).toUpperCase(), pageW / 2, y, { align: "center" });
      y += 16;
    }
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK.head);
    doc.text(safe(title).toUpperCase(), pageW / 2, y, { align: "center" });
    y += 14;
    const sub = [subtitle, badge].filter(Boolean).join("   ·   ");
    if (sub) {
      doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...INK.muted);
      doc.text(sub, pageW / 2, y, { align: "center" });
      y += 12;
    }
    doc.setDrawColor(...INK.rule).setLineWidth(1.2);
    doc.line(A4.marginX, y, pageW - A4.marginX, y);
  };

  // Summary strip: "Label  Value" pairs laid out across the page above the table.
  let tableTop = A4.headerBottom;
  if (summary.length) {
    const perRow = Math.min(summary.length, 4);
    const colW = (pageW - A4.marginX * 2) / perRow;
    summary.forEach((s, i) => {
      const x = A4.marginX + (i % perRow) * colW;
      const y = A4.headerBottom + Math.floor(i / perRow) * 30;
      doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...INK.muted);
      doc.text(safe(s.label).toUpperCase(), x, y);
      doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK.text);
      doc.text(safe(s.value), x, y + 13);
    });
    tableTop = A4.headerBottom + Math.ceil(summary.length / perRow) * 30 + 6;
  }

  const columnStyles = {};
  columns.forEach((c, i) => {
    columnStyles[i] = {};
    if (c.align) columnStyles[i].halign = c.align;
    if (c.width) columnStyles[i].cellWidth = c.width;
  });

  doc.autoTable({
    startY: tableTop,
    margin: { left: A4.marginX, right: A4.marginX, top: A4.headerBottom },
    head: [columns.map((c) => c.header)],
    body: rows.map((r) => columns.map((c) => cellValue(c, r))),
    styles: { font: "helvetica", fontSize: 8.5, cellPadding: 4, textColor: INK.text, lineColor: [203, 213, 225], lineWidth: 0.4 },
    headStyles: { fillColor: [241, 245, 249], textColor: INK.text, fontStyle: "bold", lineWidth: 0.6 },
    alternateRowStyles: { fillColor: [250, 250, 252] },
    columnStyles,
    didDrawPage: () => {
      drawHeader();
      const pageH = doc.internal.pageSize.getHeight();
      const n = doc.internal.getNumberOfPages();
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...INK.muted);
      doc.text(`Generated ${new Date().toLocaleString("en-PK")}`, A4.marginX, pageH - 22);
      doc.text(`Page ${n}`, pageW - A4.marginX, pageH - 22, { align: "right" });
    },
  });

  if (!rows.length) {
    doc.setFont("helvetica", "italic").setFontSize(10).setTextColor(...INK.muted);
    doc.text("No records for this selection.", pageW / 2, tableTop + 40, { align: "center" });
  }

  doc.save(`${fileSafe(fileName || title)}_${stamp()}.pdf`);
};

/**
 * Download the same rows as a CSV (opens straight in Excel).
 * Takes the identical columns/rows description as {@link exportTablePdf}.
 */
export const exportTableCsv = ({ title = "export", columns = [], rows = [], fileName }) => {
  const csv = Papa.unparse({
    fields: columns.map((c) => c.header),
    data: rows.map((r) => columns.map((c) => cellValue(c, r))),
  });
  // BOM so Excel reads UTF-8 (patient/staff names) correctly.
  const blob = new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileSafe(fileName || title)}_${stamp()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
