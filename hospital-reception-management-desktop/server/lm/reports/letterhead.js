/**
 * @module LM/Reports/Letterhead
 *
 * The OFFICIAL Government of AJK / District Headquarter Hospital letterhead, shared by every report design:
 * white background, black heading text, the Health Department emblem on the left and the AJK state emblem on the
 * right. The two emblems are the supplied official JPEG files (assets/), embedded UNCHANGED (no re-encoding, no
 * redrawing) and drawn at their own aspect ratio so they are never stretched.
 *
 * Source files: development-utils/ajkgovhealthlogoleft.jpg and ajkgovhealthlogoright.jpg.
 * Resolution: 279x254 px (left) and 151x137 px (right). At the 56 pt height used here that is ~360 dpi (left) and
 * ~195 dpi (right): sharp on screen and acceptable for office printing; higher-resolution originals would improve
 * the right emblem for professional offset printing.
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.join(__dirname, "assets");
const LEFT_FILE = "ajk-health-department-emblem.jpg";
const RIGHT_FILE = "ajk-state-emblem.jpg";
const GOVT_LINE = "Government of AJK - Health Department";
const HOSPITAL_LINE = "District Headquarter Hospital";
const EMBLEM_HEIGHT = 56;
const LETTERHEAD_DROP = 62;                                              // vertical space the letterhead uses (pt)

let cache = null;
const load = () => {
  if (!cache) cache = { left: fs.readFileSync(path.join(ASSETS, LEFT_FILE)), right: fs.readFileSync(path.join(ASSETS, RIGHT_FILE)) };
  return cache;
};

/**
 * Registers the emblems with a builder and returns `draw()`, which paints the letterhead at the top of the CURRENT
 * page and moves the flow cursor below it. Called for every page (the builder's page header).
 */
const createLetterhead = (b, hospitalName = "") => {
  const { left, right } = load();
  const L = b.addImage(left); const R = b.addImage(right);
  const lw = (EMBLEM_HEIGHT * L.width) / L.height; const rw = (EMBLEM_HEIGHT * R.width) / R.height;
  // The big line is the hospital name from the system configuration (Hospital Name); a long name is drawn smaller so it stays between the emblems.
  const name = String(hospitalName || "").replace(/\s+/g, " ").trim() || HOSPITAL_LINE;
  const nameSize = Math.max(11, Math.min(20, Math.floor(380 / (name.length * 0.6))));
  return () => {
    const c = b.canvas();
    const top = b.pageH - 30;
    c.image(L.id, b.margin, top - EMBLEM_HEIGHT, lw, EMBLEM_HEIGHT);
    c.image(R.id, b.pageW - b.margin - rw, top - EMBLEM_HEIGHT, rw, EMBLEM_HEIGHT);
    c.text(GOVT_LINE, { x: b.margin, y: top - 19, size: 11.5, bold: true, align: "center", width: b.pageW - 2 * b.margin });
    c.text(name, { x: b.margin, y: top - 43, size: nameSize, bold: true, align: "center", width: b.pageW - 2 * b.margin });
    b.setPos(top - LETTERHEAD_DROP);
  };
};

module.exports = { createLetterhead, GOVT_LINE, HOSPITAL_LINE, EMBLEM_HEIGHT, LETTERHEAD_DROP, LEFT_FILE, RIGHT_FILE };
