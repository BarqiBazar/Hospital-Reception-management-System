import QRCode from "qrcode";

/**
 * Raster (bit-image) composition for the thermal printer.
 *
 * WHY: the reception slip needs the patient's details on the LEFT and the QR on the RIGHT of the same
 * rows. A thermal printer in its normal mode commits one line at a time, so a QR drawn by the printer
 * (GS ( k) always takes rows of its own — text can never sit beside it. The ESC/POS feature that would
 * allow it, PAGE MODE, is optional in the standard and the deployed Sewoo does not implement it: it
 * ignored the positioning commands, ran the detail lines together into one unbroken string and dropped
 * the QR entirely.
 *
 * So the band is composed here into a single 1-bit image — text and QR already side by side — and sent
 * as one GS v 0 raster. The printer does no layout at all; it just prints the dots it is given. GS v 0
 * is the command used for logos and is far more widely implemented than page mode.
 *
 * Coordinates are printer dots. An 80mm head is 576 dots; the deployed unit prints 42 columns of a
 * 12-dot font, i.e. 504.
 */

/** Encode a payload to a module matrix. `qrcode` is a well-tested encoder — this is not hand-rolled. */
export const qrMatrix = (text, ecLevel = "M") => {
  const q = QRCode.create(String(text), { errorCorrectionLevel: ecLevel });
  const size = q.modules.size;
  const data = q.modules.data;
  return { size, at: (x, y) => !!data[y * size + x] };
};

/**
 * A 1-bit canvas of printer dots.
 *
 * Width is rounded UP to a whole byte because GS v 0 addresses each row as a whole number of bytes;
 * a width that is not a multiple of 8 would shear every row against the next.
 */
export class Bitmap {
  constructor(width, height) {
    this.w = Math.ceil(width / 8) * 8;
    this.h = Math.max(0, Math.floor(height));
    this.px = new Uint8Array(this.w * this.h);
  }

  set(x, y, on = 1) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return this;
    this.px[y * this.w + x] = on ? 1 : 0;
    return this;
  }

  fillRect(x, y, w, h, on = 1) {
    for (let dy = 0; dy < h; dy += 1) for (let dx = 0; dx < w; dx += 1) this.set(x + dx, y + dy, on);
    return this;
  }

  /**
   * Draw a QR matrix with an explicit QUIET ZONE.
   *
   * The quiet zone is not decoration — the spec requires 4 modules of clear margin, and a scanner will
   * refuse a symbol that runs straight into neighbouring text. The printer's own GS ( k adds this
   * itself; drawing the matrix by hand means adding it by hand.
   */
  drawQr(matrix, x, y, module = 3, quiet = 4) {
    const off = quiet * module;
    const side = (matrix.size + quiet * 2) * module;
    this.fillRect(x, y, side, side, 0);           // white field, so the quiet zone is really clear
    for (let my = 0; my < matrix.size; my += 1) {
      for (let mx = 0; mx < matrix.size; mx += 1) {
        if (matrix.at(mx, my)) this.fillRect(x + off + mx * module, y + off + my * module, module, module, 1);
      }
    }
    return this;
  }

  /** Total dots the symbol will occupy, quiet zone included — the caller needs this to lay the band out. */
  static qrSide(matrix, module = 3, quiet = 4) { return (matrix.size + quiet * 2) * module; }

  /**
   * Pack to the GS v 0 raster bit-image command.
   * `GS v 0 m xL xH yL yH d1..dk`, where x is the row width in BYTES and y the height in dots.
   */
  toEscpos() {
    const bytesPerRow = this.w / 8;
    const out = [0x1d, 0x76, 0x30, 0,
      bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff,
      this.h & 0xff, (this.h >> 8) & 0xff];
    for (let y = 0; y < this.h; y += 1) {
      for (let b = 0; b < bytesPerRow; b += 1) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit += 1) {
          if (this.px[y * this.w + b * 8 + bit]) byte |= 0x80 >> bit;   // MSB is the leftmost dot
        }
        out.push(byte);
      }
    }
    return out;
  }
}

