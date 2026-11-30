/**
 * PUBLIC, no login: what a patient's phone gets after scanning the QR code on a laboratory test token.
 *
 *   GET  /r/:code            (what tokens carry: order and token written compactly, utils/reportUrl)
 *   GET  /r/:txId/:token     (the long form of the same two values)
 *     link not genuine            -> "This link is not valid."
 *     no CNIC saved               -> visit the reception desk
 *     genuine link                -> "Enter your CNIC" (no patient details)
 *   POST the same address, field `cnic`
 *     wrong CNIC                  -> the form again; after MAX_TRIES wrong ones the order is locked for a while
 *     correct CNIC                -> redirect to ?k=<pass>
 *   GET  ...?k=<pass>
 *     nothing paid                -> payment pending
 *     part paid                   -> remaining balance
 *     fee voided / refunded       -> cancelled
 *     not every report released   -> not ready yet
 *     paid and released           -> "Your report is ready" + Download report
 *   GET  ...?k=<pass>&download=1  -> the PDF (same checks again)
 *
 * The pass lasts PASS_MS and belongs to one order. It is signed with a key made when the server starts, so a restart
 * only means typing the CNIC once more. Wrong tries are counted per order, in memory.
 *
 * Everything is checked again on EVERY request, from the same records the staff screens use: the HMS transaction for money
 * (utils/paymentSummary) and the laboratory report records for release. Anything that cannot be checked is refused.
 * The pages show no patient details.
 */
const crypto = require("crypto");
const { paymentSummary } = require("../utils/paymentSummary");
const { parseReportCode } = require("../utils/reportUrl");
const { cnicDigits, isValidCnic } = require("../utils/cnic");
const { logError } = require("../utils/logger");

const PASS_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60 * 1000;

const MESSAGES = {
  invalid: { status: 404, title: "Link not valid", text: "This link is not valid." },
  noCnic: { status: 200, title: "Visit the reception desk", text: "No CNIC is saved for this order. Please visit the reception desk.", retry: true },
  locked: { status: 429, title: "Please wait", text: "Too many wrong CNIC numbers. Please try again after 15 minutes.", retry: true },
  pending: { status: 200, title: "Payment pending", text: "Your payment is pending. Please clear your outstanding payment.", retry: true },
  balance: { status: 200, title: "Balance remaining", text: (amount) => `Your remaining balance is ${amount}. Please clear your outstanding payment.`, retry: true },
  cancelled: { status: 200, title: "Order cancelled", text: "This laboratory order was cancelled or refunded. Please contact the reception desk." },
  notReady: { status: 200, title: "Report not ready", text: "Your laboratory report is not ready yet. Please check again later.", retry: true },
  unavailable: { status: 503, title: "Please try again", text: "Please try again later.", retry: true },
  busy: { status: 429, title: "Please wait", text: "Too many requests. Please wait a minute and try again.", retry: true },
};

