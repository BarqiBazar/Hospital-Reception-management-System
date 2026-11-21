/**
 * @module LM/Routes/Results
 * Result entry. Added to the `/lms` router.
 *   view    (lms.results.view)    -> laborders.view    search, open a result, versions, live check
 *   enter   (lms.results.enter)   -> laborders.create  save a draft, submit
 *   correct (lms.results.correct) -> laborders.edit    start, save and submit a correction, discard it
 * Every one also needs laborders.view. The Super Admin holds all three. There is NO route that edits a submitted result.
 */
const { asyncHandler } = require("../common/asyncHandler");
const { LmError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");

const ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const str = (v, max = 100) => (typeof v === "string" ? v.slice(0, max) : undefined);

const addResultRoutes = (router, { results }) => {
  const view = requirePermission("lms.results.view");
  const enter = requirePermission("lms.results.enter");
  const correct = requirePermission("lms.results.correct");
  const base = (req) => {
    if (!ID_RE.test(req.params.id)) throw new LmError("LMS_BAD_ID", "Invalid order id.", 400);
    return { hospitalId: req.lm.hospitalId, user: req.user, txId: req.params.id, lineNo: req.params.lineNo };
  };

  // ---- search ----
  router.get("/results/desks", view, asyncHandler(async (req, res) => res.status(200).json({ desks: await results.desks({ hospitalId: req.lm.hospitalId }) })));

  // Work that is ready for result entry (no typing): orders with a received sample and a test whose result is not yet submitted.
  router.get("/results/waiting", view, asyncHandler(async (req, res) => res.status(200).json({ orders: await results.waiting({ hospitalId: req.lm.hospitalId }) })));

  router.get("/results/search", view, asyncHandler(async (req, res) => {
    const q = req.query;
    res.status(200).json({ orders: await results.search({ hospitalId: req.lm.hospitalId, orderNumber: str(q.orderNumber, 60), patientRef: str(q.patientRef, 60), token: str(q.token, 40), desk: str(q.desk, 120), month: str(q.month, 20) }) });
  }));

  // ---- one result (a test line of an order) ----
  const R = "/orders/:id/lines/:lineNo/result";
  router.get(R, view, asyncHandler(async (req, res) => res.status(200).json(await results.getResult(base(req)))));
  router.get(`${R}/versions/:version`, view, asyncHandler(async (req, res) => res.status(200).json({ version: await results.getVersion({ ...base(req), version: req.params.version }) })));
  router.post(`${R}/check`, view, asyncHandler(async (req, res) => res.status(200).json(await results.check({ ...base(req), values: bodyOf(req).values }))));

  // ---- drafts and submission ----
  router.put(`${R}/draft`, enter, asyncHandler(async (req, res) => res.status(200).json(await results.saveDraft({ ...base(req), values: bodyOf(req).values, expectedRev: str(bodyOf(req).expectedRev, 100) }))));
  router.post(`${R}/submit`, enter, asyncHandler(async (req, res) => res.status(200).json(await results.submit({ ...base(req), expectedRev: str(bodyOf(req).expectedRev, 100) }))));

  // ---- corrections of a submitted result ----
  router.post(`${R}/correction`, correct, asyncHandler(async (req, res) => res.status(200).json(await results.startCorrection({ ...base(req), reason: bodyOf(req).reason, expectedRev: str(bodyOf(req).expectedRev, 100) }))));
  router.put(`${R}/correction/draft`, correct, asyncHandler(async (req, res) => res.status(200).json(await results.saveDraft({ ...base(req), values: bodyOf(req).values, expectedRev: str(bodyOf(req).expectedRev, 100), correction: true }))));
  router.post(`${R}/correction/submit`, correct, asyncHandler(async (req, res) => res.status(200).json(await results.submitCorrection({ ...base(req), expectedRev: str(bodyOf(req).expectedRev, 100) }))));
  router.post(`${R}/correction/discard`, correct, asyncHandler(async (req, res) => res.status(200).json(await results.discardCorrection({ ...base(req), expectedRev: str(bodyOf(req).expectedRev, 100) }))));
};

module.exports = { addResultRoutes };
