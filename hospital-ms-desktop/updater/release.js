/**
 * THE SIGNED RELEASE FILE, `release.json`. It lists every installer of one version with its size and SHA-512, and is
 * signed with a private key that only the vendor holds. The apps carry the public keys (keys.js), so neither a hacked
 * website nor anything on the hospital network can make an app install a file the vendor did not publish.
 *
 *   { "format": 1, "keyId": "2026-a", "payload": "<base64 of the JSON below>", "signature": "<base64, Ed25519>" }
 *   payload: { product: "hrms", version, published, files: [{ app, kind, name, size, sha512 }] }
 *
 * One file, so the list and its signature can never be uploaded out of step.
 * Pure Node: used by the apps, the server and the release command.
 */
const crypto = require("crypto");

const PRODUCT = "hrms";
const APPS = ["server", "client", "lab", "ms"];
const KINDS = ["nsis", "appimage", "deb"];
const VERSION = /^\d+\.\d+\.\d+$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;          // no folders, no spaces, nothing to escape in a URL
const SHA512 = /^[A-Za-z0-9+/]{86}==$/;
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const MAX_ENVELOPE = 1024 * 1024;

/** -1, 0 or 1. Both must be x.y.z. */
const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => {
    if (!VERSION.test(String(v))) throw new Error(`"${v}" is not a version number`);
    return String(v).split(".").map(Number);
  });
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
};

const fail = (why) => { throw new Error(`The update information cannot be trusted: ${why}`); };

const checkPayload = (payload) => {
  if (!payload || payload.product !== PRODUCT) fail("it is not for this system");
  if (!VERSION.test(payload.version)) fail("bad version number");
  if (!Array.isArray(payload.files) || !payload.files.length) fail("no files");
  const names = new Set();
  const targets = new Set();
  for (const f of payload.files) {
    if (!f || !APPS.includes(f.app) || !KINDS.includes(f.kind)) fail("unknown app or file type");
    if (!FILE_NAME.test(f.name) || f.name === "release.json" || names.has(f.name.toLowerCase())) fail("bad file name");
    if (!Number.isInteger(f.size) || f.size <= 0 || f.size > MAX_FILE) fail("bad file size");
    if (!SHA512.test(f.sha512)) fail("bad file fingerprint");
    if (targets.has(`${f.app}/${f.kind}`)) fail("two files for the same app");
    names.add(f.name.toLowerCase());
    targets.add(`${f.app}/${f.kind}`);
  }
  return payload;
};

/** @returns {string} the text of release.json */
const signRelease = (payload, { privateKey, passphrase, keyId }) => {
  checkPayload(payload);
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  const signature = crypto.sign(null, Buffer.from(body, "utf8"), { key: privateKey, passphrase }).toString("base64");
  return JSON.stringify({ format: 1, keyId, payload: body, signature }, null, 2);
};

/**
 * @param {string|Buffer} text   release.json
 * @param {{id: string, publicKey: string}[]} keys
 * @returns the payload. Throws unless one of `keys` signed exactly this content.
 */
const verifyRelease = (text, keys) => {
  if (!Array.isArray(keys) || !keys.length) fail("this copy of the app has no update key");
  if (!text || text.length > MAX_ENVELOPE) fail("empty or oversized file");
  let envelope;
  try { envelope = JSON.parse(String(text)); } catch (e) { fail("it is not a release file"); }
  if (!envelope || envelope.format !== 1 || typeof envelope.payload !== "string" || typeof envelope.signature !== "string") fail("unknown format");
  const key = keys.find((k) => k.id === envelope.keyId);
  if (!key) fail("signed with an unknown key");
  const ok = crypto.verify(null, Buffer.from(envelope.payload, "utf8"), key.publicKey, Buffer.from(envelope.signature, "base64"));
  if (!ok) fail("the signature does not match");
  let payload;
  try { payload = JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8")); } catch (e) { fail("unreadable content"); }
  return checkPayload(payload);
};

const selectFile = (release, { app, kind }) => release.files.find((f) => f.app === app && f.kind === kind) || null;

module.exports = { signRelease, verifyRelease, selectFile, compareVersions, APPS, KINDS, VERSION, FILE_NAME, MAX_ENVELOPE };
