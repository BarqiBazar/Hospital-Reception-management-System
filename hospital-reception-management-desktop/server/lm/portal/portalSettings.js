/**
 * @module LM/Portal/Settings
 * Where the hospital's report service is and the secret key to use it: REPORT_API_BASE, REPORT_API_KEY, REPORT_MAILBOX.
 *
 * The key is a SECRET: it is kept in a private file on this computer (never in a database, so it can never replicate, and
 * never in the source code), or taken from the environment variables of the same names. It is never sent to a screen:
 * the screens only learn that a key exists and its last four characters.
 *
 * LOCK: the first save locks the settings with a password the Super Admin chooses. Only a scrypt hash of it is kept (in the
 * same private file, or REPORT_SETTINGS_LOCK_HASH in .env). While locked, nothing can be changed or removed without that
 * password; after 5 wrong passwords every try is refused for 15 minutes.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { LmError } = require("../common/errors");

const MAILBOX_RE = /^[a-z][a-z0-9-]{1,30}$/;
const DEFAULT_MAILBOX = "labreport";
const MAX_TRIES = 5;
const BLOCK_MS = 15 * 60 * 1000;

const badInput = (field, message) => new LmError("LMS_VALIDATION", message, 422, { field });

/** HTTPS only (the key travels in a header). A trailing slash is removed. */
const cleanBase = (v) => {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch (e) { throw badInput("apiBase", "The report service address is not a valid web address."); }
  if (u.protocol !== "https:") throw badInput("apiBase", "The report service address must start with https://");
  if (u.search || u.hash || (u.pathname && u.pathname !== "/")) throw badInput("apiBase", "Enter only the address, for example https://your-hospital.sehatsys.com");
  return u.origin;
};

/**
 * The first part of every online report link (REPORT_LINK_PREFIX). This server adds a random number to it for each report
 * and prints the whole link in the report's QR code. https only; spaces and "#" are not allowed. Empty = not used.
 */
const cleanPrefix = (v) => {
  const s = String(v || "").trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch (e) { throw badInput("reportPrefix", "The report link prefix is not a valid web address."); }
  if (u.protocol !== "https:") throw badInput("reportPrefix", "The report link prefix must start with https://");
  if (s.length > 150 || /[\s#]/.test(s) || u.username || u.password) throw badInput("reportPrefix", "Enter the prefix like https://your-hospital.sehatsys.com/report/ (no spaces, at most 150 characters).");
  return s;
};

/** "scrypt$<salt hex>$<hash hex>": the only form the lock password is ever stored in. */
const hashPassword = (pw) => {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
};
const checkPassword = (pw, stored) => {
  const [kind, saltHex, hashHex] = String(stored || "").split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex || typeof pw !== "string" || !pw) return false;
  const want = Buffer.from(hashHex, "hex");
  const got = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), want.length);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};
const checkNewPassword = (pw) => {
  if (typeof pw !== "string" || pw.length < 8 || pw.length > 200) throw badInput("newPassword", "Choose a lock password of at least 8 characters.");
};

const createPortalSettings = ({ file, env = process.env, now = () => Date.now() }) => {
  const readFile = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { return {}; } };
  const write = (obj) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj), { mode: 0o600 }); };

  /** The effective values (the key included): for the server's own use only. */
  const get = () => {
    const f = readFile();
    return {
      apiBase: String(f.apiBase || env.REPORT_API_BASE || "").trim().replace(/\/+$/, ""),
      apiKey: String(f.apiKey || env.REPORT_API_KEY || "").trim(),
      mailbox: String(f.mailbox || env.REPORT_MAILBOX || DEFAULT_MAILBOX).trim() || DEFAULT_MAILBOX,
      reportPrefix: String((f.reportPrefix !== undefined ? f.reportPrefix : env.REPORT_LINK_PREFIX) || "").trim(),
    };
  };
  const configured = () => { const s = get(); return !!(s.apiBase && s.apiKey); };
  const lockHash = () => String(readFile().lockHash || env.REPORT_SETTINGS_LOCK_HASH || "").trim();
  const locked = () => !!lockHash();

  let wrong = 0;
  let blockedUntil = 0;
  /** Returns when the settings are not locked or `password` opens the lock; throws otherwise. */
  const unlock = (password) => {
    if (!locked()) return;
    if (now() < blockedUntil) throw new LmError("LMS_PORTAL_LOCKED", "Too many wrong passwords. Try again in 15 minutes.", 429, { field: "password" });
    if (checkPassword(password, lockHash())) { wrong = 0; return; }
    const given = typeof password === "string" && !!password;
    if (given) { wrong += 1; if (wrong >= MAX_TRIES) { wrong = 0; blockedUntil = now() + BLOCK_MS; } }
    throw new LmError("LMS_PORTAL_LOCKED", given ? "Wrong lock password." : "These settings are locked. Enter the lock password to change them.", 403, { field: "password" });
  };

  /** What a screen may see: no key, no password hash. */
  const view = () => {
    const s = get();
    return { apiBase: s.apiBase, mailbox: s.mailbox, hasKey: !!s.apiKey, keyHint: s.apiKey ? s.apiKey.slice(-4) : "", configured: !!(s.apiBase && s.apiKey), locked: locked(), reportPrefix: s.reportPrefix };
  };

  /**
   * A blank apiKey keeps the saved one. An empty address with no key turns the feature off.
   * Not locked yet: `newPassword` is required and locks the settings. Locked: `password` must open the lock, and a
   * `newPassword` with it changes the lock password.
   */
  const save = ({ apiBase, mailbox, apiKey, password, newPassword, reportPrefix } = {}) => {
    const wasLocked = locked();
    unlock(password);
    if (!wasLocked || newPassword !== undefined) checkNewPassword(newPassword);
    const cur = readFile();
    const eff = get();
    const next = { ...cur, apiBase: cleanBase(apiBase === undefined ? eff.apiBase : apiBase), mailbox: String(mailbox === undefined ? eff.mailbox : mailbox).trim() || DEFAULT_MAILBOX, apiKey: cur.apiKey || "" };
    if (reportPrefix !== undefined) next.reportPrefix = cleanPrefix(reportPrefix);
    if (!MAILBOX_RE.test(next.mailbox)) throw badInput("mailbox", "The mailbox must be a short lower-case word such as labreport.");
    if (typeof apiKey === "string" && apiKey.trim()) {
      const k = apiKey.trim();
      if (k.length < 16 || k.length > 200 || /\s/.test(k)) throw badInput("apiKey", "The key looks wrong. Paste it exactly as it was given.");
      next.apiKey = k;
    }
    if (newPassword !== undefined) next.lockHash = hashPassword(newPassword);
    write(next);
    return view();
  };

  /** Remove the saved key (the address stays). Needs the lock password when locked. */
  const clearKey = ({ password } = {}) => { unlock(password); const cur = readFile(); cur.apiKey = ""; write(cur); return view(); };

  /** Checks the lock password (counts towards the 5 tries). Throws when wrong. */
  const verify = (password) => { if (!locked()) return true; unlock(password); return true; };

  return { get, view, save, clearKey, configured, locked, verify };
};

module.exports = { createPortalSettings, cleanBase, cleanPrefix, hashPassword, checkPassword, DEFAULT_MAILBOX };
