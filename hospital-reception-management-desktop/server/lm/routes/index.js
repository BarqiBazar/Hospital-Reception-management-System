/**
 * @module LM/Routes
 * HTTP surface of the LM module, mounted by routes/lm.routes.js under `/lms`. Authentication is HMS's own
 * global `authenticateToken` (server/index.js), so `req.user` is already the authenticated HMS account.
 * Every route is permission-guarded on the server; deny by default.
 */
const express = require("express");
const { asyncHandler } = require("../common/asyncHandler");
const { LmError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");
const { describe, can, hospitalIdOf } = require("../authorization/access");
const { orderIdFor } = require("../orders/orderService");
const { canSeeLabVisit } = require("../../utils/balance");
const { createConfigRouter } = require("./config");
const { addSampleRoutes } = require("./samples");
const { addResultRoutes } = require("./results");
const { addReportRoutes } = require("./reports");

const ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const intIn = (v, min, max, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : dflt;
};

const DENIED_THROTTLE_MS = 5 * 60 * 1000;

const LIVE_TOPIC = "lm-reports";
// Successful laboratory changes that move a report's status as reception sees it (sample registered/received, result
// submitted or corrected, approval, generation, publication, receipt). A dry-run check changes nothing.
const CHANGES_REPORT_STATUS = /^\/(orders\/[^/]+\/(samples|lines\/[^/]+\/(result|report))|samples\/|reports\/desk\/)/;
const DRY_RUN = /\/check$/;

const createLmRouter = ({ orders, audit, backup, fetchTransactions, config, samples, results, reports, dashboard, fetchPayment, registrationCatalogue, tokenStatus, notify = () => {} }) => {
  const router = express.Router();
  router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });   // patient data: never cached

  // LIVE REFRESH: after such a change every open laboratory-report screen is told to reload ("lm-reports" on HMS's existing
  // /events stream). The signal carries NO data: each screen reloads through its own permission- and owner-checked endpoint,
  // so the receptionist who created the order (and the Super Admin) see a submitted report at once, and nobody else learns of it.
  router.use((req, res, next) => {
    if (req.method !== "GET") {
      res.on("finish", () => {
        if (res.statusCode >= 200 && res.statusCode < 300 && CHANGES_REPORT_STATUS.test(req.path) && !DRY_RUN.test(req.path)) {
          try { notify(LIVE_TOPIC); } catch (e) { /* live refresh is best effort */ }
        }
      });
    }
    next();
  });

  // Phase 6 hardening: refused attempts by signed-in accounts are written to the audit trail (once per account and
  // path per 5 minutes, so a held-down button cannot flood it). Method and route only: no query string, no body.
  const lastDenied = new Map();
  router.use((req, res, next) => {
    res.on("finish", () => {
      if (res.statusCode !== 403 || !req.user) return;
      const route = `${req.method} ${req.baseUrl || ""}${req.path}`.replace(/[0-9a-f]{24,}|[A-Za-z0-9_-]{20,}/g, ":id").slice(0, 200);
      const who = String(req.user._id || req.user.username || "");
      const key = `${who}|${route}`;
      const nowMs = Date.now();
      if (lastDenied.get(key) > nowMs - DENIED_THROTTLE_MS) return;
      lastDenied.set(key, nowMs);
      if (lastDenied.size > 2000) lastDenied.clear();
      const hospitalId = req.user.role === "admin" ? req.user._id : req.user.adminId;
      if (!hospitalId) return;
      Promise.resolve(audit.record({ hospitalId, user: req.user, action: "access.denied", detail: { route } })).catch(() => {});
    });
    next();
  });

  // What can the signed-in user do? (drives the interface)
  router.get("/me", requirePermission("lms.me"), (req, res) => res.status(200).json(describe(req.lm.user)));

  // ---- reception read-only views (any signed-in HMS account of the hospital; they hold no clinical data and are NOT laboratory
  // permissions: Patient Registration needs them without any laboratory flag) ----
  const hospitalDesk = (req, res, next) => {
    const hospitalId = hospitalIdOf(req.user);
    if (!hospitalId) return res.status(403).json({ message: "Account has no hospital scope.", code: "LMS_NO_SCOPE" });
    req.lm = { hospitalId, user: req.user };
    return next();
  };
  // The laboratory catalogue for Patient Registration: group, subgroup, test, code and price (prices come from Hospital Setup).
  if (registrationCatalogue) {
    router.get("/catalogue/registration", hospitalDesk, asyncHandler(async (req, res) => {
      res.status(200).json(await registrationCatalogue(req.lm.hospitalId));
    }));
  }
  // Live sample-submission state of one order's tests, for the patient token. Payment is NOT part of it.
  if (tokenStatus) {
    router.get("/orders/:id/token-status", hospitalDesk, asyncHandler(async (req, res) => {
      if (!ID_RE.test(req.params.id)) throw new LmError("LMS_BAD_ID", "Invalid order id", 400);
      // Another account's order is "not found" to a receptionist who does not work the laboratory desk (utils/balance).
      const order = await orders.get({ hospitalId: req.lm.hospitalId, orderId: orderIdFor(req.params.id) });
      if (order && !canSeeLabVisit(req.user, { category: { code: "laboratory" }, createdBy: order.orderedBy && order.orderedBy.accountId, opd: { id: order.opdId } })) {
        throw new LmError("LMS_NOT_FOUND", "Order not found", 404);
      }
      const out = await tokenStatus({ hospitalId: req.lm.hospitalId, txId: req.params.id });
      res.status(200).json(out || { orderNumber: null, cancelled: false, lines: [] });   // no LM order yet = nothing submitted
    }));
  }

  // ---- orders (received from HMS) ----
  router.get("/orders", requirePermission("lms.orders.view"), asyncHandler(async (req, res) => {
    const { orderNumber, patientRef, status } = req.query;
    if (status !== undefined && status !== "" && status !== "all" && !["received", "in_progress", "cancelled"].includes(String(status))) throw new LmError("LMS_BAD_QUERY", "Unknown status filter", 400);
    const list = await orders.list({
      hospitalId: req.lm.hospitalId,
      orderNumber: typeof orderNumber === "string" ? orderNumber.slice(0, 60) : undefined,
      patientRef: typeof patientRef === "string" ? patientRef.slice(0, 60) : undefined,
      status: status && status !== "all" ? String(status) : undefined,
      limit: intIn(req.query.limit, 1, 200, 50),
      skip: intIn(req.query.skip, 0, 100000, 0),
    });
    // Payment is read from the HMS transaction (never stored by LM) and shown separately from the laboratory status.
    const withPay = fetchPayment ? await Promise.all(list.map(async (o) => ({ ...o, payment: await fetchPayment(o.hmsTransactionId).catch(() => null) }))) : list;
    res.status(200).json({ orders: withPay });
  }));

  router.post("/orders/reconcile", requirePermission("lms.sync.run"), asyncHandler(async (req, res) => {
    const days = intIn(req.body && req.body.days, 1, 400, 7);
    const summary = await orders.reconcile({ hospitalId: req.lm.hospitalId, days, fetchTransactions });
    await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "orders.reconcile", detail: summary });
    res.status(200).json(summary);
  }));

  router.get("/orders/:id", requirePermission("lms.orders.view"), asyncHandler(async (req, res) => {
    if (!ID_RE.test(req.params.id)) throw new LmError("LMS_BAD_ID", "Invalid order id", 400);
    const order = await orders.get({ hospitalId: req.lm.hospitalId, orderId: orderIdFor(req.params.id) });
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found", 404);
    res.status(200).json({ order: fetchPayment ? { ...order, payment: await fetchPayment(order.hmsTransactionId).catch(() => null) } : order });
  }));

  // ---- laboratory configuration (read: technician + Super Admin; change: Super Admin) ----
  if (config) router.use("/config", createConfigRouter({ ...config, audit }));

  // ---- samples ----
  if (samples) addSampleRoutes(router, { samples });

  // ---- result entry (Phase 4) ----
  if (results) addResultRoutes(router, { results });

  // ---- manual approval, report PDFs and delivery (Phase 5) ----
  if (reports) addReportRoutes(router, { reports });

  // ---- dashboards (Phase 6): read-only counts; the Super Admin gets the extra sections ----
  if (dashboard) {
    router.get("/dashboard", requirePermission("lms.dashboard.view"), asyncHandler(async (req, res) => {
      const admin = can(req.lm.user, "lms.dashboard.admin");
      res.status(200).json({ dashboard: await dashboard.overview({ hospitalId: req.lm.hospitalId, admin }), scope: admin ? "administrator" : "technician" });
    }));
  }

  // ---- audit (Super Admin) ----
  router.get("/audit", requirePermission("lms.audit.view"), asyncHandler(async (req, res) => {
    const entries = await audit.list({ hospitalId: req.lm.hospitalId, limit: intIn(req.query.limit, 1, 500, 100), skip: intIn(req.query.skip, 0, 100000, 0) });
    res.status(200).json({ entries });
  }));

  // ---- backup monitoring and control (Super Admin) ----
  router.get("/backup/status", requirePermission("lms.backup.view"), asyncHandler(async (req, res) => {
    res.status(200).json(backup.getOverview());
  }));

  router.post("/backup/run", requirePermission("lms.backup.manage"), asyncHandler(async (req, res) => {
    const result = await backup.runBackup();
    await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "backup.run", detail: { ok: result.ok, name: result.name || null } });
    res.status(result.ok ? 200 : 500).json({ ...result, overview: backup.getOverview() });
  }));

  router.post("/backup/restore-test", requirePermission("lms.backup.manage"), asyncHandler(async (req, res) => {
    const result = await backup.restoreTest();
    await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "backup.restoreTest", detail: { ok: result.ok, backup: result.backup } });
    res.status(result.ok ? 200 : 500).json({ result, overview: backup.getOverview() });
  }));

  // Real restore: only adds what is missing; existing documents are never overwritten. Needs an explicit confirmation word.
  router.post("/backup/restore", requirePermission("lms.backup.manage"), asyncHandler(async (req, res) => {
    if (!req.body || req.body.confirm !== "RESTORE") throw new LmError("LMS_CONFIRM", 'Send {"confirm":"RESTORE"} to restore missing laboratory data from the newest backup.', 400);
    const result = await backup.restoreMissing();
    await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "backup.restore", detail: { ok: result.ok, added: result.added, differs: (result.differs || []).length } });
    res.status(result.ok ? 200 : 400).json(result);
  }));

  return router;
};

module.exports = { createLmRouter, LIVE_TOPIC, CHANGES_REPORT_STATUS };