/**
 * Blit an already-decoded 1-bit mask into this bitmap.
 */
Bitmap.prototype.drawMask = function drawMask(mask, x, y) {
  if (!mask) return this;
  for (let my = 0; my < mask.h; my += 1) {
    for (let mx = 0; mx < mask.w; mx += 1) {
      if (mask.at(mx, my)) this.set(x + mx, y + my, 1);
    }
  }
  return this;
};

/**
 * Decode an image (data URI) to a 1-bit mask that fits inside `maxW` x `maxH` dots.
 *
 * A thermal head has no grey: every pixel is a dot or nothing. The emblems are grayscale with a
 * transparent background, so anything transparent stays blank and anything darker than `threshold`
 * becomes a dot. The threshold is high (200) on purpose — an emblem thinned to only its darkest
 * strokes is unrecognisable at 7mm, so it is better to err towards ink.
 *
 * Results are cached: the same two emblems are drawn on every slip, and decoding a PNG per print is
 * work the desk would feel.
 */
const maskCache = new Map();
export const loadBitonal = (src, maxW = 64, maxH = 64, threshold = 200) => {
  if (!src || typeof document === "undefined") return Promise.resolve(null);
  const key = `${src.length}:${src.slice(-24)}:${maxW}x${maxH}:${threshold}`;
  if (maskCache.has(key)) return Promise.resolve(maskCache.get(key));
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data;
        const bits = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i += 1) {
          const a = d[i * 4 + 3];
          const lum = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
          bits[i] = (a > 64 && lum < threshold) ? 1 : 0;
        }
        const mask = { w, h, at: (x, y) => !!bits[y * w + x] };
        maskCache.set(key, mask);
        resolve(mask);
      } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
};

/**
 * The slip letterhead as ONE image: emblem, hospital identity, emblem — across the same row.
 *
 * Exactly the same reason the QR band is a raster. The printer cannot place anything beside anything;
 * it prints one line at a time. Composing the band here is the only way the two government emblems can
 * flank the hospital name rather than each taking rows of their own.
 *
 * @param {Array<{text:string,charW?:number,lineH?:number,fontPx?:number,baseline?:number}>} lines
 */
export const headerBandRaster = (lines, left, right, { width = 504, gap = 10 } = {}) => {
  const src = (lines || []).filter((l) => l && `${l.text}`.trim());
  if (!src.length) return null;
  const lw = left ? left.w : 0;
  const rw = right ? right.w : 0;
  const textW = Math.max(60, width - lw - rw - gap * 2);

  // WRAP each identity line to the space left beside the emblem — never truncate it. "District
  // Headquarter Hospital Bagh" is 34 characters and the column holds 32, and a hospital whose name is
  // cut off mid-word on every ticket it issues is a defect, not a layout compromise.
  const rows = [];
  for (const l of src) {
    const charW = l.charW || 12;
    const cols = Math.max(4, Math.floor(textW / charW));
    const words = `${l.text}`.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (next.length <= cols) { line = next; continue; }
      if (line) rows.push({ ...l, text: line });
      // A single word longer than the column is broken rather than allowed to overflow the emblem.
      let rest = w;
      while (rest.length > cols) { rows.push({ ...l, text: rest.slice(0, cols) }); rest = rest.slice(cols); }
      line = rest;
    }
    if (line) rows.push({ ...l, text: line });
  }
  if (!rows.length) return null;

  const textH = rows.reduce((n, l) => n + (l.lineH || 24), 0);
  const h = Math.max(textH, left?.h || 0, right?.h || 0) + 2;
  const bmp = new Bitmap(width, h);

  if (left) bmp.drawMask(left, 0, Math.max(0, Math.floor((h - left.h) / 2)));
  if (right) bmp.drawMask(right, bmp.w - rw, Math.max(0, Math.floor((h - right.h) / 2)));

  // Centre the text block vertically between the emblems, and each line horizontally in the gap.
  let y = Math.max(0, Math.floor((h - textH) / 2));
  for (const l of rows) {
    const charW = l.charW || 12;
    const lineH = l.lineH || 24;
    const text = `${l.text}`;
    const x = lw + gap + Math.max(0, Math.floor((textW - text.length * charW) / 2));
    drawTextInto(bmp, [text], {
      x, y, charW, lineH,
      fontPx: l.fontPx || Math.round(lineH * 0.82),
      baseline: l.baseline || Math.round(lineH * 0.78),
    });
    y += lineH;
  }
  return bmp.toEscpos();
};

