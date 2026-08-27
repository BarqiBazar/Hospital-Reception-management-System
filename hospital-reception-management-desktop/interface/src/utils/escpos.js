/**
 * ESC/POS byte-stream builder for 80mm thermal receipt printers.
 *
 * WHY this exists instead of printing HTML:
 * SEWOO's signed Windows driver package is broken (its .inf names a catalog file the download does not
 * contain, so Windows 10/11 reject it), which leaves the printer bound to Microsoft's in-box
 * "Generic / Text Only" driver. That driver extracts the text run and discards every graphic and every
 * CSS box — no QR, no borders, no column layout, and no cutter support. Printing HTML through it can
 * never produce a usable slip.
 *
 * Raw ESC/POS side-steps the driver entirely: the spooler passes the bytes through untouched and the
 * PRINTER interprets them, so the QR is drawn by the printer's own firmware (GS ( k) and the cut is a
 * real command (GS V). Verified end-to-end on a Sewoo SLK-TS100.
 *
 * 80mm paper at Font A is 48 columns; every layout helper here is built around that.
 */

/**
 * Printable columns at Font A.
 *
 * NOT a constant, and NOT 48. An 80mm roll is nominally 48 columns, but the deployed Sewoo wraps at
 * 42 — proven on paper: a 46-character row broke after exactly 42 characters. Print width is a
 * property of the individual printer (roll width, margin settings, firmware), so it is configurable
 * and defaults to what the hospital's hardware actually does.
 *
 * `let` + a setter is deliberate: ES module bindings are live, so every module that imported COLS
 * sees the new value the moment setCols runs.
 */
export let COLS = 42;

/** Match the layout to a printer that measured differently. */
export const setCols = (n) => {
  const v = Number(n);
  if (Number.isFinite(v) && v >= 24 && v <= 96) COLS = Math.floor(v);
  return COLS;
};
/** 80mm roll at 203dpi = 576 addressable dots. Page-mode coordinates are in these units. */
export const DOTS = 576;
export const CHAR_W = 12;   // Font A cell width
export const LINE_H = 24;   // Font A cell height
export const CHAR_W_B = 9;  // Font B cell width — the printer's small face, 9x17 dots

/**
 * Printable columns at FONT B, for the current paper (derived from COLS, not a fixed number).
 *
 * Font B is narrower than Font A (9 dots vs 12), so more of it fits the same physical roll — but
 * "more" has to scale with whatever COLS was actually measured at for THIS printer/roll, or a
 * caption sized for an 80mm roll's Font B capacity silently runs off the edge of a 58mm one. Found
 * exactly that way: a virtual-printer render of the writing-area caption on a 58mm/32-col roll
 * overflowed past the printable width because it was wrapped (or not wrapped at all) against a
 * hardcoded 64, which assumes the 80mm roll's width.
 */
export const colsB = () => Math.max(8, Math.floor((COLS * CHAR_W) / CHAR_W_B));

const ESC = 0x1b;
const GS = 0x1d;

// The printer's default code page is a single-byte set (CP437-ish). Transliterate the typographic
// characters the UI uses so they don't print as garbage.
const TRANSLITERATE = {
  "·": "-", "—": "-", "–": "-", "•": "*", "₨": "Rs", "→": "->",
  "“": '"', "”": '"', "‘": "'", "’": "'", "…": "...", " ": " ",
};
export const ascii = (s) =>
  `${s ?? ""}`
    .replace(/[·—–•₨→““”‘’… ]/g, (c) => TRANSLITERATE[c] ?? c)
    .replace(/[^\x20-\x7E\n]/g, ""); // drop anything else outside printable ASCII

/** Word-wrap to `width`, breaking over-long words rather than overflowing the column. */
export const wrap = (text, width = COLS) => {
  const out = [];
  for (const paragraph of ascii(text).split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (!line.length) {
        line = word;
      } else if (line.length + 1 + word.length <= width) {
        line += ` ${word}`;
      } else {
        out.push(line);
        line = word;
      }
      while (line.length > width) {
        out.push(line.slice(0, width));
        line = line.slice(width);
      }
    }
    out.push(line);
  }
  return out;
};

/**
 * Fluent builder. Every method returns `this`; `build()` yields the Uint8Array to spool.
 *
 *   new Escpos().init().center().bold(true).text("TITLE").feed(2).cut().build()
 */
