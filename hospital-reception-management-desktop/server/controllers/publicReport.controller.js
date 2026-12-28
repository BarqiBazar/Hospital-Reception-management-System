/**
 * PUBLIC, no login: what a patient's phone gets after scanning the QR code on a laboratory receipt or on a report.
 *
 *   GET /r/:code            (what receipts carry: order and token written compactly, utils/reportUrl)
 *   GET /r/:code-<line>     (what a report carries: the same, plus which test of the order; only that report is given)
 *   GET /r/:txId/:token[/:line]   (the long form of the same values)
 *     link not genuine            -> "This link is not valid."
 *     nothing paid                -> payment pending
 *     part paid                   -> remaining balance
 *     fee voided / refunded       -> cancelled
 *     not every report released   -> not ready yet
 *     paid and released           -> the PDF
 *
 * Everything is checked again on EVERY request, from the same records the staff screens use: the HMS transaction for money
 * (utils/paymentSummary) and the laboratory report records for release. Anything that cannot be checked is refused.
 * The message pages show no patient details.
 */
const { paymentSummary } = require("../utils/paymentSummary");
const { parseReportCode } = require("../utils/reportUrl");
const { logError } = require("../utils/logger");

const MESSAGES = {
  invalid: { status: 404, title: "Link not valid", text: "This link is not valid." },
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

const page = (hospital, message, text) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${escapeHtml(message.title)}</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f1f5f9;color:#0f172a;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;max-width:26rem;margin:1rem;padding:2rem 1.5rem;border-radius:14px;box-shadow:0 6px 24px rgba(15,23,42,.1);text-align:center}
h1{font-size:1rem;margin:0 0 .35rem;color:#475569}h2{font-size:1.25rem;margin:.75rem 0}p{font-size:1.05rem;line-height:1.5;margin:.5rem 0 0}a{display:inline-block;margin-top:1.25rem;color:#1d4ed8;font-weight:600}</style></head>
<body><main>${hospital ? `<h1>${escapeHtml(hospital)}</h1>` : ""}<h2>${escapeHtml(message.title)}</h2><p>${escapeHtml(text)}</p>${message.retry ? '<a href="">Check again</a>' : ""}</main></body></html>`;

/**
 * @param {object} [deps] injected for tests
 * @param {() => object|null} [deps.services]           laboratory services (reportLinks, reports)
 * @param {(id:string) => Promise<object>} [deps.getTransaction]
 * @param {(adminId:string) => Promise<string>} [deps.hospitalName]
 */
const createPublicReportController = (deps = {}) => {
  const services = deps.services || (() => require("../lm").getServices());
  const getTransaction = deps.getTransaction || ((id) => require("../db/config").dbTransactions.get(id));
  const hospitalName = deps.hospitalName || (async (adminId) => {
    const r = await require("../db/config").dbSettings.query("settings/byUserId", { key: adminId, include_docs: true });
    return r.rows.length ? r.rows[0].doc.clinicName || "" : "";
  });

  const secure = (res) => {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
  };

  const say = (res, key, { hospital = "", amount } = {}) => {
    const message = MESSAGES[key];
    const text = typeof message.text === "function" ? message.text(amount) : message.text;
    res.statusCode = message.status;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    res.end(page(hospital, message, text));
  };

  const refuse = (res) => { secure(res); say(res, "busy"); };

  const handle = async (req, res) => {
    secure(res);
    if (req.method !== "GET" && req.method !== "HEAD") { res.statusCode = 405; res.setHeader("Allow", "GET, HEAD"); return res.end(); }
    try {
      const { txId, token, lineNo: codeLine } = (req.params.code !== undefined ? parseReportCode(req.params.code) : req.params) || {};
      if (!txId || !TX_ID_RE.test(`${txId}`)) return say(res, "invalid");
      // ONE report of the order (the QR code printed on that report), or the whole order (the receipt's QR code).
      const rawLine = req.params.line !== undefined ? req.params.line : codeLine;
      if (rawLine !== undefined && !/^[1-9]\d{0,4}$/.test(`${rawLine}`)) return say(res, "invalid");
      const lineNo = rawLine !== undefined ? Number(rawLine) : null;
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

      const gate = paymentGate(tx);
      if (gate.state !== "cleared") return say(res, gate.state, { hospital, amount: pkr(gate.outstanding) });

      const bundle = lineNo
        ? await lm.reports.releasedReport({ hospitalId, txId, lineNo, record: req.method === "GET" })
        : await lm.reports.releasedBundle({ hospitalId, txId, record: req.method === "GET" });
      if (!bundle.ready) return say(res, "notReady", { hospital });

      // Checked once more at the moment of handing over: a void or refund may have been recorded meanwhile.
      const again = paymentGate((await load()) || {});
      if (again.state !== "cleared") return say(res, again.state, { hospital, amount: pkr(again.outstanding) });

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${String(bundle.filename).replace(/[^A-Za-z0-9._-]/g, "_")}"`);
      res.setHeader("Content-Length", bundle.buffer.length);
      return res.end(req.method === "HEAD" ? undefined : bundle.buffer);
    } catch (e) {
      logError("PUBLIC REPORT LINK: ", e && (e.code || e.message));
      return say(res, "unavailable");
    }
  };

  return { handle, refuse };
};

module.exports = { createPublicReportController, paymentGate, MESSAGES };
