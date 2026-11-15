import { barcodeSvg } from "./code128.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * One printable sample label as a complete HTML document, sized by the Super Admin's label settings
 * (`label.widthMm` x `label.heightMm`; `label.show` chooses the printed lines). The Code 128 barcode is the sample id.
 * `svgOf` is injectable so the layout can be tested without a browser.
 */
export const buildLabelHtml = (data, svgOf = barcodeSvg) => {
  const { widthMm, heightMm, show } = data.label;
  const lines = [];
  if (show.patientName) lines.push(`<div class="b">${esc(data.patientName)}</div>`);
  const meta = [];
  if (show.patientId && data.patientRef) meta.push(esc(data.patientRef));
  if (show.orderNumber && data.orderNumber) meta.push(`Order ${esc(data.orderNumber)}`);
  if (meta.length) lines.push(`<div>${meta.join(" &middot; ")}</div>`);
  const meta2 = [];
  if (show.sampleType && data.sampleType) meta2.push(esc(data.sampleType));
  if (show.collectedAt && data.collectedAt) meta2.push(esc(fmtTime(data.collectedAt)));
  if (meta2.length) lines.push(`<div>${meta2.join(" &middot; ")}</div>`);
  if (show.tests && data.tests.length) lines.push(`<div class="t">${data.tests.map((t) => esc(t.code)).join(", ")}</div>`);
  const barHeight = Math.max(6, Math.round(heightMm * 0.38));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(data.sampleId)}</title><style>
@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
html, body { margin: 0; padding: 0; }
.label { box-sizing: border-box; width: ${widthMm}mm; height: ${heightMm}mm; padding: 1.2mm 1.5mm; overflow: hidden; font-family: Arial, Helvetica, sans-serif; font-size: 7pt; line-height: 1.15; page-break-after: always; }
.b { font-weight: 700; font-size: 8pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.t { font-size: 6.5pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar { margin-top: 0.8mm; } .bar svg { width: 100%; height: ${barHeight}mm; display: block; }
.id { text-align: center; font-family: "Courier New", monospace; font-weight: 700; font-size: 8pt; letter-spacing: 0.4pt; }
</style></head><body><div class="label">${lines.join("")}<div class="bar">${svgOf(data.barcodeValue)}</div><div class="id">${esc(data.sampleId)}</div></div></body></html>`;
};

/** Print the label through a hidden frame (works in the Electron window and in a browser). */
export const printLabel = (data) => new Promise((resolve, reject) => {
  try {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(frame);
    const doc = frame.contentWindow.document;
    doc.open(); doc.write(buildLabelHtml(data)); doc.close();
    const done = () => { setTimeout(() => { frame.remove(); resolve(); }, 500); };
    frame.contentWindow.onafterprint = done;
    setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { frame.remove(); reject(e); } }, 150);
    setTimeout(done, 60000);
  } catch (e) { reject(e); }
});