/**
 * Rasterise monospaced text into a bitmap through a canvas.
 *
 * Each character is placed at a FIXED pitch rather than let the font advance naturally: the slip's
 * columns ("Age: .. / Sex: ..") only line up if every glyph occupies exactly one cell, and a font
 * that is not truly monospaced — or a fallback font on a machine without the expected one — would
 * otherwise drift across the row.
 *
 * Antialiased edges are thresholded to ink/no-ink; there is no grey on a thermal head.
 */
export const drawTextInto = (bmp, lines, {
  x = 0, y = 0, charW = 12, lineH = 24, fontPx = 20, baseline = 18, threshold = 160,
} = {}) => {
  if (!lines.length) return bmp;
  const w = bmp.w;
  const h = lines.length * lineH;
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) return bmp;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  ctx.font = `${fontPx}px "Consolas", "DejaVu Sans Mono", "Courier New", monospace`;
  lines.forEach((line, row) => {
    const str = `${line}`;
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (ch === " ") continue;
      ctx.fillText(ch, i * charW, row * lineH + baseline);
    }
  });
  const img = ctx.getImageData(0, 0, w, h).data;
  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      const i = (py * w + px) * 4;
      // Luminance of the painted pixel; anything darker than the threshold becomes a dot.
      const lum = (img[i] * 0.299 + img[i + 1] * 0.587 + img[i + 2] * 0.114);
      if (img[i + 3] > 32 && lum < threshold) bmp.set(x + px, y + py, 1);
    }
  }
  return bmp;
};

/**
 * The whole point of this module: detail lines on the left, QR on the right, ONE image.
 *
 * @param {string[]} lines   already laid out, one per row
 * @param {string}   ref     QR payload
 * @param {object}   opts    { width, module, charW, lineH, gap, box }
 *                           `box`: a fixed square (dots) the code must fit, whatever its version; the module size follows.
 * @returns {number[]|null}  GS v 0 byte sequence, or null when there is nothing to draw
 */
export const detailBandRaster = (lines, ref, {
  width = 504, module = 4, charW = 12, lineH = 24, gap = 8, quiet = 4, box,
} = {}) => {
  if (!ref || !lines?.length) return null;
  const m = qrMatrix(ref, "M");
  const side = box || Bitmap.qrSide(m, module, quiet);
  const textH = lines.length * lineH;
  const h = Math.max(textH, side);
  const bmp = new Bitmap(width, h);
  const qrX = Math.max(0, bmp.w - side);
  // The QR is vertically centred against the text block so the band does not look bottom-heavy when
  // the patient has fewer fields than the symbol is tall.
  const qrY = Math.max(0, Math.floor((h - side) / 2));
  if (box) {
    // Largest whole module that fits, centred in the box; the slip's white paper adds to the clear margin around it.
    const fitted = Math.max(1, Math.floor(box / (m.size + 1)));
    const inset = Math.floor((box - m.size * fitted) / 2);
    bmp.drawQr(m, qrX + inset, qrY + inset, fitted, 0);
  } else {
    bmp.drawQr(m, qrX, qrY, module, quiet);
  }
  drawTextInto(bmp, lines, { x: 0, y: 0, charW, lineH });
  return bmp.toEscpos();
};

/** Columns of text that fit to the left of the QR, so the caller can lay lines out before drawing. */
export const bandTextCols = (ref, { width = 504, module = 4, charW = 12, gap = 8, quiet = 4, box } = {}) => {
  if (!ref) return Math.floor(width / charW);
  const side = box || Bitmap.qrSide(qrMatrix(ref, "M"), module, quiet);
  return Math.max(8, Math.floor((width - side - gap) / charW));
};
