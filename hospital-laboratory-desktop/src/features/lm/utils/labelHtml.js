const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmtTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * One printable sample label as a complete HTML document, sized by the Super Admin's label settings
 * (`label.widthMm` x `label.heightMm`; `label.show` chooses the printed lines). Only the chosen lines are printed: no barcode and no
 * sample id, so the default label is just the patient ID and the order number.
 */
export const buildLabelHtml = (data) => {
  const { widthMm, heightMm, show } = data.label;
  const lines = [];
  if (show.patientName) lines.push(`<div class="b">${esc(data.patientName)}</div>`);
  if (show.patientId && data.patientRef) {
    // A narrow label prints the patient ID smaller than the usual 11pt, so its last digits are never cut off.
    // (0.23mm is the width one point of this bold face takes per character.)
    const pt = Math.floor(((widthMm - 3) / (String(data.patientRef).length * 0.23)) * 10) / 10;
    lines.push(`<div class="big"${pt < 11 ? ` style="font-size:${pt}pt"` : ""}>${esc(data.patientRef)}</div>`);
  }
  if (show.orderNumber && data.orderNumber) lines.push(`<div class="big">Order ${esc(data.orderNumber)}</div>`);
  const meta2 = [];
  if (show.sampleType && data.sampleType) meta2.push(esc(data.sampleType));
  if (show.collectedAt && data.collectedAt) meta2.push(esc(fmtTime(data.collectedAt)));
  if (meta2.length) lines.push(`<div>${meta2.join(" &middot; ")}</div>`);
  if (show.tests && data.tests.length) lines.push(`<div class="t">${data.tests.map((t) => esc(t.code)).join(", ")}</div>`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Sample label</title><style>
@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }
html, body { margin: 0; padding: 0; }
.label { box-sizing: border-box; width: ${widthMm}mm; height: ${heightMm}mm; padding: 1.2mm 1.5mm; overflow: hidden; font-family: Arial, Helvetica, sans-serif; font-size: 7pt; line-height: 1.15; page-break-after: always; }
.b { font-weight: 700; font-size: 8pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.t { font-size: 6.5pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.big { font-weight: 700; font-size: 11pt; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style></head><body><div class="label">${lines.join("")}</div></body></html>`;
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
