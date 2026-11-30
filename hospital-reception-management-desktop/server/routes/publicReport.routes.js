/**
 * The one patient-facing route: /r/:code, or /r/:txId/:token (see controllers/publicReport.controller). No login.
 * GET shows the pages and the download; POST is only the "Enter your CNIC" form.
 *
 * It is served in two places by the same server process:
 *   - on the normal HMS port, for phones on the hospital network;
 *   - on a second listener that serves NOTHING ELSE (`createPublicReportApp`, 127.0.0.1:8180 by default). A public
 *     tunnel or reverse proxy points there, so the rest of HMS is never exposed to the internet.
 */
const express = require("express");
const { createPublicReportController } = require("../controllers/publicReport.controller");
const { securityHeaders } = require("../utils/security");

const WINDOW_MS = 60 * 1000;

/** Fixed one-minute window per caller, plus a ceiling for everyone together. In memory; one server. */
const createRateLimiter = ({ perClient = 30, overall = 600, now = () => Date.now() } = {}) => {
  let started = now(); let total = 0; const seen = new Map();
  return (key) => {
    if (now() - started >= WINDOW_MS) { started = now(); total = 0; seen.clear(); }
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > perClient) return false;       // one noisy caller does not use up everyone's allowance
    total += 1;
    return total <= overall;
  };
};

/**
 * Who is asking. Forwarding headers are believed ONLY on the dedicated listener, where the connection comes from the
 * tunnel / proxy (the last X-Forwarded-For value is the one the proxy added). On the HMS port the socket address is used.
 */
const clientOf = (req, trustForwarded) => {
  if (trustForwarded) {
    const cf = req.headers["cf-connecting-ip"];
    const chain = `${req.headers["x-forwarded-for"] || ""}`.split(",").map((s) => s.trim()).filter(Boolean);
    if (cf) return `${cf}`;
    if (chain.length) return chain[chain.length - 1];
  }
  return req.socket?.remoteAddress || "unknown";
};

const createReportRouter = ({ trustForwarded = false, controller = createPublicReportController(), limiter = createRateLimiter() } = {}) => {
  const router = express.Router();
  // The CNIC form, read here and only here: the route is mounted before the server's own parsers, and the public
  // listener has none. One short field is all it ever needs.
  const readForm = express.urlencoded({ extended: false, limit: "1kb" });
  // Paths are matched in any letter case: the compact link is printed in capitals (/R/...).
  router.all(["/r/:code", "/r/:txId/:token"], (req, res) => {
    if (!limiter(clientOf(req, trustForwarded))) return controller.refuse(res);
    if (req.method !== "POST") return controller.handle(req, res);
    return readForm(req, res, (err) => {
      if (err) return res.status(400).type("text/plain").send("Bad request");
      return controller.handle(req, res);
    });
  });
  return router;
};

/** An app with the report route and nothing else: every other path is 404. */
const createPublicReportApp = (options = {}) => {
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(createReportRouter({ trustForwarded: true, ...options }));
  app.use((req, res) => res.status(404).type("text/plain").send("Not found"));
  // Never a stack trace to the internet (e.g. a malformed percent-encoding in the path).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(400).type("text/plain").send("Bad request"));
  return app;
};

module.exports = { createReportRouter, createPublicReportApp, createRateLimiter, clientOf };
