/**
 * @module LM/Routes/Reports
 * Manual approval, report PDFs and delivery to reception (Phase 5). Added to the `/lms` router.
 *
 *  Laboratory (technician flags on `laborders`, as for results):
 *    worklist  (lms.reports.worklist)  view          list by stage, open one report, preview/download the PDF
 *    approve   (lms.reports.approve)   edit + view   record manual approval, revoke it (reason), generate, publish
 *  Reception (flags on `labreports`):
 *    view      (lms.reports.view)      labreports.view            list PUBLISHED reports, download (marks viewed)
 *    confirm   (lms.reports.confirm)   labreports.edit + view     confirm receipt (after viewing)
 *  The Super Admin holds all of them and sees every report. Any other account sees ONLY the reports of orders it created
 *  (whatever shift or desk is working); another account's report answers 404. Reception never gets raw results, samples or configuration.
 */
const { asyncHandler } = require("../common/asyncHandler");
const { LmError } = require("../common/errors");
const { requirePermission } = require("../authorization/requirePermission");

const ID_RE = /^[A-Za-z0-9_.-]{1,100}$/;
const bodyOf = (req) => (req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {});
const str = (v, max = 100) => (typeof v === "string" ? v.slice(0, max) : undefined);

const addReportRoutes = (router, { reports, portal }) => {
  const worklist = requirePermission("lms.reports.worklist");
  const approve = requirePermission("lms.reports.approve");
  const enter = requirePermission("lms.results.enter");
  const deskView = requirePermission("lms.reports.view");
  const deskConfirm = requirePermission("lms.reports.confirm");
  const base = (req) => {
    if (!ID_RE.test(req.params.id)) throw new LmError("LMS_BAD_ID", "Invalid order id.", 400);
    return { hospitalId: req.lm.hospitalId, user: req.user, txId: req.params.id, lineNo: req.params.lineNo };
  };
  const sendPdf = (res, out, disposition) => {
    res.set({ "Content-Type": "application/pdf", "Content-Length": String(out.buffer.length), "Content-Disposition": `${disposition}; filename="${out.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`, "X-Content-Type-Options": "nosniff" });
    res.status(200).send(out.buffer);
  };
  const disposition = (req) => (req.query.download === "1" ? "attachment" : "inline");

  // ---- laboratory ----
  // The outer report designs the technician can choose from (presentation only) and the hospital default.
  // The design chosen for an order BEFORE result entry (kept apart from the clinical result), and DEMO previews of each design.
  router.get("/orders/:id/design", worklist, asyncHandler(async (req, res) => res.status(200).json(await reports.orderDesign({ hospitalId: req.lm.hospitalId, txId: base(req).txId }))));
  router.put("/orders/:id/design", enter, asyncHandler(async (req, res) => res.status(200).json(await reports.setOrderDesign({ ...base(req), design: str(bodyOf(req).design, 40) }))));
  router.get("/reports/designs/:design/sample", worklist, asyncHandler(async (req, res) => {
    const out = await reports.sample({ hospitalId: req.lm.hospitalId, design: str(req.params.design, 40) });
    res.set({ "Content-Type": "application/pdf", "Content-Length": String(out.buffer.length), "Content-Disposition": `inline; filename="demo-${String(req.params.design).replace(/[^A-Za-z0-9-]/g, "")}.pdf"`, "X-Content-Type-Options": "nosniff" });
    res.status(200).send(out.buffer);
  }));
  router.get("/reports/designs", worklist, asyncHandler(async (req, res) => res.status(200).json(await reports.designs(req.lm.hospitalId))));
  router.get("/reports/worklist", worklist, asyncHandler(async (req, res) => {
    const q = req.query;
    const rows = await reports.worklist({ hospitalId: req.lm.hospitalId, stage: str(q.stage, 30), orderNumber: str(q.orderNumber, 60), patientRef: str(q.patientRef, 60), limit: Number(q.limit) || undefined, skip: Math.min(5000000, Math.max(0, Number(q.skip) || 0)) });
    // `total` (all reports) only for the unfiltered Approved list; `scanned` / `more` let the screen page to the next block.
    const total = str(q.stage, 30) === "approved_all" && !q.orderNumber && !q.patientRef && typeof reports.worklistTotal === "function" ? await Promise.resolve(reports.worklistTotal()).catch(() => undefined) : undefined;
    res.status(200).json({ rows, scanned: rows.scanned, more: rows.more, ...(total !== undefined ? { total } : {}) });
  }));

  const R = "/orders/:id/lines/:lineNo/report";
  router.get(R, worklist, asyncHandler(async (req, res) => res.status(200).json(await reports.getReport(base(req)))));
  router.get(`${R}/file`, worklist, asyncHandler(async (req, res) => sendPdf(res, await reports.downloadForLab({ ...base(req), reportNo: str(req.query.reportNo, 10) }), disposition(req))));
  router.post(`${R}/approve`, approve, asyncHandler(async (req, res) => res.status(200).json(await reports.approve({ ...base(req), expectedVersion: bodyOf(req).expectedVersion, note: bodyOf(req).note, pathologistCode: bodyOf(req).pathologistCode }))));
  router.post(`${R}/revoke`, approve, asyncHandler(async (req, res) => res.status(200).json(await reports.revoke({ ...base(req), reason: bodyOf(req).reason }))));
  router.get(`${R}/preview`, worklist, asyncHandler(async (req, res) => sendPdf(res, await reports.preview({ ...base(req), design: str(req.query.design, 40) }), disposition(req))));
  router.post(`${R}/generate`, approve, asyncHandler(async (req, res) => res.status(200).json(await reports.generate({ ...base(req), design: str(bodyOf(req).design, 40) }))));
  router.post(`${R}/publish`, approve, asyncHandler(async (req, res) => res.status(200).json(await reports.publish(base(req)))));
  // Send / resend the published report to the patient (link + e-mail). `email` is the patient's address, optional (the saved one is used).
  if (portal) {
    router.post(`${R}/portal/resend`, approve, asyncHandler(async (req, res) => res.status(200).json(await portal.resend({ ...base(req), email: str(bodyOf(req).email, 120) }))));
    router.post("/reports/desk/:id/:lineNo/portal/resend", deskConfirm, asyncHandler(async (req, res) => res.status(200).json(await portal.resend({ ...base(req), ownerOnly: true, email: str(bodyOf(req).email, 120) }))));
  }

  // ---- administrator: the Laboratory Reports page (Super Admin only; same filters as reception, all orders, plus the entered results) ----
  const adminView = requirePermission("lms.reports.admin");
  router.get("/reports/admin/search", adminView, asyncHandler(async (req, res) => {
    const q = req.query;
    const rows = await reports.deskSearch({
      hospitalId: req.lm.hospitalId, user: req.user, orderNumber: str(q.orderNumber, 60), patientRef: str(q.patientRef, 60), patientName: str(q.patientName, 100),
      token: str(q.token, 30), test: str(q.test, 100), from: str(q.from, 10), to: str(q.to, 10), status: str(q.status, 30), referredBy: str(q.referredBy, 150), referralType: str(q.referralType, 20), limit: Number(q.limit) || undefined,
      q: str(q.q, 60), skip: Math.min(5000000, Math.max(0, Number(q.skip) || 0)),
    });
    res.status(200).json({ rows, scanned: rows.scanned, more: rows.more, ...(rows.total !== undefined ? { total: rows.total } : {}) });
  }));
  router.get("/reports/admin/:id/:lineNo", adminView, asyncHandler(async (req, res) => res.status(200).json(await reports.adminDetail(base(req)))));
  router.get("/reports/admin/:id/:lineNo/file", adminView, asyncHandler(async (req, res) => sendPdf(res, await reports.downloadForAdmin(base(req)), disposition(req))));

  // ---- reception: published reports only ----
  router.get("/reports/desk", deskView, asyncHandler(async (req, res) => {
    const q = req.query;
    res.status(200).json({ reports: await reports.deskList({ hospitalId: req.lm.hospitalId, user: req.user, orderNumber: str(q.orderNumber, 60), patientRef: str(q.patientRef, 60), stage: str(q.stage, 20) }) });
  }));
  // All report lines of matching orders with their real status (pending / processing / pending approval / approved / delivered).
  // Only released reports can be opened; unfinished ones show their status and never a PDF or a result value.
  router.get("/reports/desk/search", deskView, asyncHandler(async (req, res) => {
    const q = req.query;
    const rows = await reports.deskSearch({
      hospitalId: req.lm.hospitalId, user: req.user, orderNumber: str(q.orderNumber, 60), patientRef: str(q.patientRef, 60), patientName: str(q.patientName, 100),
      token: str(q.token, 30), test: str(q.test, 100), from: str(q.from, 10), to: str(q.to, 10), status: str(q.status, 30), referredBy: str(q.referredBy, 150), referralType: str(q.referralType, 20), limit: Number(q.limit) || undefined,
      q: str(q.q, 60), skip: Math.min(5000000, Math.max(0, Number(q.skip) || 0)),
    });
    res.status(200).json({ rows, scanned: rows.scanned, more: rows.more, ...(rows.total !== undefined ? { total: rows.total } : {}) });
  }));
  router.get("/reports/desk/:id/:lineNo/file", deskView, asyncHandler(async (req, res) => sendPdf(res, await reports.downloadForReception(base(req)), disposition(req))));
  router.post("/reports/desk/:id/:lineNo/confirm", deskConfirm, asyncHandler(async (req, res) => res.status(200).json(await reports.confirm(base(req)))));
};

module.exports = { addReportRoutes };
