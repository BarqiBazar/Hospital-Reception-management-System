/**
 * @module LM/Routes/Samples
 * Sample registration and tracking. Added to the `/lms` router.
 *   view   (lms.samples.view)   -> laborders.view
 *   create (lms.samples.create) -> laborders.create   register a sample, replace a rejected one
 *   edit   (lms.samples.edit)   -> laborders.edit     receive, start, complete, reject
 * The Super Admin holds all three.
 */
const { asyncHandler } = require("../common/asyncHandler");
const { LmError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");
const { can } = require("../authorization/access");

const ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const intIn = (v, min, max, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : dflt; };

const addSampleRoutes = (router, { samples }) => {
  const ctx = (req) => ({ hospitalId: req.lm.hospitalId, user: req.user });
  const txId = (req) => { if (!ID_RE.test(req.params.id)) throw new LmError("LMS_BAD_ID", "Invalid order id.", 400); return req.params.id; };

  router.get("/orders/:id/detail", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const detail = await samples.orderDetail({ hospitalId: req.lm.hospitalId, txId: txId(req) });
    if (!detail) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    res.status(200).json(detail);
  }));

  router.post("/orders/:id/samples", requirePermission("lms.samples.create"), asyncHandler(async (req, res) => {
    const body = bodyOf(req);
    if (body.startNow === true) {
      // One action for the technician: register, then received and processing. Needs the edit permission for the second part; without it
      // the sample is only registered and the answer says so.
      const out = await samples.registerAndStart({ ...ctx(req), txId: txId(req), body, canAdvance: can(req.lm.user, "lms.samples.edit") });
      return res.status(201).json(out);
    }
    res.status(201).json({ sample: await samples.register({ ...ctx(req), txId: txId(req), body }) });
  }));

  router.get("/samples", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const { status, patientRef, orderNumber } = req.query;
    if (status !== undefined && status !== "" && status !== "all" && !["collected", "received", "processing", "completed", "rejected"].includes(String(status))) throw new LmError("LMS_BAD_QUERY", "Unknown status filter", 400);
    const unfiltered = !patientRef && !orderNumber && !(status && status !== "all");
    const rows = await samples.list({
      hospitalId: req.lm.hospitalId, status: status && status !== "all" ? String(status) : undefined,
      patientRef: typeof patientRef === "string" ? patientRef.slice(0, 60) : undefined, orderNumber: typeof orderNumber === "string" ? orderNumber.slice(0, 60) : undefined,
      limit: intIn(req.query.limit, 1, 200, 50), skip: intIn(req.query.skip, 0, 5000000, 0),
    });
    // `total`: all samples when nothing is filtered, or how many samples match a patient ID search.
    const total = rows.total !== undefined ? rows.total : unfiltered && typeof samples.total === "function" ? await Promise.resolve(samples.total()).catch(() => undefined) : undefined;
    res.status(200).json({ ...(total !== undefined ? { total } : {}), samples: rows });
  }));

  // Scan box: the barcode value is the sample id. (Before "/samples/:id" so "by-barcode" is not read as an id.)
  router.get("/samples/by-barcode/:value", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    res.status(200).json({ sample: await samples.byBarcode(req.lm.hospitalId, req.params.value) });
  }));

  router.get("/samples/:id/label", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    res.status(200).json({ label: await samples.labelData({ hospitalId: req.lm.hospitalId, sampleId: req.params.id }) });
  }));

  router.get("/samples/:id", requirePermission("lms.samples.view"), asyncHandler(async (req, res) => {
    const s = await samples.get(req.lm.hospitalId, req.params.id);
    if (!s) throw new LmError("LMS_NOT_FOUND", "Sample not found.", 404);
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
