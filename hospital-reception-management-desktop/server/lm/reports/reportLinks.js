/**
 * @module LM/Reports/Links
 *
 * The secret part of the QR code printed on a laboratory receipt.
 *
 *   token = first 128 bits of HMAC-SHA256(secret, hospital + HMS transaction id)
 *
 * so every order has its own unguessable token, a receipt printed for any order (old or new) works, and nothing has to be
 * written on the order itself. The secret is random, is kept in the laboratory configuration store (shared by the
 * installations of one hospital, included in laboratory backups) and is never sent to any screen: staff only ever receive
 * the finished link of one order, from an endpoint that checks who is asking.
 *
 * Each installation creates a secret only if it has none. If two computers did so before they synchronised, both secrets
 * stay valid: a link is accepted when it matches ANY secret of the hospital, so no printed receipt can stop working.
 *
 * A token only identifies the order. Payment and release are checked again on every download (see the public controller).
 */
const crypto = require("crypto");

const PREFIX = "lms:cfg:rlink:";
const TYPE = "lms_report_secret";
const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;

const createReportLinks = ({ store, now = () => new Date(), random = crypto.randomBytes }) => {
  const secretsOf = async (hospitalId) => (await store.listConfig(PREFIX))
    .filter((d) => d.type === TYPE && d.hospitalId === hospitalId && typeof d.secret === "string" && d.secret.length >= 40)
    .sort((a, b) => (a._id < b._id ? -1 : 1));

  const sign = (secret, hospitalId, txId) => crypto.createHmac("sha256", secret).update(`report-link:v1:${hospitalId}:${txId}`).digest().subarray(0, 16).toString("base64url");

  const pending = new Map();       // one creation at a time per hospital on this computer
  const create = (hospitalId) => {
    if (!pending.has(hospitalId)) {
      const job = (async () => {
        if ((await secretsOf(hospitalId)).length) return;
        const nowIso = now().toISOString();
        await store.create({ _id: `${PREFIX}${random(8).toString("hex")}`, type: TYPE, schemaVersion: 1, hospitalId, lmsCreatedAt: nowIso, secret: random(32).toString("base64") });
      })().finally(() => pending.delete(hospitalId));
      pending.set(hospitalId, job);
    }
    return pending.get(hospitalId);
  };

  /** The token for one order's link (creates the hospital's secret the first time). */
  const tokenFor = async ({ hospitalId, txId }) => {
    let list = await secretsOf(hospitalId);
    if (!list.length) { await create(hospitalId); list = await secretsOf(hospitalId); }
    return sign(list[0].secret, hospitalId, txId);
  };

  /** Does this token belong to this order? Never creates anything. */
  const verify = async ({ hospitalId, txId, token }) => {
    if (typeof token !== "string" || !TOKEN_RE.test(token)) return false;
    const given = Buffer.from(token);
    let ok = false;
    for (const d of await secretsOf(hospitalId)) {
      if (crypto.timingSafeEqual(given, Buffer.from(sign(d.secret, hospitalId, txId)))) ok = true;
    }
    return ok;
  };

  return { tokenFor, verify };
};

module.exports = { createReportLinks, TOKEN_RE, PREFIX, TYPE };
