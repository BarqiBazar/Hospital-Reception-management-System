/**
 * @module LMS/Routes/Config
 * Laboratory configuration API, mounted at `/lms/config`. READING (lms.config.view) is available to the technician
 * (active entries only) and the Super Admin (all entries); CHANGING (lms.config.manage) is Super Admin only.
 * Prices are never returned here except by the Super Admin-only catalogue view, which reads Hospital Setup.
 */
const express = require("express");
const { asyncHandler } = require("../common/asyncHandler");
const { LmsError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");
const { can } = require("../authorization/access");

const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const CODE_PARAM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const code = (req) => {
  if (!CODE_PARAM.test(req.params.code)) throw new LmsError("LMS_BAD_CODE", "Invalid code.", 400);
  return req.params.code;
};

const createConfigRouter = ({ categories, sampleTypes, reasons, templates, tests, label, reportSettings, catalogue, audit }) => {
  const router = express.Router();
  const view = requirePermission("lms.config.view");
  const manage = requirePermission("lms.config.manage");
  const ctx = (req) => ({ hospitalId: req.lms.hospitalId, user: req.user });
  const wide = (req) => can(req.lms.user, "lms.config.manage");             // the Super Admin also sees inactive entries

  // Simple lists: categories, sample types, rejection reasons.
  const crud = (path, key, svc) => {
    router.get(`/${path}`, view, asyncHandler(async (req, res) => res.status(200).json({ [key]: await svc.list(req.lms.hospitalId, { includeInactive: wide(req) }) })));
    router.post(`/${path}`, manage, asyncHandler(async (req, res) => res.status(201).json({ item: await svc.create({ ...ctx(req), body: bodyOf(req) }) })));
    router.put(`/${path}/:code`, manage, asyncHandler(async (req, res) => res.status(200).json({ item: await svc.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
    router.post(`/${path}/:code/active`, manage, asyncHandler(async (req, res) => res.status(200).json({ item: await svc.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));
  };
  crud("categories", "categories", categories);
  crud("sample-types", "sampleTypes", sampleTypes);
  crud("rejection-reasons", "rejectionReasons", reasons);

  // Templates
  router.get("/template-starters", view, (req, res) => res.status(200).json({ starters: templates.starters() }));
  router.get("/templates", view, asyncHandler(async (req, res) => res.status(200).json({ templates: await templates.list(req.lms.hospitalId, { includeInactive: wide(req) }) })));
  router.get("/templates/:code", view, asyncHandler(async (req, res) => {
    const t = await templates.get(req.lms.hospitalId, code(req));
    if (!t) throw new LmsError("LMS_NOT_FOUND", "Template not found.", 404);
    res.status(200).json({ template: t });
  }));
  router.get("/templates/:code/versions/:n", view, asyncHandler(async (req, res) => {
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1) throw new LmsError("LMS_BAD_QUERY", "Invalid version.", 400);
    const v = await templates.getVersion(req.lms.hospitalId, code(req), n);
    if (!v) throw new LmsError("LMS_NOT_FOUND", "Template version not found.", 404);
    res.status(200).json({ version: v });
  }));
  router.post("/templates/from-starter", manage, asyncHandler(async (req, res) => res.status(201).json({ template: await templates.createFromStarter({ ...ctx(req), body: bodyOf(req) }) })));
  router.post("/templates", manage, asyncHandler(async (req, res) => res.status(201).json({ template: await templates.create({ ...ctx(req), body: bodyOf(req) }) })));
  router.put("/templates/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ template: await templates.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
  router.post("/templates/:code/active", manage, asyncHandler(async (req, res) => res.status(200).json({ template: await templates.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));

  // Tests
  router.get("/tests", view, asyncHandler(async (req, res) => res.status(200).json({ tests: await tests.list(req.lms.hospitalId, { includeInactive: wide(req) }) })));
  router.get("/tests/:code", view, asyncHandler(async (req, res) => {
    const t = await tests.get(req.lms.hospitalId, code(req));
    if (!t || (!t.active && !wide(req))) throw new LmsError("LMS_NOT_FOUND", "Test not found.", 404);
    res.status(200).json({ test: t });
  }));
  router.post("/tests", manage, asyncHandler(async (req, res) => res.status(201).json({ test: await tests.create({ ...ctx(req), body: bodyOf(req) }) })));
  router.put("/tests/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ test: await tests.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
  router.post("/tests/:code/active", manage, asyncHandler(async (req, res) => res.status(200).json({ test: await tests.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));

  // Label settings
  router.get("/label", view, asyncHandler(async (req, res) => res.status(200).json({ label: await label.get(req.lms.hospitalId) })));
  router.put("/label", manage, asyncHandler(async (req, res) => res.status(200).json({ label: await label.save({ ...ctx(req), body: bodyOf(req) }) })));

  // Report header/footer text (printed on report PDFs; empty until the Super Admin enters it)
  if (reportSettings) {
    router.get("/report", view, asyncHandler(async (req, res) => res.status(200).json({ report: await reportSettings.get(req.lms.hospitalId) })));
    router.put("/report", requirePermission("lms.config.report"), asyncHandler(async (req, res) => res.status(200).json({ report: await reportSettings.save({ ...ctx(req), body: bodyOf(req) }) })));
  }

  // Hospital Setup catalogue (prices read-only) and its mapping status: Super Admin only
  router.get("/catalogue", manage, asyncHandler(async (req, res) => res.status(200).json(await catalogue.overview(req.lms.hospitalId))));

  void audit;
  return router;
};

module.exports = { createConfigRouter };