export class Escpos {
  constructor() {
    this.bytes = [];
    // Tracks whether the last thing emitted was a horizontal rule, so a section that closes itself
    // with one and a footer that opens with one do not draw two rules back to back.
    this.lastRule = false;
  }

  raw(...vals) {
    for (const v of vals) {
      if (typeof v === "string") {
        // latin1/byte encoding by hand. `Buffer` is a NODE global and does not exist in the renderer
        // (contextIsolation on, nodeIntegration off) — using it here threw, and the caller's fallback
        // silently printed the HTML slip instead, which is exactly what a text-only driver mangles.
        for (let i = 0; i < v.length; i += 1) this.bytes.push(v.charCodeAt(i) & 0xff);
      } else if (Array.isArray(v)) {
        this.bytes.push(...v);
      } else {
        this.bytes.push(v);
      }
    }
    return this;
  }

  /** Reset the printer to a known state — always start a document with this. */
  init() { return this.raw(ESC, 0x40); }

  left() { return this.raw(ESC, 0x61, 0); }
  center() { return this.raw(ESC, 0x61, 1); }
  right() { return this.raw(ESC, 0x61, 2); }

  bold(on = true) { return this.raw(ESC, 0x45, on ? 1 : 0); }

  /**
   * Select the character face: 0 = Font A (12x24, 48 cols), 1 = Font B (9x17, 64 cols).
   * Font B is how the footer credit and the address line shrink out of the way instead of competing
   * with the patient's details for attention — and it costs less roll per line.
   */
  font(n = 0) { return this.raw(ESC, 0x4d, n ? 1 : 0); }
  underline(on = true) { return this.raw(ESC, 0x2d, on ? 1 : 0); }

  /**
   * Character magnification. `w`/`h` are 1..8 multipliers (1 = normal).
   * GS ! packs width in the high nibble and height in the low nibble.
   */
  size(w = 1, h = 1) {
    const n = ((Math.max(1, Math.min(8, w)) - 1) << 4) | (Math.max(1, Math.min(8, h)) - 1);
    return this.raw(GS, 0x21, n);
  }

  /** A line of text (ASCII-sanitised) plus a newline. */
  text(s = "") { this.lastRule = false; return this.raw(ascii(s), "\n"); }

  /**
   * Text WITHOUT a newline, so size/weight can change mid-line — e.g. a small "SERIAL" label followed
   * by the number at double size on the same row, instead of spending two rows of roll on it.
   */
  part(s = "") { if (s !== "") this.lastRule = false; return this.raw(ascii(s)); }

  /** End the current line started with part(). */
  nl(n = 1) { for (let i = 0; i < n; i += 1) this.raw("\n"); return this; }

  /** Text wrapped to the paper width, one printer line per wrapped line. */
  wrapped(s, width = COLS) { wrap(s, width).forEach((l) => this.text(l)); return this; }

  /**
   * A pre-laid-out row: printed verbatim when it fits, wrapped when it does not.
   *
   * `wrapped` alone cannot be used for these — it normalises runs of spaces, which would destroy the
   * padding that lines "Age: .. / Sex: .." up into columns. And plain `text` cannot be used either:
   * an over-long row does not overflow harmlessly, it wraps mid-word and drags the rest of the slip
   * out of alignment (which is what put "Time: 09:1 / 9 am" on two lines).
   */
  line(s = "") {
    const v = ascii(s);
    return v.length <= COLS ? this.text(v) : this.wrapped(v);
  }

  /** A full-width horizontal rule. */
  rule(ch = "-") { this.text(ch.repeat(COLS)); this.lastRule = true; return this; }

  /** A rule only if one is not already there - see `lastRule`. */
  ruleOnce(ch = "-") { return this.lastRule ? this : this.rule(ch); }

  /**
   * Note that something was drawn that `text`/`part` did not emit — a raster band, for instance — so
   * `ruleOnce` still knows a rule is needed after it.
   */
  markDrawn() { this.lastRule = false; return this; }

  /** "Label: value", wrapped so a long value continues under itself rather than overflowing. */
  kv(label, value, placeholder = "-") {
    const v = ascii(value) || placeholder;
    const head = `${ascii(label)} `;
    const lines = wrap(v, COLS - head.length);
    this.text(head + (lines[0] || ""));
    for (const cont of lines.slice(1)) this.text(" ".repeat(head.length) + cont);
    return this;
  }

