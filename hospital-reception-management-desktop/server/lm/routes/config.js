/**
 * @module LM/Routes/Config
 * Laboratory configuration API, mounted at `/lms/config`. READING (lms.config.view) is available to the technician
 * (active entries only) and the Super Admin (all entries); CHANGING (lms.config.manage) is Super Admin only.
 * Prices are never returned here except by the Super Admin-only catalogue view, which reads Hospital Setup.
 */
const express = require("express");
const { asyncHandler } = require("../common/asyncHandler");
const { LmError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");
const { can } = require("../authorization/access");
const { describeDesigns, isDesign } = require("../reports/reportDesigns");
const { buildSamplePdf } = require("../reports/sampleReport");

const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const CODE_PARAM = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/;
const code = (req) => {
  if (!CODE_PARAM.test(req.params.code)) throw new LmError("LMS_BAD_CODE", "Invalid code.", 400);
  return req.params.code;
};

const createConfigRouter = ({ categories, sampleTypes, reasons, technicians, pathologists, templates, tests, attributes, label, reportSettings, catalogue, audit, shared, defaults, portal, portalSettings }) => {
  const router = express.Router();
  const view = requirePermission("lms.config.view");
  const manage = requirePermission("lms.config.manage");

  // Shared (replicated) configuration: health for the Super Admin (document count, sync conflicts, possible duplicates, last
  // migration) and a manual re-run of the migration. The migration never deletes or overwrites anything.
  if (shared) {
    router.get("/shared-status", manage, asyncHandler(async (req, res) => res.status(200).json(await shared.status())));
    router.post("/shared-migrate", manage, asyncHandler(async (req, res) => {
      const dryRun = bodyOf(req).dryRun === true;
      const result = await shared.migrate({ dryRun });
      if (!dryRun && audit) await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "config.shared.migrate", detail: { copied: result.copied, alreadyShared: result.alreadyShared, differs: result.differs.length } });
      res.status(200).json(result);
    }));
  }
  // The default laboratory package shipped with HMS: what it holds, what this hospital has of it, and a deliberate "add what is missing"
  // (Super Admin only; never changes or removes anything that exists). The first-time install of a NEW hospital is automatic.
  if (defaults) {
    router.get("/defaults", manage, asyncHandler(async (req, res) => res.status(200).json(await defaults.status({ hospitalId: req.lm.hospitalId }))));
    router.post("/defaults/apply", manage, asyncHandler(async (req, res) => res.status(200).json(await defaults.apply({ hospitalId: req.lm.hospitalId, user: req.user, dryRun: bodyOf(req).dryRun === true }))));
  }
  const ctx = (req) => ({ hospitalId: req.lm.hospitalId, user: req.user });
  const wide = (req) => can(req.lm.user, "lms.config.manage");             // the Super Admin also sees inactive entries

  // Simple lists: categories, sample types, rejection reasons, technicians, pathologists.
  const crud = (path, key, svc, { del = false } = {}) => {
    router.get(`/${path}`, view, asyncHandler(async (req, res) => res.status(200).json({ [key]: await svc.list(req.lm.hospitalId, { includeInactive: wide(req) }) })));
    router.post(`/${path}`, manage, asyncHandler(async (req, res) => res.status(201).json({ item: await svc.create({ ...ctx(req), body: bodyOf(req) }) })));
    router.put(`/${path}/:code`, manage, asyncHandler(async (req, res) => res.status(200).json({ item: await svc.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
    router.post(`/${path}/:code/active`, manage, asyncHandler(async (req, res) => res.status(200).json({ item: await svc.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));
    // Permanent deletion: only for the lists that opt in (inactive + unused is enforced by the service itself).
    if (del) router.delete(`/${path}/:code`, manage, asyncHandler(async (req, res) => res.status(200).json({ removed: await svc.remove({ ...ctx(req), code: code(req) }) })));
  };
  crud("categories", "categories", categories, { del: true });
  crud("sample-types", "sampleTypes", sampleTypes, { del: true });
  crud("rejection-reasons", "rejectionReasons", reasons, { del: true });
  crud("technicians", "technicians", technicians, { del: true });
  crud("pathologists", "pathologists", pathologists, { del: true });

  // Templates
  router.get("/template-starters", view, (req, res) => res.status(200).json({ starters: templates.starters() }));
  router.get("/templates", view, asyncHandler(async (req, res) => res.status(200).json({ templates: await templates.list(req.lm.hospitalId, { includeInactive: wide(req) }) })));
  router.get("/templates/:code", view, asyncHandler(async (req, res) => {
    const t = await templates.get(req.lm.hospitalId, code(req));
    if (!t) throw new LmError("LMS_NOT_FOUND", "Template not found.", 404);
    res.status(200).json({ template: t });
  }));
  router.get("/templates/:code/versions/:n", view, asyncHandler(async (req, res) => {
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1) throw new LmError("LMS_BAD_QUERY", "Invalid version.", 400);
    const v = await templates.getVersion(req.lm.hospitalId, code(req), n);
    if (!v) throw new LmError("LMS_NOT_FOUND", "Template version not found.", 404);
    res.status(200).json({ version: v });
  }));
  router.post("/templates/from-starter", manage, asyncHandler(async (req, res) => res.status(201).json({ template: await templates.createFromStarter({ ...ctx(req), body: bodyOf(req) }) })));
  router.post("/templates", manage, asyncHandler(async (req, res) => res.status(201).json({ template: await templates.create({ ...ctx(req), body: bodyOf(req) }) })));
  router.put("/templates/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ template: await templates.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
  router.post("/templates/:code/active", manage, asyncHandler(async (req, res) => res.status(200).json({ template: await templates.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));
  router.delete("/templates/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ removed: await templates.remove({ ...ctx(req), code: code(req) }) })));

  // Tests
  // The minimum-price percentage and the per-field prices are pricing: only the Super Admin sees them (the technician's copy of a test never carries them).
  const testView = (req, t) => { if (wide(req)) return t; const { minPricePercent, fieldPrices, ...rest } = t; return rest; };
  router.get("/tests", view, asyncHandler(async (req, res) => res.status(200).json({ tests: (await tests.list(req.lm.hospitalId, { includeInactive: wide(req) })).map((t) => testView(req, t)) })));
  router.get("/tests/:code", view, asyncHandler(async (req, res) => {
    const t = await tests.get(req.lm.hospitalId, code(req));
    if (!t || (!t.active && !wide(req))) throw new LmError("LMS_NOT_FOUND", "Test not found.", 404);
    res.status(200).json({ test: testView(req, t) });
  }));
  router.post("/tests", manage, asyncHandler(async (req, res) => res.status(201).json({ test: await tests.create({ ...ctx(req), body: bodyOf(req) }) })));
  // One-time: equal field prices (adding up to each test's current price) for every test that has none yet. Super Admin only; { dryRun } only reports.
  router.post("/tests/price-by-field", manage, asyncHandler(async (req, res) => res.status(200).json(await tests.priceAllByField({ ...ctx(req), dryRun: bodyOf(req).dryRun === true }))));
  // One-time: suggested, test-specific dropdown options for findings still typed as free text (urine / stool microscopy, culture organism, ...).
  // Super Admin only; { dryRun } only reports. Never changes a field the Administrator already set up.
  router.post("/tests/result-options", manage, asyncHandler(async (req, res) => res.status(200).json(await tests.applyResultOptions({ ...ctx(req), dryRun: bodyOf(req).dryRun === true }))));
  router.put("/tests/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ test: await tests.update({ ...ctx(req), code: code(req), body: bodyOf(req) }) })));
  router.delete("/tests/:code", manage, asyncHandler(async (req, res) => res.status(200).json({ removed: await tests.purge({ ...ctx(req), code: code(req) }) })));
  router.post("/tests/:code/active", manage, asyncHandler(async (req, res) => res.status(200).json({ test: await tests.setActive({ ...ctx(req), code: code(req), active: bodyOf(req).active }) })));

  // Field pricing. There are no separate attribute records: a test's priced template fields (`fieldPrices`, saved with the test via
  // PUT /tests/:code) are its attributes. Super Admin only: the full price (every priced field) and the minimum price it gives.
  if (attributes) {
    router.get("/tests/:code/pricing", manage, asyncHandler(async (req, res) => res.status(200).json({ pricing: await attributes.pricingSummary(req.lm.hospitalId, code(req)) })));
    router.put("/tests/:code/min-price", manage, asyncHandler(async (req, res) => res.status(200).json({ pricing: await attributes.setMinPercent({ ...ctx(req), testCode: code(req), percent: bodyOf(req).minPricePercent, expectedRev: bodyOf(req).expectedRev }) })));
  }

  // Label settings
  router.get("/label", view, asyncHandler(async (req, res) => res.status(200).json({ label: await label.get(req.lm.hospitalId) })));
  router.put("/label", manage, asyncHandler(async (req, res) => res.status(200).json({ label: await label.save({ ...ctx(req), body: bodyOf(req) }) })));

  // Patient report e-mail (report service address, key, mailbox) and the outbox state. The key is never sent back: only whether one exists and its last 4 characters.
  if (portalSettings) {
    const portalAdmin = requirePermission("lms.config.portal");
    const portalView = async () => ({ settings: portalSettings.view(), outbox: portal ? await portal.overview() : { queued: 0, uploading: 0, failed: [] } });
    router.get("/portal", portalAdmin, asyncHandler(async (req, res) => res.status(200).json(await portalView())));
    router.put("/portal", portalAdmin, asyncHandler(async (req, res) => {
      const b = bodyOf(req);
      const wasLocked = portalSettings.locked();
      try { portalSettings.save({ apiBase: b.apiBase, mailbox: b.mailbox, apiKey: b.apiKey, password: b.password, newPassword: b.newPassword, reportPrefix: b.reportPrefix }); }
      catch (e) {
        if (audit && e && e.code === "LMS_PORTAL_LOCKED" && b.password) { try { await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "portalSettings.unlockFailed", detail: {} }); } catch (x) { /* the audit trail must not block */ } }
        throw e;
      }
      if (audit) { try { await audit.record({ hospitalId: req.lm.hospitalId, user: req.user, action: "portalSettings.update", detail: { apiBase: portalSettings.view().apiBase, mailbox: portalSettings.view().mailbox, reportPrefix: portalSettings.view().reportPrefix, keyChanged: typeof b.apiKey === "string" && !!b.apiKey.trim(), lockedNow: !wasLocked, lockPasswordChanged: wasLocked && b.newPassword !== undefined } }); } catch (e) { /* the audit trail must not block */ } }
      if (portal) await portal.retryFailed();                                           // a corrected key / address gives failed deliveries another chance
      res.status(200).json(await portalView());
    }));
    router.post("/portal/unlock", portalAdmin, asyncHandler(async (req, res) => res.status(200).json({ ok: portalSettings.verify(bodyOf(req).password) })));
    router.post("/portal/retry-failed", portalAdmin, asyncHandler(async (req, res) => { const n = portal ? await portal.retryFailed() : 0; res.status(200).json({ retried: n, ...(await portalView()) }); }));
  }

  // Report header/footer text (printed on report PDFs; empty until the Super Admin enters it)
  if (reportSettings) {
    router.get("/report", view, asyncHandler(async (req, res) => res.status(200).json({ report: await reportSettings.get(req.lm.hospitalId) })));
    router.put("/report", requirePermission("lms.config.report"), asyncHandler(async (req, res) => res.status(200).json({ report: await reportSettings.save({ ...ctx(req), body: bodyOf(req) }) })));
    // Outer report designs (presentation only): list with the current default/active set, change them, restore defaults, view a SAMPLE.
    const reportAdmin = requirePermission("lms.config.report");
    router.get("/report/designs", reportAdmin, asyncHandler(async (req, res) => {
      const cfg = await reportSettings.get(req.lm.hospitalId);
      res.status(200).json({ designs: describeDesigns().map((d) => ({ ...d, active: cfg.enabledDesigns.includes(d.id), isDefault: cfg.defaultDesign === d.id })), defaultDesign: cfg.defaultDesign, enabledDesigns: cfg.enabledDesigns });
    }));
    router.put("/report/designs", reportAdmin, asyncHandler(async (req, res) => {
      const cfg = await reportSettings.saveDesigns({ ...ctx(req), body: bodyOf(req) });
      res.status(200).json({ designs: describeDesigns().map((d) => ({ ...d, active: cfg.enabledDesigns.includes(d.id), isDefault: cfg.defaultDesign === d.id })), defaultDesign: cfg.defaultDesign, enabledDesigns: cfg.enabledDesigns });
    }));
    router.get("/report/designs/:id/sample", reportAdmin, asyncHandler(async (req, res) => {
      if (!isDesign(req.params.id)) throw new LmError("LMS_NOT_FOUND", "Unknown report design.", 404);
      const out = buildSamplePdf({ design: req.params.id, settings: await reportSettings.get(req.lm.hospitalId) });
      res.set({ "Content-Type": "application/pdf", "Content-Length": String(out.buffer.length), "Content-Disposition": `inline; filename="sample-${req.params.id}.pdf"`, "X-Content-Type-Options": "nosniff" });
      res.status(200).send(out.buffer);
    }));
  }

  // Hospital Setup catalogue (prices read-only) and its mapping status: Super Admin only
  router.post("/catalogue", manage, asyncHandler(async (req, res) => res.status(201).json({ item: await catalogue.addTest({ ...bodyOf(req), ...ctx(req) }) })));
  router.put("/catalogue/:id/price", manage, asyncHandler(async (req, res) => res.status(200).json({ item: await catalogue.setPrice({ ...bodyOf(req), ...ctx(req), id: req.params.id }) })));
  router.delete("/catalogue/:id", manage, asyncHandler(async (req, res) => res.status(200).json({ removed: await catalogue.removeTest({ ...ctx(req), id: req.params.id }) })));
  router.get("/catalogue", manage, asyncHandler(async (req, res) => res.status(200).json(await catalogue.overview(req.lm.hospitalId))));

  void audit;
  return router;
};

module.exports = { createConfigRouter };