const TX_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const pkr = (n) => `PKR ${(Number(n) || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sameText = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** The payment gate: "cleared" lets the report check run; any other answer names the message to show. */
const paymentGate = (tx) => {
  const s = paymentSummary(tx);
  if (!s) return { state: "unavailable" };
  if (s.status === "refunded" || s.status === "voided") return { state: "cancelled" };
  // A card visit recorded before the scheme share was stored separately: the card owes it, not the patient.
  if (tx.paymentStatus === "health_card" && tx.fee?.programme == null && !tx.balance) return { state: "cleared" };
  if (s.outstanding > 0) return s.amountPaid > 0 ? { state: "balance", outstanding: s.outstanding } : { state: "pending" };
  return ["paid", "covered", "free"].includes(s.status) ? { state: "cleared" } : { state: "unavailable" };
};

const isLabTransaction = (tx) => tx?.category?.code === "laboratory" || (Array.isArray(tx?.fee?.tests) && tx.fee.tests.length > 0);

/** The passes given after a correct CNIC, and the count of wrong ones. */
const createCnicGate = ({ now = () => Date.now(), key = crypto.randomBytes(32) } = {}) => {
  const sign = (txId, expires) => crypto.createHmac("sha256", key).update(`report-pass:v1:${txId}:${expires}`).digest("base64url");
  const pass = (txId) => { const expires = now() + PASS_MS; return `${expires.toString(36)}.${sign(txId, expires)}`; };
  const passes = (txId, given) => {
    const m = typeof given === "string" ? /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{43})$/.exec(given) : null;
    if (!m) return false;
    const expires = parseInt(m[1], 36);
    return expires > now() && sameText(m[2], sign(txId, expires));
  };

  const wrong = new Map();       // txId -> { count, until }; forgotten LOCK_MS after the last wrong try
  const entry = (txId) => {
    const e = wrong.get(txId);
    if (e && e.until <= now()) { wrong.delete(txId); return null; }
    return e || null;
  };
  const blocked = (txId) => (entry(txId)?.count || 0) >= MAX_TRIES;
  /** Records a wrong try and answers how many are left. */
  const fail = (txId) => {
    const count = (entry(txId)?.count || 0) + 1;
    wrong.set(txId, { count, until: now() + LOCK_MS });
    return Math.max(0, MAX_TRIES - count);
  };
  const clear = (txId) => { wrong.delete(txId); };

  return { pass, passes, blocked, fail, clear };
};

const STYLE = `body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;width:100%;max-width:26rem;margin:1rem;padding:2rem 1.5rem;border-radius:14px;box-shadow:0 6px 24px rgba(15,23,42,.1);text-align:center}
h1{font-size:1rem;margin:0 0 .35rem;color:#475569}h2{font-size:1.25rem;margin:.75rem 0}p{font-size:1.05rem;line-height:1.5;margin:.5rem 0 0}a{display:inline-block;margin-top:1.25rem;color:#1d4ed8;font-weight:600}
label{display:block;margin:1.25rem 0 .4rem;font-weight:600}input{box-sizing:border-box;width:100%;font-size:1.25rem;padding:.7rem;text-align:center;border:1px solid #94a3b8;border-radius:8px}
small{display:block;margin-top:.4rem;color:#64748b}.error{color:#b91c1c;font-weight:600}
button,a.button{box-sizing:border-box;display:block;width:100%;margin-top:1.25rem;padding:.85rem;font-size:1.1rem;font-weight:600;color:#fff;background:#1d4ed8;border:0;border-radius:8px;text-decoration:none}`;

const frame = (hospital, title, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title>
<style>${STYLE}</style></head>
<body><main>${hospital ? `<h1>${escapeHtml(hospital)}</h1>` : ""}<h2>${escapeHtml(title)}</h2>${body}</main></body></html>`;

const messageBody = (message, text) => `<p>${escapeHtml(text)}</p>${message.retry ? '<a href="">Check again</a>' : ""}`;

// No `action`: the form is sent to the address it was opened from.
const formBody = (error) => `<p>Type the patient's CNIC to see the report.</p>${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
<form method="post"><label for="cnic">CNIC (13 digits)</label>
<input id="cnic" name="cnic" type="text" inputmode="numeric" autocomplete="off" maxlength="17" placeholder="99999-9999999-9" required autofocus>
<small>For a child, the parent's CNIC.</small><button type="submit">Continue</button></form>`;

const readyBody = (href) => `<p>You can download it now.</p><a class="button" href="${escapeHtml(href)}">Download report</a>`;

/**
 * @param {object} [deps] injected for tests
 * @param {() => object|null} [deps.services]           laboratory services (reportLinks, reports)
 * @param {(id:string) => Promise<object>} [deps.getTransaction]
 * @param {(adminId:string, patientId:string) => Promise<object|null>} [deps.findPatient]
 * @param {(adminId:string) => Promise<string>} [deps.hospitalName]
 * @param {() => number} [deps.now]
 */
const createPublicReportController = (deps = {}) => {
  const services = deps.services || (() => require("../lm").getServices());
  const getTransaction = deps.getTransaction || ((id) => require("../db/config").dbTransactions.get(id));
  const findPatient = deps.findPatient || (async (adminId, patientId) => {
    const r = await require("../db/config").dbPatients.query("patients/byUserIdAndId", { key: [adminId, patientId], include_docs: true });
    return r.rows.length ? r.rows[0].doc : null;
  });
  const hospitalName = deps.hospitalName || (async (adminId) => {
    const r = await require("../db/config").dbSettings.query("settings/byUserId", { key: adminId, include_docs: true });
    return r.rows.length ? r.rows[0].doc.clinicName || "" : "";
  });
  const gate = createCnicGate({ now: deps.now });

  /** The CNIC to be typed: the patient's record today (so reception can add or correct it), else the copy on the visit. */
  const savedCnic = async (tx, hospitalId) => {
    if (tx.patient_id && tx.patient_id !== "walk-in") {
      const patient = await findPatient(hospitalId, tx.patient_id);
      if (isValidCnic(patient?.cnic)) return cnicDigits(patient.cnic);
    }
    return isValidCnic(tx.patient_cnic) ? cnicDigits(tx.patient_cnic) : "";
  };

  const secure = (res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
  };

  const send = (res, status, html, { form = false } = {}) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action ${form ? "'self'" : "'none'"}`);
    res.end(html);
  };

  const say = (res, key, { hospital = "", amount } = {}) => {
    const message = MESSAGES[key];
    const text = typeof message.text === "function" ? message.text(amount) : message.text;
    send(res, message.status, frame(hospital, message.title, messageBody(message, text)));
  };

  const askCnic = (res, hospital, error) => send(res, 200, frame(hospital, "Enter your CNIC", formBody(error)), { form: true });

  const refuse = (res) => { secure(res); say(res, "busy"); };

  const handle = async (req, res) => {
    secure(res);
    if (!["GET", "HEAD", "POST"].includes(req.method)) { res.statusCode = 405; res.setHeader("Allow", "GET, HEAD, POST"); return res.end(); }
    try {
      const { txId, token } = (req.params.code !== undefined ? parseReportCode(req.params.code) : req.params) || {};
      if (!txId || !TX_ID_RE.test(`${txId}`)) return say(res, "invalid");
      const lm = services();
      if (!lm) return say(res, "unavailable");

      const load = async () => {
        try { return await getTransaction(txId); } catch (e) { if (e && (e.status === 404 || e.name === "not_found")) return null; throw e; }
      };
      const tx = await load();
      const hospitalId = tx && (tx.adminId || tx.admin);
      // One answer for "no such order" and "wrong token": a guess learns nothing.
      if (!hospitalId || !(await lm.reportLinks.verify({ hospitalId, txId, token })) || !isLabTransaction(tx)) return say(res, "invalid");
      const hospital = await hospitalName(hospitalId).catch(() => "");

      const cnic = await savedCnic(tx, hospitalId);
      if (!cnic) return say(res, "noCnic", { hospital });

      if (req.method === "POST") {
        if (gate.blocked(txId)) return say(res, "locked", { hospital });
        const typed = cnicDigits(typeof req.body?.cnic === "string" ? req.body.cnic : "");
        // Not a whole CNIC: a typing slip, not a guess, so it costs no try.
        if (typed.length !== 13) return askCnic(res, hospital, "Enter all 13 digits.");
        if (!sameText(typed, cnic)) {
          const left = gate.fail(txId);
          if (!left) return say(res, "locked", { hospital });
          return askCnic(res, hospital, `CNIC does not match. ${left} ${left === 1 ? "try" : "tries"} left.`);
        }
        gate.clear(txId);
        res.statusCode = 303;
        res.setHeader("Location", `?k=${gate.pass(txId)}`);
        return res.end();
      }

      const pass = req.query?.k;
      if (!gate.passes(txId, pass)) return gate.blocked(txId) ? say(res, "locked", { hospital }) : askCnic(res, hospital);
      const download = req.query.download === "1";

      const money = paymentGate(tx);
      if (money.state !== "cleared") return say(res, money.state, { hospital, amount: pkr(money.outstanding) });

      const bundle = await lm.reports.releasedBundle({ hospitalId, txId, record: download && req.method === "GET" });
      if (!bundle.ready) return say(res, "notReady", { hospital });

      // Checked once more at the moment of handing over: a void or refund may have been recorded meanwhile.
      const again = paymentGate((await load()) || {});
      if (again.state !== "cleared") return say(res, again.state, { hospital, amount: pkr(again.outstanding) });

      if (!download) return send(res, 200, frame(hospital, "Your report is ready", readyBody(`?k=${pass}&download=1`)));

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${String(bundle.filename).replace(/[^A-Za-z0-9._-]/g, "_")}"`);
      res.setHeader("Content-Length", bundle.buffer.length);
      return res.end(req.method === "HEAD" ? undefined : bundle.buffer);
    } catch (e) {
      logError("PUBLIC REPORT LINK: ", e && (e.code || e.message));
      return say(res, "unavailable");
    }
  };

  return { handle, refuse };
};

module.exports = { createPublicReportController, createCnicGate, paymentGate, MESSAGES, PASS_MS, MAX_TRIES, LOCK_MS };