  /** Two "Label: value" fields side by side, each in half the paper width. */
  kvPair(l1, v1, l2, v2, placeholder = "-") {
    const half = Math.floor(COLS / 2);
    const a = `${ascii(l1)} ${ascii(v1) || placeholder}`.slice(0, half - 1);
    const b = `${ascii(l2)} ${ascii(v2) || placeholder}`.slice(0, half - 1);
    return this.text(a.padEnd(half, " ") + b);
  }

  /** Blank writing space for the doctor — plain feed, the cheapest thing a thermal head can do. */
  space(lines = 4) { return this.feed(lines); }

  /** Advance the paper by whole lines (ESC d). */
  feed(lines = 1) { return this.raw(ESC, 0x64, Math.max(0, Math.min(255, lines))); }

  /**
   * Advance by an exact number of DOTS (ESC J), not whole lines.
   *
   * The doctor's writing area is specified in inches, and rounding it to whole lines would make its
   * height depend on the current line spacing. ESC J takes one byte, so long feeds are chunked.
   */
  feedDots(dots = 0) {
    let left = Math.max(0, Math.round(dots));
    while (left > 0) {
      const step = Math.min(255, left);
      this.raw(ESC, 0x4a, step);
      left -= step;
    }
    return this;
  }

  /*
   * PAGE MODE IS NOT USED HERE, deliberately.
   *
   * Page mode (ESC L / ESC W / ESC $ / GS $ / ESC FF) buffers a rectangle so text and a QR can be
   * placed at coordinates and share rows. It is an OPTIONAL part of ESC/POS, and the deployed Sewoo
   * does not implement it: given a positioned band it ignored the commands, ran every detail line
   * together into one unbroken string and dropped the QR. Two-column layout is done instead by
   * composing the band as a raster image - see utils/escposRaster.
   */

  /**
   * A QR code drawn by the PRINTER's own firmware (GS ( k).
   *
   * Used for the fallback layout, where the symbol sits centred on rows of its own. The printer draws
   * it, so nothing depends on this machine having a canvas or the right fonts — verified working on
   * the Sewoo. The side-by-side layout cannot use this (a firmware-drawn QR always takes whole rows)
   * and composes a raster instead.
   *
   * @param {string} data     payload (the patient ref)
   * @param {number} module   module size 1..16 (dot size)
   * @param {string} ecLevel  "L" | "M" | "Q" | "H"
   */
  qr(data, module = 6, ecLevel = "M") {
    const payload = ascii(data);
    if (!payload) return this;
    const EC = { L: 48, M: 49, Q: 50, H: 51 };
    this.raw(GS, 0x28, 0x6b, 4, 0, 49, 65, 50, 0);                    // fn 165: model 2
    this.raw(GS, 0x28, 0x6b, 3, 0, 49, 67, Math.max(1, Math.min(16, module)));  // fn 167: module size
    this.raw(GS, 0x28, 0x6b, 3, 0, 49, 69, EC[ecLevel] ?? EC.M);      // fn 169: EC level
    const len = payload.length + 3;                                   // fn 180: store payload
    this.raw(GS, 0x28, 0x6b, len & 0xff, (len >> 8) & 0xff, 49, 80, 48, payload);
    this.raw(GS, 0x28, 0x6b, 3, 0, 49, 81, 48);                       // fn 181: print it
    return this.markDrawn();
  }

  /**
   * Cut the paper. Feeds first so the last printed line clears the cutter, which sits ~10-15mm past
   * the print head — without that feed the tail stays inside the mechanism.
   */
  cut(feedLines = 4, partial = true) {
    this.feed(feedLines);
    return this.raw(GS, 0x56, partial ? 66 : 65, 0);
  }

  /**
   * Cut with the trailing feed measured in DOTS, so the bottom margin can be trimmed finely.
   *
   * `GS V 66 n` already feeds the paper to the cutting position before cutting — the printer knows the
   * distance from its own print head to its own blade. The extra feed here is only the visible margin
   * BELOW the last line, so it can be small; whole lines of ESC d were overshooting it.
   */
  cutDots(dots = 24, partial = true) {
    this.feedDots(dots);
    return this.raw(GS, 0x56, partial ? 66 : 65, 0);
  }

  build() { return Uint8Array.from(this.bytes); }
}

export default Escpos;
