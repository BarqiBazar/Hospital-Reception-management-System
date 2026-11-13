/**
 * @module LMS/Reports
 *
 * Manual approval, PDF report and delivery to reception (Phase 5).
 *
 *   head      `lms:report:<txId>:<lineNo>`           the stage of the report workflow for one test line
 *   versions  `lms:reportver:<txId>:<lineNo>:<n>`    IMMUTABLE record of each generated PDF (file id, SHA-256, size)
 *
 *   awaiting_approval -> approved -> generated -> published -> viewed -> confirmed
 *
 *  - Pathologist approval is MANUAL and outside the software. The technician only records that it was completed:
 *    status, who and when (no signature, no pathologist account or document). Approval attaches to ONE submitted
 *    result version.
 *  - An approval can be revoked with a reason only before the report is published (audited, kept in the history).
 *    After publication the only way to change a report is a result correction: the new version needs a NEW approval
 *    and the earlier report becomes OUTDATED (reception can no longer download it).
 *  - The PDF is built on the server from the stored result version, so a client cannot alter its content. The file
 *    is kept in the private file store (id lookup only) and its SHA-256 is verified on every download.
 *  - Reception sees only published, current reports (never raw results, samples or configuration). Confirming
 *    receipt requires that the report was viewed first.
 */
const { LmsError } = require("../common/errors");
const { head, touch, str } = require("../config/common");
const { fieldsOf } = require("../config/templates");
const { orderIdFor, STATUS } = require("../orders/orderService");
const { buildReportPdf } = require("./reportPdf");
const { sha256 } = require("../files/fileStore");

const PUBLISHED = ["published", "viewed", "confirmed"];
const MAX_ROWS = 200;

