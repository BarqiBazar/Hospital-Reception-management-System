/**
 * @module LMS/Routes/Samples
 * Sample registration and tracking. Added to the `/lms` router.
 *   view   (lms.samples.view)   -> laborders.view
 *   create (lms.samples.create) -> laborders.create   register a sample, replace a rejected one
 *   edit   (lms.samples.edit)   -> laborders.edit     receive, start, complete, reject
 * The Super Admin holds all three.
 */
const { asyncHandler } = require("../common/asyncHandler");
const { LmsError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");

const ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const intIn = (v, min, max, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : dflt; };

const addSampleRoutes = (router, { samples }) => {
  const ctx = (req) => ({ hospitalId: req.lms.hospitalId, user: req.user });
  const txId = (req) => { if (!ID_RE.test(req.params.id)) throw new LmsError("LMS_BAD_ID", "Invalid order id.", 400); return req.params.id; };

  router.get("/orders/:id/detail", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const detail = await samples.orderDetail({ hospitalId: req.lms.hospitalId, txId: txId(req) });
    if (!detail) throw new LmsError("LMS_NOT_FOUND", "Order not found.", 404);
    res.status(200).json(detail);
  }));

  router.post("/orders/:id/samples", requirePermission("lms.samples.create"), asyncHandler(async (req, res) => {
    res.status(201).json({ sample: await samples.register({ ...ctx(req), txId: txId(req), body: bodyOf(req) }) });
  }));

  router.get("/samples", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const { status, patientRef, orderNumber } = req.query;
    if (status !== undefined && !["collected", "received", "processing", "completed", "rejected"].includes(String(status))) throw new LmsError("LMS_BAD_QUERY", "Unknown status filter", 400);
    res.status(200).json({ samples: await samples.list({
      hospitalId: req.lms.hospitalId, status: status ? String(status) : undefined,
      patientRef: typeof patientRef === "string" ? patientRef.slice(0, 60) : undefined, orderNumber: typeof orderNumber === "string" ? orderNumber.slice(0, 60) : undefined,
      limit: intIn(req.query.limit, 1, 200, 50), skip: intIn(req.query.skip, 0, 100000, 0),
    }) });
  }));

  // Scan box: the barcode value is the sample id. (Before "/samples/:id" so "by-barcode" is not read as an id.)
  router.get("/samples/by-barcode/:value", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    res.status(200).json({ sample: await samples.byBarcode(req.lms.hospitalId, req.params.value) });
  }));

  router.get("/samples/:id/label", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    res.status(200).json({ label: await samples.labelData({ hospitalId: req.lms.hospitalId, sampleId: req.params.id }) });
  }));

  router.get("/samples/:id", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const s = await samples.get(req.lms.hospitalId, req.params.id);
    if (!s) throw new LmsError("LMS_NOT_FOUND", "Sample not found.", 404);
    res.status(200).json({ sample: s });
  }));

  for (const action of ["receive", "start", "complete"]) {
    router.post(`/samples/:id/${action}`, requirePermission("lms.samples.edit"), asyncHandler(async (req, res) => {
      res.status(200).json({ sample: await samples[action]({ ...ctx(req), sampleId: req.params.id }) });
    }));
  }
  router.post("/samples/:id/reject", requirePermission("lms.samples.edit"), asyncHandler(async (req, res) => {
    res.status(200).json({ sample: await samples.reject({ ...ctx(req), sampleId: req.params.id, body: bodyOf(req) }) });
  }));
};

module.exports = { addSampleRoutes };
