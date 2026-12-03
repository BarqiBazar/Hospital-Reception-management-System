/**
 * @module LM/Portal/Settings
 * Where the hospital's report service is and the secret key to use it: REPORT_API_BASE, REPORT_API_KEY, REPORT_MAILBOX.
 *
 * The key is a SECRET: it is kept in a private file on this computer (never in a database, so it can never replicate, and
 * never in the source code), or taken from the environment variables of the same names. It is never sent to a screen:
 * the screens only learn that a key exists and its last four characters.
 */
const fs = require("fs");
const path = require("path");
const { LmError } = require("../common/errors");

const MAILBOX_RE = /^[a-z][a-z0-9-]{1,30}$/;
const DEFAULT_MAILBOX = "labreport";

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

const createPortalSettings = ({ file, env = process.env }) => {
  const readFile = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { return {}; } };

  /** The effective values (the key included): for the server's own use only. */
  const get = () => {
    const f = readFile();
    return {
      apiBase: String(f.apiBase || env.REPORT_API_BASE || "").trim().replace(/\/+$/, ""),
      apiKey: String(f.apiKey || env.REPORT_API_KEY || "").trim(),
      mailbox: String(f.mailbox || env.REPORT_MAILBOX || DEFAULT_MAILBOX).trim() || DEFAULT_MAILBOX,
    };
  };
  const configured = () => { const s = get(); return !!(s.apiBase && s.apiKey); };

  /** What a screen may see: no key. */
  const view = () => {
    const s = get();
    return { apiBase: s.apiBase, mailbox: s.mailbox, hasKey: !!s.apiKey, keyHint: s.apiKey ? s.apiKey.slice(-4) : "", configured: !!(s.apiBase && s.apiKey) };
  };

  /** A blank apiKey keeps the saved one. An empty address with no key turns the feature off. */
  const save = ({ apiBase, mailbox, apiKey } = {}) => {
    const cur = readFile();
    const next = { apiBase: cleanBase(apiBase === undefined ? cur.apiBase : apiBase), mailbox: String(mailbox === undefined ? cur.mailbox || DEFAULT_MAILBOX : mailbox).trim() || DEFAULT_MAILBOX, apiKey: cur.apiKey || "" };
    if (!MAILBOX_RE.test(next.mailbox)) throw badInput("mailbox", "The mailbox must be a short lower-case word such as labreport.");
    if (typeof apiKey === "string" && apiKey.trim()) {
      const k = apiKey.trim();
      if (k.length < 16 || k.length > 200 || /\s/.test(k)) throw badInput("apiKey", "The key looks wrong. Paste it exactly as it was given.");
      next.apiKey = k;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next), { mode: 0o600 });
    return view();
  };

  /** Remove the saved key (the address stays). */
  const clearKey = () => { const cur = readFile(); cur.apiKey = ""; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(cur), { mode: 0o600 }); return view(); };

  return { get, view, save, clearKey, configured };
};

module.exports = { createPortalSettings, cleanBase, DEFAULT_MAILBOX };