const createReportService = ({ store, audit, orders, results, tests, templates, files, settings, onGenerated = () => {}, now = () => new Date() }) => {
  const headId = (txId, lineNo) => `lms:report:${txId}:${lineNo}`;
  const verId = (txId, lineNo, n) => `lms:reportver:${txId}:${lineNo}:${n}`;
  const resultHeadId = (txId, lineNo) => results.headId(txId, lineNo);
  const actorOf = (u) => ({ id: (u && u._id) || "", name: String((u && (u.name || u.username)) || "").slice(0, 100) });
  const ref = (order, lineNo, n) => `RPT-${String(order.hmsOrderNumber).replace(/[^A-Za-z0-9-]/g, "")}-${lineNo}-${n}`;

  const locks = new Map();
  const withLock = async (key, fn) => {
    const prev = locks.get(key) || Promise.resolve();
    let release; const gate = new Promise((r) => { release = r; });
    const tail = prev.then(() => gate);
    locks.set(key, tail);
    await prev;
    try { return await fn(); } finally { release(); if (locks.get(key) === tail) locks.delete(key); }
  };

  const parseLine = (lineNo) => {
    const n = Number(lineNo);
    if (!Number.isInteger(n) || n < 1 || n > 100000) throw new LmsError("LMS_BAD_ID", "Invalid test number.", 400);
    return n;
  };

  const getReportHead = async (hospitalId, txId, lineNo) => {
    const h = await store.get(headId(txId, lineNo));
    return h && h.hospitalId === hospitalId && h.type === "lms_report" ? h : null;
  };
  const getResultHead = async (hospitalId, txId, lineNo) => {
    const h = await store.get(resultHeadId(txId, lineNo));
    return h && h.hospitalId === hospitalId && h.type === "lms_result" ? h : null;
  };

  const load = async (hospitalId, txId, lineRaw) => {
    const lineNo = parseLine(lineRaw);
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order) throw new LmsError("LMS_NOT_FOUND", "Order not found.", 404);
    const line = order.tests.find((t) => t.lineNo === lineNo);
    if (!line) throw new LmsError("LMS_NOT_FOUND", "That test is not part of this order.", 404);
    const result = await getResultHead(hospitalId, txId, lineNo);
    const report = await getReportHead(hospitalId, txId, lineNo);
    return { order, line, lineNo, result, report };
  };

  /** Where a test line is in the report workflow, and what may be done next. Pure. */
  const describe = (order, result, report) => {
    const cancelled = order.status === STATUS.CANCELLED;
    const hasSubmitted = !!result && result.currentVersion > 0;
    if (!result || (!hasSubmitted && result.status !== "correcting")) return { stage: "no_result", outdated: false, canApprove: false, canRevoke: false, canGenerate: false, canPublish: false, cancelled };
    const outdated = !!report && report.resultVersion !== result.currentVersion;
    const open = !!report && !outdated && report.status !== "revoked";
    const stage = open ? report.status : "awaiting_approval";
    const submitted = result.status === "submitted";
    return {
      stage, outdated, cancelled,
      canApprove: !cancelled && submitted && !open,
      canRevoke: !cancelled && open && (stage === "approved" || stage === "generated"),
      canGenerate: !cancelled && submitted && open && stage === "approved",
      canPublish: !cancelled && submitted && open && stage === "generated",
      correctionOpen: result.status === "correcting",
    };
  };

  const row = (order, line, result, report) => {
    const d = describe(order, result, report);
    return {
      transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName || null,
      patient: order.patient ? { name: order.patient.name, patientRef: order.patient.patientRef } : null,
      lineNo: line.lineNo, testName: line.name, orderStatus: order.status,
      resultStatus: result ? result.status : "none", resultVersion: result ? result.currentVersion : 0,
      stage: d.stage, outdated: d.outdated, canApprove: d.canApprove, canRevoke: d.canRevoke, canGenerate: d.canGenerate, canPublish: d.canPublish, correctionOpen: !!d.correctionOpen,
      reportNo: report && !d.outdated ? report.currentReport : 0,
      approval: report && !d.outdated && report.status !== "revoked" ? report.approval : null,
      publishedAt: report && !d.outdated ? report.publishedAt || null : null,
      viewedAt: report && !d.outdated ? report.viewedAt || null : null,
      confirmedAt: report && !d.outdated ? report.confirmedAt || null : null,
    };
  };

  // ---- reading --------------------------------------------------------------------------------------------
  const getReport = async ({ hospitalId, txId, lineNo: raw }) => {
    const { order, line, lineNo, result, report } = await load(hospitalId, txId, raw);
    const versions = [];
    for (let n = 1; report && n <= report.reportCount; n += 1) {
      const v = await store.get(verId(txId, lineNo, n));
      if (v && v.hospitalId === hospitalId) versions.push({ reportNo: v.reportNo, reportRef: v.reportRef, resultVersion: v.resultVersion, generatedAt: v.generatedAt, generatedBy: v.generatedBy, bytes: v.file.bytes, pages: v.pages, unsupportedChars: v.unsupportedChars });
    }
    return { report: row(order, line, result, report), versions, history: report ? report.history || [] : [], revocations: report ? report.revocations || [] : [] };
  };

  /** Technician worklist: by stage, or for one order / patient. */
  const worklist = async ({ hospitalId, stage, orderNumber, patientRef, limit = 100 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 100), MAX_ROWS);
    const STAGES = ["awaiting_approval", "approved", "generated", "published", "viewed", "confirmed"];
    if (stage !== undefined && stage !== "" && stage !== "all" && !STAGES.includes(stage)) throw new LmsError("LMS_BAD_QUERY", "Unknown report stage.", 400);
    const heads = [];
    if (orderNumber || patientRef) {
      const found = await orders.list({ hospitalId, orderNumber: orderNumber || undefined, patientRef: patientRef ? String(patientRef).toUpperCase() : undefined, limit: 50 });
      for (const o of found) {
        const rows = await store.query("resultsByOrder", { startkey: [hospitalId, o._id], endkey: [hospitalId, o._id, {}], include_docs: true });
        for (const r of rows) if (r.doc) heads.push({ order: o, result: r.doc });
      }
    } else {
      for (const status of ["submitted", "correcting"]) {
        const rows = await store.query("resultsByStatus", { startkey: [hospitalId, status, {}], endkey: [hospitalId, status], descending: true, include_docs: true, limit: lim });
        for (const r of rows) if (r.doc) heads.push({ result: r.doc });
      }
    }
    const orderCache = new Map();
    const orderOf = async (id, preset) => {
      if (preset) return preset;
      if (!orderCache.has(id)) orderCache.set(id, await store.get(id));
      return orderCache.get(id);
    };
    const out = [];
    for (const h of heads) {
      const order = await orderOf(h.result.orderId, h.order);
      if (!order || order.hospitalId !== hospitalId) continue;
      const line = order.tests.find((t) => t.lineNo === h.result.lineNo);
      if (!line) continue;
      const report = await getReportHead(hospitalId, h.result.hmsTransactionId, h.result.lineNo);
      const r = row(order, line, h.result, report);
      if (r.stage === "no_result") continue;
      if (stage && stage !== "all" && r.stage !== stage) continue;
      out.push(r);
      if (out.length >= lim) break;
    }
    return out;
  };

  // ---- approval ---------------------------------------------------------------------------------------------
  const assertOpen = (order) => { if (order.status === STATUS.CANCELLED) throw new LmsError("LMS_ORDER_CANCELLED", "This order was cancelled in HMS. No report can be produced.", 409); };
  const log = (hospitalId, user, action, order, lineNo, txId, detail) => audit.record({ hospitalId, user, action, target: { type: "lms_report", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber }, detail });

  const approve = async ({ hospitalId, user, txId, lineNo: raw, expectedVersion, note }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      if (!result || result.currentVersion < 1) throw new LmsError("LMS_NOT_SUBMITTED", "There is no submitted result to approve.", 409);
      if (result.status !== "submitted") throw new LmsError("LMS_CORRECTION_OPEN", "A correction is open for this result. Submit or discard it first.", 409);
      if (Number(expectedVersion) !== result.currentVersion) throw new LmsError("LMS_STALE_RESULT", "The result changed since you opened it. Reload it before approving.", 409);
      const text = note === undefined || note === null || note === "" ? "" : str(note, "note", { max: 300 });
      const d = describe(order, result, report);
      if (d.stage !== "awaiting_approval") throw new LmsError("LMS_ALREADY_APPROVED", "Manual approval was already recorded for this result version.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const approval = { resultVersion: result.currentVersion, at: nowIso, by, note: text };
      let saved;
      if (!report) {
        saved = await store.create({ ...head({ id: headId(txId, lineNo), type: "lms_report", hospitalId, nowIso, user }), orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: result.lineName,
          status: "approved", resultVersion: result.currentVersion, approval, currentReport: 0, reportCount: 0, history: [], revocations: [] });
      } else {
        const r = await store.update(headId(txId, lineNo), (x) => {
          if (x._rev !== report._rev) throw new LmsError("LMS_CONFLICT", "The report changed. Reload it.", 409);
          if (x.status !== "revoked") x.history = [...(x.history || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, approval: x.approval, publishedAt: x.publishedAt || null, viewedAt: x.viewedAt || null, confirmedAt: x.confirmedAt || null, supersededAt: nowIso }];
          x.status = "approved"; x.resultVersion = result.currentVersion; x.approval = approval; x.currentReport = 0;
          x.generatedAt = x.generatedBy = x.publishedAt = x.publishedBy = x.viewedAt = x.viewedBy = x.confirmedAt = x.confirmedBy = null;
          return touch(x, { nowIso, user });
        }, { retries: 0 });
        saved = r.doc;
      }
      await log(hospitalId, user, "report.approve", order, lineNo, txId, { resultVersion: result.currentVersion, note: text });
      return { report: row(order, order.tests.find((t) => t.lineNo === lineNo), result, saved) };
    });
  };

  const revoke = async ({ hospitalId, user, txId, lineNo: raw, reason }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const text = str(reason, "reason", { min: 3, max: 300 });
      const d = describe(order, result, report);
      if (!d.canRevoke) throw new LmsError("LMS_CANNOT_REVOKE", d.stage === "awaiting_approval" ? "There is no approval to revoke." : "A published report cannot be un-approved. Correct the result instead; the corrected version needs a new approval.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const { doc } = await store.update(headId(txId, lineNo), (x) => {
        x.revocations = [...(x.revocations || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, at: nowIso, by, reason: text }];
        x.history = [...(x.history || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, approval: x.approval, revokedAt: nowIso }];
        x.status = "revoked"; x.currentReport = 0;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await log(hospitalId, user, "report.revoke", order, lineNo, txId, { resultVersion: report.resultVersion, reason: text, stage: report.status });
      return { report: row(order, line, result, doc) };
    });
  };

  // ---- generation ---------------------------------------------------------------------------------------------
  const sectionsFor = async (hospitalId, resultVer) => {
    const tv = await tests.getVersion(hospitalId, resultVer.testCode, resultVer.testVersion);
    const tpl = tv && await templates.getVersion(hospitalId, tv.templateCode, tv.templateVersion);
    if (!tv || !tpl) throw new LmsError("LMS_TEST_NOT_CONFIGURED", "The configuration this result was entered against is missing.", 409);
    return { tv, tpl, sections: tpl.definition.sections, fields: fieldsOf(tpl.definition) };
  };

  const generate = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const d = describe(order, result, report);
      if (d.stage === "generated" || PUBLISHED.includes(d.stage)) throw new LmsError("LMS_ALREADY_GENERATED", "The report for this approval was already generated.", 409);
      if (!d.canGenerate) throw new LmsError("LMS_NOT_APPROVED", d.correctionOpen ? "A correction is open for this result." : "The report can be generated only after manual approval is recorded.", 409);
      const ver = await results.getVersion({ hospitalId, txId, lineNo, version: report.resultVersion });
      const { tv, sections } = await sectionsFor(hospitalId, ver);
      const n = report.reportCount + 1;
      const nowIso = now().toISOString(); const by = actorOf(user);
      const cfg = await settings.get(hospitalId);
      const reportRef = ref(order, lineNo, n);
      const pdf = buildReportPdf({
        settings: cfg, order: { orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName, orderedAt: order.orderedAt, patient: order.patient },
        basis: ver.patientBasis || {}, test: { name: tv.name || result.lineName, code: ver.testCode }, sections, fieldConfig: tv.fieldConfig || {}, version: ver, approval: report.approval, reportRef, generatedAt: nowIso,
      });
      const file = files.put(pdf.buffer);
      const doc = {
        ...head({ id: verId(txId, lineNo, n), type: "lms_report_version", hospitalId, nowIso, user }),
        orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: line.name,
        reportNo: n, reportRef, resultVersion: ver.version, testCode: ver.testCode, testVersion: ver.testVersion, templateVersion: ver.templateVersion,
        file: { id: file.id, sha256: file.sha256, bytes: file.bytes }, pages: pdf.pages, unsupportedChars: pdf.unsupported,
        generatedAt: nowIso, generatedBy: by, approval: report.approval, header: { hospitalName: cfg.hospitalName, labName: cfg.labName },
      };
      try { await store.create(doc); } catch (e) {
        if (!(e instanceof LmsError && e.code === "LMS_DUPLICATE")) throw e;
        throw new LmsError("LMS_CONFLICT", "A report with this number already exists. Reload the report.", 409);
      }
      const { doc: saved } = await store.update(headId(txId, lineNo), (x) => {
        if (x._rev !== report._rev) throw new LmsError("LMS_CONFLICT", "The report changed during generation. Reload it.", 409);
        x.status = "generated"; x.currentReport = n; x.reportCount = n; x.generatedAt = nowIso; x.generatedBy = by;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await log(hospitalId, user, "report.generate", order, lineNo, txId, { reportNo: n, resultVersion: ver.version, bytes: file.bytes, pages: pdf.pages, sha256: file.sha256 });
      try { onGenerated(); } catch (e) { /* a backup trigger must never fail report generation */ }
      return { report: row(order, line, result, saved), file: { reportNo: n, bytes: file.bytes, pages: pdf.pages }, warnings: pdf.unsupported ? [{ code: "UNSUPPORTED_CHARACTERS", message: `${pdf.unsupported} character(s) in the report cannot be shown in the PDF fonts and appear as "?". Check the patient and configuration text.` }] : [] };
    });
  };

  const publish = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const d = describe(order, result, report);
      if (PUBLISHED.includes(d.stage)) throw new LmsError("LMS_ALREADY_PUBLISHED", "This report is already published to reception.", 409);
      if (!d.canPublish) throw new LmsError("LMS_NOT_GENERATED", "Generate the report before publishing it.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const { doc } = await store.update(headId(txId, lineNo), (x) => {
        if (x._rev !== report._rev) throw new LmsError("LMS_CONFLICT", "The report changed. Reload it.", 409);
        x.status = "published"; x.publishedAt = nowIso; x.publishedBy = by;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await log(hospitalId, user, "report.publish", order, lineNo, txId, { reportNo: report.currentReport, resultVersion: report.resultVersion });
      return { report: row(order, line, result, doc) };
    });
  };

  // ---- the PDF file ---------------------------------------------------------------------------------------------
  const readFile = async (hospitalId, txId, lineNo, reportNo) => {
    const v = await store.get(verId(txId, lineNo, reportNo));
    if (!v || v.hospitalId !== hospitalId) throw new LmsError("LMS_NOT_FOUND", "Report not found.", 404);
    const buffer = files.read(v.file.id);
    if (buffer.length !== v.file.bytes || sha256(buffer) !== v.file.sha256) throw new LmsError("LMS_FILE_CORRUPT", "The stored report file failed its integrity check. Ask the Administrator to restore it from backup.", 500);
    return { buffer, version: v, filename: `${v.reportRef}.pdf` };
  };

  /** Technician preview/download: the current report, or an older one by number. */
  const downloadForLab = async ({ hospitalId, user, txId, lineNo: raw, reportNo }) => {
    const { order, result, report } = await load(hospitalId, txId, raw);
    if (!report || report.reportCount < 1) throw new LmsError("LMS_NOT_GENERATED", "No report has been generated yet.", 404);
    const n = reportNo === undefined || reportNo === "" ? report.currentReport || report.reportCount : Number(reportNo);
    if (!Number.isInteger(n) || n < 1 || n > report.reportCount) throw new LmsError("LMS_NOT_FOUND", "Report not found.", 404);
    const out = await readFile(hospitalId, txId, parseLine(raw), n);
    await log(hospitalId, user, "report.download", order, parseLine(raw), txId, { reportNo: n, audience: "laboratory", outdated: describe(order, result, report).outdated });
    return out;
  };

  /** Reception: only a published, CURRENT report. The first download marks it viewed. */
  const downloadForReception = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, result, report } = await load(hospitalId, txId, lineNo);
      const d = describe(order, result, report);
      if (!report || !PUBLISHED.includes(d.stage)) throw new LmsError("LMS_NOT_FOUND", d.outdated ? "This report was replaced by a correction. A new report will be published." : "Report not found.", 404);
      const out = await readFile(hospitalId, txId, lineNo, report.currentReport);
      const nowIso = now().toISOString(); const by = actorOf(user);
      if (report.status === "published") {
        await store.update(headId(txId, lineNo), (x) => { if (x.status === "published") { x.status = "viewed"; x.viewedAt = nowIso; x.viewedBy = by; touch(x, { nowIso, user }); } return x; }, { retries: 2 });
        await log(hospitalId, user, "report.view", order, lineNo, txId, { reportNo: report.currentReport });
      }
      await log(hospitalId, user, "report.download", order, lineNo, txId, { reportNo: report.currentReport, audience: "reception" });
      return out;
    });
  };

  const confirm = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      const d = describe(order, result, report);
      if (!report || !PUBLISHED.includes(d.stage)) throw new LmsError("LMS_NOT_FOUND", d.outdated ? "This report was replaced by a correction." : "Report not found.", 404);
      if (d.stage === "confirmed") return { report: receptionRow(order, line, result, report) };    // idempotent
      if (d.stage !== "viewed") throw new LmsError("LMS_NOT_VIEWED", "Open the report before confirming receipt.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const { doc } = await store.update(headId(txId, lineNo), (x) => {
        if (x.status !== "viewed") throw new LmsError("LMS_CONFLICT", "The report changed. Reload it.", 409);
        x.status = "confirmed"; x.confirmedAt = nowIso; x.confirmedBy = by;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await log(hospitalId, user, "report.confirm", order, lineNo, txId, { reportNo: report.currentReport });
      return { report: receptionRow(order, line, result, doc) };
    });
  };

  // ---- reception view: nothing but the report ---------------------------------------------------------------
  const receptionRow = (order, line, result, report) => {
    const d = describe(order, result, report);
    return {
      transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber,
      patient: order.patient ? { name: order.patient.name, patientRef: order.patient.patientRef } : null,
      lineNo: line.lineNo, testName: line.name, reportNo: report.currentReport,
      stage: d.outdated ? "superseded" : d.stage, canDownload: !d.outdated && PUBLISHED.includes(d.stage),
      publishedAt: report.publishedAt || null, viewedAt: report.viewedAt || null, confirmedAt: report.confirmedAt || null,
    };
  };

  const deskList = async ({ hospitalId, orderNumber, patientRef, stage, limit = 100 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 100), MAX_ROWS);
    if (stage !== undefined && stage !== "" && !["published", "viewed", "confirmed", "pending"].includes(stage)) throw new LmsError("LMS_BAD_QUERY", "Unknown report stage.", 400);
    let heads = [];
    if (orderNumber || patientRef) {
      const found = await orders.list({ hospitalId, orderNumber: orderNumber || undefined, patientRef: patientRef ? String(patientRef).toUpperCase() : undefined, limit: 50 });
      for (const o of found) {
        const rows = await store.query("reportsByOrder", { startkey: [hospitalId, o._id], endkey: [hospitalId, o._id, {}], include_docs: true });
        heads.push(...rows.map((r) => r.doc).filter(Boolean));
      }
    } else {
      const rows = await store.query("reportsByTime", { startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true, limit: MAX_ROWS });
      heads = rows.map((r) => r.doc).filter(Boolean);
    }
    const out = [];
    for (const h of heads) {
      if (!PUBLISHED.includes(h.status) && !(h.history || []).length) continue;
      const order = await store.get(h.orderId);
      if (!order || order.hospitalId !== hospitalId) continue;
      const line = order.tests.find((t) => t.lineNo === h.lineNo);
      const result = await getResultHead(hospitalId, h.hmsTransactionId, h.lineNo);
      if (!line || !result) continue;
      const d = describe(order, result, h);
      const isPub = PUBLISHED.includes(h.status);
      if (!isPub) continue;
      const r = receptionRow(order, line, result, h);
      if (stage === "pending" ? r.stage === "confirmed" : stage && r.stage !== stage) continue;
      void d;
      out.push(r);
      if (out.length >= lim) break;
    }
    return out;
  };

  return { getReport, worklist, approve, revoke, generate, publish, downloadForLab, downloadForReception, confirm, deskList, headId, verId, describe };
};

module.exports = { createReportService, PUBLISHED };
