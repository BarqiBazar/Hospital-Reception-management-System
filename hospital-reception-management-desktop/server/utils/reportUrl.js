/**
 * The web address printed inside the report QR code on laboratory receipts.
 *
 * The hospital's "Report link web address" setting wins (a public https address, so patients can scan from anywhere).
 * Until one is set, the server computer's own network address is used: the link then works only on the hospital network.
 * A printed link cannot be changed afterwards, so the settings screen always shows the address in use.
 */
const os = require("os");

// Adapters that are not the hospital network: a QR built on one of them would be unreachable from a phone.
const VIRTUAL = /virtual|vmware|vbox|vethernet|hyper-v|docker|wsl|loopback|bluetooth|tailscale|zerotier|hamachi|\btap\b|\btun\b|vpn/i;
const rank = (ip) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);

const lanAddress = (interfaces = os.networkInterfaces()) => {
  const found = [];
  for (const [name, list] of Object.entries(interfaces || {})) {
    for (const ni of list || []) {
      const v4 = ni && (ni.family === "IPv4" || ni.family === 4);
      if (!v4 || ni.internal || ni.address.startsWith("169.254.")) continue;
      found.push({ ip: ni.address, virtual: VIRTUAL.test(name) || ni.address.startsWith("192.168.56.") });
    }
  }
  found.sort((a, b) => a.virtual - b.virtual || rank(a.ip) - rank(b.ip));
  return found.length ? found[0].ip : "";
};

/** "" stays "" (use the network address); a plain http(s) origin is accepted; anything else is null. */
const normalizeBaseUrl = (value) => {
  const text = `${value ?? ""}`.trim();
  if (!text) return "";
  let url;
  try { url = new URL(text); } catch (e) { return null; }
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
  if ((url.pathname && url.pathname !== "/") || url.search || url.hash || text.length > 200) return null;
  return url.origin;
};

const reportBase = ({ configured, port = process.env.PORT || 8100, interfaces } = {}) => {
  const set = normalizeBaseUrl(configured);
  if (set) return { base: set, source: "configured" };
  const ip = lanAddress(interfaces);
  return ip ? { base: `http://${ip}:${port}`, source: "network" } : { base: "", source: "none" };
};

// ---- the link inside the QR code ---------------------------------------------------------------------------------
// The code prints in the small space of a receipt, so the link is written compactly: HTTP://HOST/R/<order><token>, all
// capitals, which a QR code stores far more densely (scheme, host and this route are not case sensitive). <order> is the
// HMS transaction id (a uuid) and <token> the same 128 bits as before, each as 26 base32 characters.
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

const toBase32 = (buffer) => {
  let bits = 0; let value = 0; let out = "";
  for (const byte of buffer) {
    value = ((value << 8) | byte) & 0xffff; bits += 8;
    while (bits >= 5) { bits -= 5; out += BASE32[(value >> bits) & 31]; }
  }
  return bits ? out + BASE32[(value << (5 - bits)) & 31] : out;
};
const fromBase32 = (text) => {
  let bits = 0; let value = 0; const out = [];
  for (const ch of text) {
    value = ((value << 5) | BASE32.indexOf(ch)) & 0xffff; bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 0xff); }
  }
  return Buffer.from(out);
};

const LINE_RE = /^[1-9]\d{0,4}$/;

/**
 * Compact form for a uuid order id; the long form (still served) for any other id.
 * With `lineNo` the link opens ONE report of the order (the QR code printed on that report): "-<lineNo>" after the
 * compact code, or a third path part in the long form. Without it, the whole order (the receipt's QR code).
 */
const reportUrlFor = (base, txId, token, lineNo) => {
  const line = lineNo !== undefined && lineNo !== null && LINE_RE.test(`${lineNo}`) ? `${lineNo}` : "";
  if (!UUID_RE.test(txId) || !TOKEN_RE.test(token)) return `${base}/r/${encodeURIComponent(txId)}/${token}${line ? `/${line}` : ""}`;
  return `${base.toUpperCase()}/R/${toBase32(Buffer.from(txId.replace(/-/g, ""), "hex"))}${toBase32(Buffer.from(token, "base64url"))}${line ? `-${line}` : ""}`;
};

/** The order id, token (and report line, if any) inside a compact code, or null. Only the exact spelling this module writes (any letter case). */
const parseReportCode = (code) => {
  const m = /^([A-Z2-7]{52})(?:-([1-9]\d{0,4}))?$/.exec(`${code ?? ""}`.toUpperCase());
  if (!m) return null;
  const text = m[1];
  const id = fromBase32(text.slice(0, 26)); const token = fromBase32(text.slice(26));
  if (toBase32(id) + toBase32(token) !== text) return null;
  const h = id.toString("hex");
  return { txId: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, token: token.toString("base64url"), ...(m[2] ? { lineNo: Number(m[2]) } : {}) };
};

module.exports = { lanAddress, normalizeBaseUrl, reportBase, reportUrlFor, parseReportCode };
