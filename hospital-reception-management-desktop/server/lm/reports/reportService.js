/**
 * @module LM/Reports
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
 *  - OWNERSHIP: every reception endpoint is limited to the orders the signed-in account CREATED (order.orderedBy.accountId,
 *    the immutable HMS account id), whatever shift or desk is working. The Super Admin sees every report. Someone else's
 *    report answers 404 (its existence is not revealed). An order without a recorded creator is visible to the Super Admin only.
 */
const { LmError } = require("../common/errors");
const { head, touch, str, bad, normalizeCode } = require("../config/common");
const { fieldsOf } = require("../config/templates");
const { orderIdFor, STATUS } = require("../orders/orderService");
const { buildReportPdf } = require("./reportPdf");
const { buildReportModel } = require("./reportModel");
const { describeDesigns, isDesign } = require("./reportDesigns");
const { buildSamplePdf } = require("./sampleReport");
const { mergePdfs } = require("./pdfMerge");
const { sha256 } = require("../files/fileStore");
const { NOOP } = require("../recovery/recoveryService");
const { isSuperAdmin } = require("../authorization/access");
const { isTemporary } = require("../recovery/retryPolicy");
const { referralOf, TYPES: REFERRAL_TYPES } = require("../../utils/referral");

const PUBLISHED = ["published", "viewed", "confirmed"];
const MAX_ROWS = 200;
const LINK_DIGITS = 24;        // the random number at the end of an online report link: 24 digits (about 80 bits), unguessable

/** A random number of LINK_DIGITS digits (leading zeros kept), from the operating system's secure random source. */
const randomDigits = () => {
  let out = "";
  while (out.length < LINK_DIGITS) out += String(require("crypto").randomInt(0, 1e12)).padStart(12, "0");
  return out.slice(0, LINK_DIGITS);
};

// reportLink({ hospitalId, txId, lineNo }) -> the web address printed in the report's QR code ("" = none: the QR code then holds
// the report's facts as text). A failure to make one never stops a report.
// publicPrefix() -> the first part of the ONLINE report link ("" = not used). See ensurePublicLink below.
const createReportService = ({ store, audit, orders, results, tests, categories, templates, files, settings, pathologists = null, onGenerated = () => {}, onPublished = null, recovery = NOOP, now = () => new Date(), reportLink = async () => "", publicPrefix = () => "", randomCode = randomDigits }) => {
  const qrLinkFor = async (hospitalId, txId, lineNo) => { try { return (await reportLink({ hospitalId, txId, lineNo })) || ""; } catch (e) { return ""; } };

  // ---- the ONLINE report link (prefix + random number) ------------------------------------------------------------
  // Made by THIS server the first time a report of a test line is generated, kept on the report document (so every later
  // version, a correction included, keeps the same printed link) and in its own document `lms:publink:<number>`. Both are in
  // `labtests`, which synchronises with the central server: there the online service finds the link by its number, serves
  // the RELEASED PDF (`releasedFileId`, the attachment of `lmsfile:<id>` in `labfiles`) and e-mails the patient.
  const publicLinkId = (code) => `lms:publink:${code}`;
  const ensurePublicLink = async ({ hospitalId, order, line, report, txId, lineNo }) => {
    if (report && report.publicLink && report.publicLink.url) return report.publicLink;
    let prefix = "";
    try { prefix = String((await publicPrefix()) || "").trim(); } catch (e) { prefix = ""; }
    if (!prefix) return null;
    const p = order.patient || {};
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = randomCode();
      const nowIso = now().toISOString();
      try {
        await store.create({
          _id: publicLinkId(code), type: "lms_public_link", schemaVersion: 1, hospitalId, lmsCreatedAt: nowIso,
          code, url: `${prefix}${code}`, txId, lineNo, orderId: order._id, orderNumber: order.hmsOrderNumber || "", testName: (line && line.name) || "",
          patient: { name: p.name || "", patientRef: p.patientRef || "", email: p.email || "" },
          released: false, reportNo: null, fileId: null, releasedReportNo: null, releasedFileId: null,
        });
        return { code, url: `${prefix}${code}`, createdAt: nowIso };
      } catch (e) {
        if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e;          // the same number twice: draw again
      }
    }
    throw new LmError("LMS_LINK", "Could not make a report link. Try again.", 500);
  };
  /** Best effort: a problem here never undoes a generated or published report (the next generate/publish writes it again). */
  const notePublicLink = async (link, patch) => {
    if (!link || !link.code) return;
    try { await store.update(publicLinkId(link.code), (x) => ({ ...x, ...patch, lmsUpdatedAt: now().toISOString() }), { retries: 6 }); } catch (e) { /* see above */ }
  };
  const headId = (txId, lineNo) => `lms:report:${txId}:${lineNo}`;
  const verId = (txId, lineNo, n) => `lms:reportver:${txId}:${lineNo}:${n}`;
  const resultHeadId = (txId, lineNo) => results.headId(txId, lineNo);
  const actorOf = (u) => ({ id: (u && u._id) || "", name: String((u && (u.name || u.username)) || "").slice(0, 100) });
  /** Who created the order, for display: id, short code, name, username, role. */
  const creatorOf = (order) => (order && order.orderedBy ? { accountId: order.orderedBy.accountId, accountCode: order.orderedBy.accountCode, name: order.orderedBy.name, username: order.orderedBy.username, staffRole: order.orderedBy.staffRole, role: order.orderedBy.role } : null);
  /** Reception access to one order: the Super Admin always; anyone else only for an order their own account created. */
  const ownsOrder = (user, order) => isSuperAdmin(user) || (!!user && !!user._id && !!order && !!order.orderedBy && order.orderedBy.accountId === String(user._id));
  const assertOwner = (user, order) => { if (!ownsOrder(user, order)) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404); };
  /** The account filter for reception lists: none for the Super Admin, the signed-in account otherwise. */
  const scopeOf = (user) => (isSuperAdmin(user) ? undefined : String((user && user._id) || "!no-account!"));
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
    if (!Number.isInteger(n) || n < 1 || n > 100000) throw new LmError("LMS_BAD_ID", "Invalid test number.", 400);
    return n;
  };

  /** The design a report is built with: the requested one (must be a known, ACTIVE design) or the hospital's default. */
  const resolveDesign = (cfg, requested, orderSelected = null) => {
    // No design asked for: ALWAYS the Administrator's current default (Configuration > Laboratory > Report Templates). A design saved for an order
    // earlier is not used any more: otherwise changing the default would seem to do nothing for those orders.
    if (requested === undefined || requested === null || requested === "") return cfg.defaultDesign;
    if (!isDesign(requested)) throw new LmError("LMS_BAD_DESIGN", "Unknown report design.", 400);
    if (!cfg.enabledDesigns.includes(requested)) throw new LmError("LMS_BAD_DESIGN", "That report design is not active.", 400);
    return requested;
  };

  /** Designs the technician can choose from, with the hospital default. */
  const designs = async (hospitalId) => {
    const cfg = await settings.get(hospitalId);
    return { defaultDesign: cfg.defaultDesign, designs: describeDesigns().filter((d) => cfg.enabledDesigns.includes(d.id)) };
  };

  // ---- the design chosen for an ORDER (before result entry). Presentation only, kept apart from every clinical document. ----
  const designDocId = (txId) => `lms:orderdesign:${txId}`;
  const orderSelection = async (hospitalId, txId) => {
    const d = await store.get(designDocId(txId));
    return d && d.hospitalId === hospitalId && d.type === "lms_order_design" ? d : null;
  };

  /** The design state of an order: what is saved, what will be used, and whether the technician must (re)choose. */
  const orderDesign = async ({ hospitalId, txId }) => {
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    const cfg = await settings.get(hospitalId);
    const doc = await orderSelection(hospitalId, txId);
    const selected = doc ? doc.design : null;
    const usable = !!selected && cfg.enabledDesigns.includes(selected);
    return {
      design: cfg.defaultDesign, selected, selectedAvailable: usable, needsChoice: false,
      defaultDesign: cfg.defaultDesign, designs: describeDesigns().filter((d) => cfg.enabledDesigns.includes(d.id)),
      selectedBy: doc ? doc.selectedBy || null : null, selectedAt: doc ? doc.selectedAt || null : null,
    };
  };

  /** Save the design for the whole order (one consistent design for every report of the order). Never touches a result. */
  const setOrderDesign = async ({ hospitalId, user, txId, design }) => {
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    assertOpen(order);
    if (typeof design !== "string" || !design) throw new LmError("LMS_BAD_DESIGN", "Choose a report design.", 400);
    const cfg = await settings.get(hospitalId);
    resolveDesign(cfg, design);
    const nowIso = now().toISOString(); const by = actorOf(user);
    const existing = await orderSelection(hospitalId, txId);
    const fields = { design, selectedAt: nowIso, selectedBy: by };
    if (!existing) {
      try { await store.create({ ...head({ id: designDocId(txId), type: "lms_order_design", hospitalId, nowIso, user }), orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, ...fields, history: [] }); }
      catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; await store.update(designDocId(txId), (d) => touch(Object.assign(d, fields), { nowIso, user })); }
    } else {
      await store.update(designDocId(txId), (d) => { d.history = [...(d.history || []), { design: d.design, at: d.selectedAt, by: d.selectedBy }].slice(-20); return touch(Object.assign(d, fields), { nowIso, user }); });
    }
    await audit.record({ hospitalId, user, action: "order.design", target: { type: "lms_order", id: txId, ref: order.hmsOrderNumber }, detail: { design, previous: existing ? existing.design : null } });
    return orderDesign({ hospitalId, txId });
  };

  /** A DEMO report (invented data, watermarked) in an ACTIVE design for the technician. Reads and writes nothing about patients. */
  const sample = async ({ hospitalId, design }) => {
    const cfg = await settings.get(hospitalId);
    if (!isDesign(design)) throw new LmError("LMS_NOT_FOUND", "Unknown report design.", 404);
    resolveDesign(cfg, design);
    return buildSamplePdf({ design, settings: cfg });
  };

  /** The sample documents (type, times, status) behind a result's sample ids; missing ones are simply left out. */
  const loadSamples = async (hospitalId, ids) => {
    const out = [];
    for (const id of (ids || []).slice(0, 20)) {
      const s = await store.get(`lms:sample:${id}`);
      if (s && s.hospitalId === hospitalId && s.type === "lms_sample") out.push({ id, sampleTypeName: s.sampleTypeName, status: s.status, collectedAt: s.collectedAt, receivedAt: s.receivedAt, startedAt: s.startedAt, performedBy: s.performedBy || null });
    }
    return out;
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
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    const line = order.tests.find((t) => t.lineNo === lineNo);
    if (!line) throw new LmError("LMS_NOT_FOUND", "That test is not part of this order.", 404);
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
      orderedBy: creatorOf(order), referredBy: referralOf(order),
      patient: order.patient ? { name: order.patient.name, patientRef: order.patient.patientRef } : null,
      lineNo: line.lineNo, testName: line.name, orderStatus: order.status,
      resultStatus: result ? result.status : "none", resultVersion: result ? result.currentVersion : 0,
      stage: d.stage, outdated: d.outdated, canApprove: d.canApprove, canRevoke: d.canRevoke, canGenerate: d.canGenerate, canPublish: d.canPublish, correctionOpen: !!d.correctionOpen,
      reportNo: report && !d.outdated ? report.currentReport : 0,
      approval: report && !d.outdated && report.status !== "revoked" ? report.approval : null,
      publishedAt: report && !d.outdated ? report.publishedAt || null : null,
      portal: report && !d.outdated && report.reportPortal ? report.reportPortal : null,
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

  /** Attach the paging facts (scanned / more / total) to a result list WITHOUT making them part of its contents (non-enumerable). */
  const pagingFacts = (list, facts) => { for (const [k, v] of Object.entries(facts)) Object.defineProperty(list, k, { value: v, enumerable: false, writable: true, configurable: true }); return list; };

  /** Technician worklist: by stage, or for one order / patient. */
  const worklist = async ({ hospitalId, stage, orderNumber, patientRef, limit = 100, skip = 0 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 100), MAX_ROWS);
    const sk = Math.max(0, Number(skip) || 0);       // how many result heads to pass over (paging through every report)
    const STAGES = ["awaiting_approval", "approved", "generated", "published", "viewed", "confirmed"];
    // "approved_all" = every report whose manual approval has been recorded, whatever its later step (the screen's "Approved" tab).
    const APPROVED_ALL = ["approved", "generated", "published", "viewed", "confirmed"];
    if (stage !== undefined && stage !== "" && stage !== "all" && stage !== "approved_all" && !STAGES.includes(stage)) throw new LmError("LMS_BAD_QUERY", "Unknown report stage.", 400);
    const heads = [];
    let readFull = false;                                 // the "submitted" read returned a full block, so there may be more behind it
    let searchOrders = 0; let searchMore = false;         // searching: how many orders this page used, and whether more orders match
    if (orderNumber || patientRef) {
      // Searching pages through the matching ORDERS (a patient ID may be typed in part); each order brings all of its reports.
      const found = await orders.list({ hospitalId, orderNumber: orderNumber || undefined, patientRef: patientRef ? String(patientRef).toUpperCase() : undefined, limit: lim, skip: sk });
      searchOrders = found.length; searchMore = found.total !== undefined ? sk + found.length < found.total : false;
      for (const o of found) {
        const rows = await store.query("resultsByOrder", { startkey: [hospitalId, o._id], endkey: [hospitalId, o._id, {}], include_docs: true });
        for (const r of rows) if (r.doc) heads.push({ order: o, result: r.doc });
      }
    } else {
      // "submitted" is paged with `skip`; the (few) results being corrected are listed on the first block only.
      for (const status of sk > 0 ? ["submitted"] : ["submitted", "correcting"]) {
        const rows = await store.query("resultsByStatus", { startkey: [hospitalId, status, {}], endkey: [hospitalId, status], descending: true, include_docs: true, limit: lim, ...(status === "submitted" && sk > 0 ? { skip: sk } : {}) });
        if (status === "submitted" && rows.length >= lim) readFull = true;
        for (const r of rows) if (r.doc) heads.push({ result: r.doc, paged: status === "submitted" });
      }
    }
    const orderCache = new Map();
    const orderOf = async (id, preset) => {
      if (preset) return preset;
      if (!orderCache.has(id)) orderCache.set(id, await store.get(id));
      return orderCache.get(id);
    };
    const out = [];
    let scanned = 0;                                       // result heads read for this block (the next block skips this many more)
    for (const h of heads) {
      scanned += 1;
      const order = await orderOf(h.result.orderId, h.order);
      if (!order || order.hospitalId !== hospitalId) continue;
      const line = order.tests.find((t) => t.lineNo === h.result.lineNo);
      if (!line) continue;
      const report = await getReportHead(hospitalId, h.result.hmsTransactionId, h.result.lineNo);
      const r = row(order, line, h.result, report);
      if (r.stage === "no_result") continue;
      if (stage === "approved_all") { if (!APPROVED_ALL.includes(r.stage)) continue; }
      else if (stage && stage !== "all" && r.stage !== stage) continue;
      out.push(r);
      if (!(orderNumber || patientRef) && out.length >= lim) break;
    }
    // Paging facts for the screen. `scanned` counts only the paged ("submitted") heads, so the next block can pass over them.
    const searching = !!(orderNumber || patientRef);
    return pagingFacts(out, { scanned: searching ? searchOrders : heads.slice(0, scanned).filter((h) => h.paged).length, more: searching ? searchMore : (scanned < heads.length || readFull) });
  };

  /** How many reports exist in all (for the unfiltered "Approved" tab). */
  const worklistTotal = () => store.viewTotal("reportsByTime");

  // ---- approval ---------------------------------------------------------------------------------------------
  const assertOpen = (order) => { if (order.status === STATUS.CANCELLED) throw new LmError("LMS_ORDER_CANCELLED", "This order was cancelled in HMS. No report can be produced.", 409); };
  const entry = (action, order, lineNo, txId, detail) => ({ action, target: { type: "lms_report", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber }, detail });
  const log = (hospitalId, user, action, order, lineNo, txId, detail, key) => audit.record({ hospitalId, user, ...entry(action, order, lineNo, txId, detail), key });
  const meta = (hospitalId, user, kind, key, txId, lineNo, extra = {}) => ({ hospitalId, user, kind, key, resource: { type: "lms_report", id: `${txId}:${lineNo}` }, ...extra });

  const approve = async ({ hospitalId, user, txId, lineNo: raw, expectedVersion, note, pathologistCode }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      if (!result || result.currentVersion < 1) throw new LmError("LMS_NOT_SUBMITTED", "There is no submitted result to approve.", 409);
      if (result.status !== "submitted") throw new LmError("LMS_CORRECTION_OPEN", "A correction is open for this result. Submit or discard it first.", 409);
      if (Number(expectedVersion) !== result.currentVersion) throw new LmError("LMS_STALE_RESULT", "The result changed since you opened it. Reload it before approving.", 409);
      const text = note === undefined || note === null || note === "" ? "" : str(note, "note", { max: 300 });
      // The verifying Pathologist's name is OPTIONAL (unlike the sample's Technician, this is never required to proceed):
      // an admin-maintained name, like Technician, with no login account of its own.
      let pathologist = null;
      if (pathologistCode !== undefined && pathologistCode !== null && pathologistCode !== "") {
        if (!pathologists) throw new LmError("LMS_NOT_CONFIGURED", "Pathologists are not available.", 409);
        const code = normalizeCode(pathologistCode, "pathologistCode");
        const p = await pathologists.get(hospitalId, code);
        if (!p) throw bad("pathologistCode", `Pathologist ${code} does not exist.`);
        if (!p.active) throw bad("pathologistCode", `Pathologist ${code} is inactive.`);
        pathologist = { code: p.code, name: p.name };
      }
      const d = describe(order, result, report);
      if (d.stage !== "awaiting_approval") throw new LmError("LMS_ALREADY_APPROVED", "Manual approval was already recorded for this result version.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const approval = { resultVersion: result.currentVersion, at: nowIso, by, note: text, pathologist };
      const auditEntry = entry("report.approve", order, lineNo, txId, { resultVersion: result.currentVersion, note: text, pathologist });
      return recovery.run(meta(hospitalId, user, "report.approve", `report.approve:${txId}:${lineNo}:v${result.currentVersion}:${nowIso}`, txId, lineNo), async (op) => {
      await op.intent({ txId, lineNo, at: nowIso, resultVersion: result.currentVersion });     // ids, time and number only: the note is NOT journaled
      let saved;
      if (!report) {
        saved = await store.create({ ...head({ id: headId(txId, lineNo), type: "lms_report", hospitalId, nowIso, user }), orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: result.lineName,
          status: "approved", resultVersion: result.currentVersion, approval, currentReport: 0, reportCount: 0, history: [], revocations: [] });
      } else {
        const r = await store.update(headId(txId, lineNo), (x) => {
          if (x._rev !== report._rev) throw new LmError("LMS_CONFLICT", "The report changed. Reload it.", 409);
          if (x.status !== "revoked") x.history = [...(x.history || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, approval: x.approval, publishedAt: x.publishedAt || null, viewedAt: x.viewedAt || null, confirmedAt: x.confirmedAt || null, supersededAt: nowIso }];
          x.status = "approved"; x.resultVersion = result.currentVersion; x.approval = approval; x.currentReport = 0;
          x.generatedAt = x.generatedBy = x.publishedAt = x.publishedBy = x.viewedAt = x.viewedBy = x.confirmedAt = x.confirmedBy = null;
          return touch(x, { nowIso, user });
        }, { retries: 0 });
        saved = r.doc;
      }
      await op.commit();
      await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
      op.step("audit");
      return { report: row(order, order.tests.find((t) => t.lineNo === lineNo), result, saved) };
      });
    });
  };

  const revoke = async ({ hospitalId, user, txId, lineNo: raw, reason }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const text = str(reason, "reason", { min: 3, max: 300 });
      const d = describe(order, result, report);
      if (!d.canRevoke) throw new LmError("LMS_CANNOT_REVOKE", d.stage === "awaiting_approval" ? "There is no approval to revoke." : "A published report cannot be un-approved. Correct the result instead; the corrected version needs a new approval.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const auditEntry = entry("report.revoke", order, lineNo, txId, { resultVersion: report.resultVersion, reason: text, stage: report.status });
      return recovery.run(meta(hospitalId, user, "report.revoke", `report.revoke:${txId}:${lineNo}:v${report.resultVersion}:${nowIso}`, txId, lineNo), async (op) => {
      await op.intent({ txId, lineNo, at: nowIso, resultVersion: report.resultVersion });     // the reason text is NOT journaled
      const { doc } = await store.update(headId(txId, lineNo), (x) => {
        x.revocations = [...(x.revocations || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, at: nowIso, by, reason: text }];
        x.history = [...(x.history || []), { resultVersion: x.resultVersion, reportNo: x.currentReport, stage: x.status, approval: x.approval, revokedAt: nowIso }];
        x.status = "revoked"; x.currentReport = 0;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await op.commit();
      await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
      op.step("audit");
      return { report: row(order, line, result, doc) };
      });
    });
  };

  // ---- generation ---------------------------------------------------------------------------------------------
  const sectionsFor = async (hospitalId, resultVer) => {
    const tv = await tests.getVersion(hospitalId, resultVer.testCode, resultVer.testVersion);
    const tpl = tv && await templates.getVersion(hospitalId, tv.templateCode, tv.templateVersion);
    if (!tv || !tpl) throw new LmError("LMS_TEST_NOT_CONFIGURED", "The configuration this result was entered against is missing.", 409);
    // A result entered for selected attributes lists only those fields (pinned on the version), never the unordered rest of the template.
    const only = Array.isArray(resultVer.fieldCodes) ? resultVer.fieldCodes : null;
    const sections = only ? tpl.definition.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => only.includes(f.code)) })).filter((s) => s.fields.length) : tpl.definition.sections;
    return { tv, tpl, sections, fields: only ? fieldsOf({ sections }) : fieldsOf(tpl.definition) };
  };

  /** An unreferenced version document left by an interrupted generation that is still exactly right for the current approval. */
  const adoptableVersion = async (hospitalId, report, n) => {
    const v = await store.get(verId(report.hmsTransactionId, report.lineNo, n));
    if (!v || v.hospitalId !== hospitalId || v.type !== "lms_report_version") return { exists: false };
    const fits = v.resultVersion === report.resultVersion && v.approval && report.approval && v.approval.at === report.approval.at;
    if (!fits) return { exists: true, adoptable: false };
    try {
      const buffer = files.read(v.file.id);
      return { exists: true, adoptable: buffer.length === v.file.bytes && sha256(buffer) === v.file.sha256, version: v };
    } catch (e) {
      if (e instanceof LmError) return { exists: true, adoptable: false };      // file missing/unreadable: not adoptable, a new report is built
      throw e;
    }
  };

  const generate = async ({ hospitalId, user, txId, lineNo: raw, design: requestedDesign }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const d = describe(order, result, report);
      if (d.stage === "generated" || PUBLISHED.includes(d.stage)) throw new LmError("LMS_ALREADY_GENERATED", "The report for this approval was already generated.", 409);
      if (!d.canGenerate) throw new LmError("LMS_NOT_APPROVED", d.correctionOpen ? "A correction is open for this result." : "The report can be generated only after manual approval is recorded.", 409);
      const ver = await results.getVersion({ hospitalId, txId, lineNo, version: report.resultVersion });
      const { tv, sections } = await sectionsFor(hospitalId, ver);
      const sel = await orderSelection(hospitalId, txId);
      const design = resolveDesign(await settings.get(hospitalId), requestedDesign, sel && sel.design);
      const key = `report.generate:${txId}:${lineNo}:rv${report.resultVersion}:${report.approval.at}`;
      // A temporary failure before anything is written is repeated by the background job, but only while the same
      // approval of the same result version is still the current one (the handler re-checks that, and the approval itself).
      const replay = { txId, lineNo, resultVersion: report.resultVersion, approvalAt: report.approval.at, design };
      return recovery.run(meta(hospitalId, user, "report.generate", key, txId, lineNo, { replay }), async (op) => {
        // A previous attempt may have written the version document but not moved the head: finish that one instead of making a second report.
        let n = report.reportCount + 1;
        let adopted = null;
        for (;;) {
          const found = await adoptableVersion(hospitalId, report, n);
          if (!found.exists) break;
          if (found.adoptable && !adopted) { adopted = found.version; break; }
          n += 1;                                                         // a number taken by a stale/foreign version document is skipped, never overwritten
        }
        // INTENT before the PDF file and the version document are written (replay payload + the settled report number).
        await op.intent({ ...replay, reportNo: n });
        const nowIso = now().toISOString(); const by = actorOf(user);
        let doc; let pages; let unsupported; let fileInfo;
        let link = (report && report.publicLink) || null;                // the online link printed in the QR code (prefix + random number)
        if (adopted) {
          doc = adopted; n = adopted.reportNo; pages = adopted.pages; unsupported = adopted.unsupportedChars; fileInfo = adopted.file;
        } else {
          const cfg = await settings.get(hospitalId);
          const reportRef = ref(order, lineNo, n);
          link = await ensurePublicLink({ hospitalId, order, line, report, txId, lineNo });
          const pdf = buildReportPdf({
            settings: cfg, order: { orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName, orderedAt: order.orderedAt, patient: order.patient },
            basis: ver.patientBasis || {}, test: { name: tv.name || result.lineName, code: ver.testCode }, sections, fieldConfig: tv.fieldConfig || {}, version: ver, approval: report.approval, reportRef, generatedAt: nowIso,
            design, samples: await loadSamples(hospitalId, ver.sampleIds), qrUrl: link ? link.url : await qrLinkFor(hospitalId, txId, lineNo),
          });
          const file = files.put(pdf.buffer);
          doc = {
            ...head({ id: verId(txId, lineNo, n), type: "lms_report_version", hospitalId, nowIso, user }),
            orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: line.name,
            reportNo: n, reportRef, resultVersion: ver.version, testCode: ver.testCode, testVersion: ver.testVersion, templateVersion: ver.templateVersion,
            file: { id: file.id, sha256: file.sha256, bytes: file.bytes }, pages: pdf.pages, unsupportedChars: pdf.unsupported, design: pdf.design,
            generatedAt: nowIso, generatedBy: by, approval: report.approval, header: { hospitalName: cfg.hospitalName, labName: cfg.labName },
            ...(link ? { publicLink: link.url } : {}),
          };
          pages = pdf.pages; unsupported = pdf.unsupported; fileInfo = doc.file;
          try { await store.create(doc); } catch (e) {
            // COMPENSATION: the PDF written a moment ago is unreferenced unless the version document really exists with that file.
            let referenced = true;
            try { const ex = await store.get(verId(txId, lineNo, n)); referenced = !!(ex && ex.file && ex.file.id === file.id); } catch (e2) { referenced = true; }
            if (!referenced) { try { files.discard(file.id); } catch (e3) { /* an orphan file is harmless */ } }
            if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e;
            throw new LmError("LMS_CONFLICT", "A report with this number already exists. Reload the report.", 409);
          }
        }
        const auditEntry = entry("report.generate", order, lineNo, txId, { reportNo: n, resultVersion: doc.resultVersion, bytes: fileInfo.bytes, pages, sha256: fileInfo.sha256, design: doc.design || null });
        // The version document (with its file) is permanent. If moving the head fails, the background job finishes it.
        await op.commit();
        const { doc: saved } = await store.update(headId(txId, lineNo), (x) => {
          if (x._rev !== report._rev) throw new LmError("LMS_CONFLICT", "The report changed during generation. Reload it.", 409);
          x.status = "generated"; x.currentReport = n; x.reportCount = n; x.generatedAt = doc.generatedAt; x.generatedBy = doc.generatedBy;
          if (link && !x.publicLink) x.publicLink = link;
          return touch(x, { nowIso, user });
        }, { retries: 0 });
        // The online copy learns of the new PDF; it stays hidden there until this version is published.
        await notePublicLink(link, { reportNo: n, fileId: fileInfo.id, reportRef: doc.reportRef });
        await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
        op.step("audit");
        try { onGenerated(); } catch (e) { /* a backup trigger must never fail report generation */ }
        return { report: row(order, line, result, saved), file: { reportNo: n, bytes: fileInfo.bytes, pages }, warnings: unsupported ? [{ code: "UNSUPPORTED_CHARACTERS", message: `${unsupported} character(s) in the report cannot be shown in the PDF fonts and appear as "?". Check the patient and configuration text.` }] : [] };
      });
    });
  };

  /**
   * Preview / print copy in ANY active design, rendered on the fly from the stored result version (nothing is written, no
   * new report number, no clinical data touched). If manual approval is recorded for this result version the copy shows
   * it; otherwise it is clearly marked NOT APPROVED (preliminary) on every page.
   */
  const preview = async ({ hospitalId, user, txId, lineNo: raw, design: requestedDesign }) => {
    const lineNo = parseLine(raw);
    const { order, result, report } = await load(hospitalId, txId, lineNo);
    assertOpen(order);
    if (!result || result.currentVersion < 1) throw new LmError("LMS_NOT_SUBMITTED", "There is no submitted result to preview.", 409);
    const cfg = await settings.get(hospitalId);
    const sel = await orderSelection(hospitalId, txId);
    const design = resolveDesign(cfg, requestedDesign, sel && sel.design);
    const ver = await results.getVersion({ hospitalId, txId, lineNo, version: result.currentVersion });
    const { tv, sections } = await sectionsFor(hospitalId, ver);
    const d = describe(order, result, report);
    const approved = !!report && !d.outdated && report.status !== "revoked" && !!report.approval;
    const reportRef = approved && report.currentReport > 0 ? ref(order, lineNo, report.currentReport) : `PREVIEW-${String(order.hmsOrderNumber).replace(/[^A-Za-z0-9-]/g, "")}-${lineNo}`;
    const nowIso = now().toISOString();
    const pdf = buildReportPdf({
      settings: cfg, order: { orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName, orderedAt: order.orderedAt, patient: order.patient },
      basis: ver.patientBasis || {}, test: { name: tv.name || result.lineName, code: ver.testCode }, sections, fieldConfig: tv.fieldConfig || {}, version: ver,
      approval: approved ? report.approval : null, reportRef, generatedAt: nowIso, design, samples: await loadSamples(hospitalId, ver.sampleIds),
      // a printed copy of an approved report opens it too: its online link if it has one
      qrUrl: approved ? ((report.publicLink && report.publicLink.url) || await qrLinkFor(hospitalId, txId, lineNo)) : "",
    });
    await log(hospitalId, user, "report.preview", order, lineNo, txId, { design, approved, resultVersion: ver.version });
    return { buffer: pdf.buffer, filename: `${reportRef}-${design}.pdf`, design, approved, pages: pdf.pages };
  };

  const publish = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOpen(order);
      const d = describe(order, result, report);
      if (PUBLISHED.includes(d.stage)) throw new LmError("LMS_ALREADY_PUBLISHED", "This report is already published to reception.", 409);
      if (!d.canPublish) throw new LmError("LMS_NOT_GENERATED", "Generate the report before publishing it.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const auditEntry = entry("report.publish", order, lineNo, txId, { reportNo: report.currentReport, resultVersion: report.resultVersion });
      const replay = { txId, lineNo, reportNo: report.currentReport, resultVersion: report.resultVersion };
      const published = await recovery.run(meta(hospitalId, user, "report.publish", `report.publish:${txId}:${lineNo}:n${report.currentReport}`, txId, lineNo, { replay }), async (op) => {
        await op.intent({ ...replay, at: nowIso });
        const { doc } = await store.update(headId(txId, lineNo), (x) => {
          if (x._rev !== report._rev) throw new LmError("LMS_CONFLICT", "The report changed. Reload it.", 409);
          x.status = "published"; x.publishedAt = nowIso; x.publishedBy = by;
          return touch(x, { nowIso, user });
        }, { retries: 0 });
        await op.commit();
        await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
        op.step("audit");
        return { report: row(order, line, result, doc) };
      });
      // The online copy may now show this version (the one the printed QR code opens).
      if (report.publicLink) {
        try {
          const v = await store.get(verId(txId, lineNo, report.currentReport));
          if (v && v.file) await notePublicLink(report.publicLink, { released: true, releasedReportNo: report.currentReport, releasedFileId: v.file.id, releasedReportRef: v.reportRef, releasedAt: nowIso });
        } catch (e) { /* best effort */ }
      }
      // Hand the published report to the patient portal outbox (background; a problem there never undoes the publication).
      if (onPublished) { try { Promise.resolve(onPublished({ hospitalId, txId, lineNo })).catch(() => {}); } catch (e) { /* best effort */ } }
      return published;
    });
  };

  // ---- the patient portal (e-mail delivery of the published report) ----
  /** What the portal needs to know about the CURRENT report of one test line. `user` (optional) enforces the creating-account rule of reception. */
  const portalInfo = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    const { order, line, result, report } = await load(hospitalId, txId, lineNo);
    if (user) assertOwner(user, order);
    const d = describe(order, result, report);
    if (!report || !PUBLISHED.includes(d.stage) || !report.currentReport) throw new LmError("LMS_NOT_PUBLISHED", "Only a published report can be sent to the patient.", 409);
    const v = await store.get(verId(txId, lineNo, report.currentReport));
    if (!v || v.hospitalId !== hospitalId) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404);
    return { reportId: v.reportRef, reportNo: v.reportRef, title: line.name, patient: { name: (order.patient && order.patient.name) || "", patientRef: (order.patient && order.patient.patientRef) || "", email: (order.patient && order.patient.email) || "" }, file: { id: v.file.id }, portal: report.reportPortal || null, orderNumber: order.hmsOrderNumber };
  };
  /** Merge delivery facts into the report document (`reportPortal`); a conflicting write is re-read and retried. */
  const setPortal = async ({ txId, lineNo: raw, patch }) => {
    const lineNo = parseLine(raw);
    const { doc } = await store.update(headId(txId, lineNo), (x) => { x.reportPortal = { ...(x.reportPortal || {}), ...patch }; return x; }, { retries: 6 });
    return doc.reportPortal;
  };

  // ---- the PDF file ---------------------------------------------------------------------------------------------
  const readFile = async (hospitalId, txId, lineNo, reportNo) => {
    const v = await store.get(verId(txId, lineNo, reportNo));
    if (!v || v.hospitalId !== hospitalId) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404);
    const buffer = files.read(v.file.id);
    if (buffer.length !== v.file.bytes || sha256(buffer) !== v.file.sha256) throw new LmError("LMS_FILE_CORRUPT", "The stored report file failed its integrity check. Ask the Administrator to restore it from backup.", 500);
    return { buffer, version: v, filename: `${v.reportRef}.pdf` };
  };

  /** Technician preview/download: the current report, or an older one by number. */
  const downloadForLab = async ({ hospitalId, user, txId, lineNo: raw, reportNo }) => {
    const { order, result, report } = await load(hospitalId, txId, raw);
    if (!report || report.reportCount < 1) throw new LmError("LMS_NOT_GENERATED", "No report has been generated yet.", 404);
    const n = reportNo === undefined || reportNo === "" ? report.currentReport || report.reportCount : Number(reportNo);
    if (!Number.isInteger(n) || n < 1 || n > report.reportCount) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404);
    const out = await readFile(hospitalId, txId, parseLine(raw), n);
    await log(hospitalId, user, "report.download", order, parseLine(raw), txId, { reportNo: n, audience: "laboratory", outdated: describe(order, result, report).outdated });
    return out;
  };

  /** Reception: only a published, CURRENT report. The first download marks it viewed. */
  const downloadForReception = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, result, report } = await load(hospitalId, txId, lineNo);
      assertOwner(user, order);
      const d = describe(order, result, report);
      if (!report || !PUBLISHED.includes(d.stage)) {
        // Not released yet: a submitted result is still viewable by reception as the PRELIMINARY copy (clearly stamped NOT APPROVED
        // unless a manual approval is recorded). Nothing is stored and no report number is used.
        if (d.stage === "no_result" || order.status === STATUS.CANCELLED) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404);
        return preview({ hospitalId, user, txId, lineNo });
      }
      const out = await readFile(hospitalId, txId, lineNo, report.currentReport);
      const nowIso = now().toISOString(); const by = actorOf(user);
      if (report.status === "published") {
        const auditEntry = entry("report.view", order, lineNo, txId, { reportNo: report.currentReport });
        await recovery.run(meta(hospitalId, user, "report.view", `report.view:${txId}:${lineNo}:n${report.currentReport}`, txId, lineNo), async (op) => {
          await op.intent({ txId, lineNo, reportNo: report.currentReport, at: nowIso });
          await store.update(headId(txId, lineNo), (x) => { if (x.status === "published") { x.status = "viewed"; x.viewedAt = nowIso; x.viewedBy = by; touch(x, { nowIso, user }); } return x; }, { retries: 2 });
          await op.commit();
          await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
          op.step("audit");
        });
      }
      await log(hospitalId, user, "report.download", order, lineNo, txId, { reportNo: report.currentReport, audience: "reception" });
      return out;
    });
  };

  // ---- the PATIENT's link (QR code on the receipt) ------------------------------------------------------------------
  const PATIENT = { _id: "patient-link", name: "Patient (report link)", staffRole: "patient" };

  /** Ready only when EVERY test of the order has a released, current report and no correction is open. Reads only. */
  const releaseState = async (hospitalId, txId) => {
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order || order.status === STATUS.CANCELLED || !order.tests.length) return { ready: false };
    const lines = [];
    for (const line of order.tests) {
      const result = await getResultHead(hospitalId, txId, line.lineNo);
      const report = await getReportHead(hospitalId, txId, line.lineNo);
      if (!result || !report || result.status !== "submitted") return { ready: false };
      const d = describe(order, result, report);
      if (d.outdated || !PUBLISHED.includes(d.stage) || !report.currentReport) return { ready: false };
      lines.push({ lineNo: line.lineNo, reportNo: report.currentReport });
    }
    return { ready: true, order, lines };
  };

  /**
   * The order's released report(s) as ONE PDF: the stored file itself for a single test, the stored pages joined for
   * several. Never a preview or an unapproved copy, and it does not mark the report "viewed" (that is the reception
   * desk's hand-over). The caller has already checked the link and the payment.
   */
  const releasedBundle = async ({ hospitalId, txId, record = true }) => {
    const before = await releaseState(hospitalId, txId);
    if (!before.ready) return { ready: false };
    const parts = [];
    for (const l of before.lines) parts.push(await readFile(hospitalId, txId, l.lineNo, l.reportNo));     // integrity checked
    // A correction or cancellation recorded while the files were being read: nothing is handed out.
    const after = await releaseState(hospitalId, txId);
    if (!after.ready || JSON.stringify(after.lines) !== JSON.stringify(before.lines)) return { ready: false };
    const orderNo = String(before.order.hmsOrderNumber || "").replace(/[^A-Za-z0-9-]/g, "");
    const out = parts.length === 1
      ? { buffer: parts[0].buffer, filename: parts[0].filename }
      : { buffer: mergePdfs(parts.map((p) => p.buffer), { title: `Laboratory reports ${orderNo}` }).buffer, filename: `Lab-Reports-${orderNo || "order"}.pdf` };
    if (record) for (const l of before.lines) await log(hospitalId, PATIENT, "report.download", before.order, l.lineNo, txId, { reportNo: l.reportNo, audience: "patient" });
    return { ready: true, ...out, count: parts.length };
  };

  /**
   * ONE released report of the order (the QR code printed on that report): its current stored file, so a corrected report
   * always gives the correction. The same rules as the bundle: only a published, not outdated report of an open order.
   */
  const releasedReport = async ({ hospitalId, txId, lineNo, record = true }) => {
    const stateOf = async () => {
      const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
      if (!order || order.status === STATUS.CANCELLED || !order.tests.some((l) => l.lineNo === lineNo)) return null;
      const result = await getResultHead(hospitalId, txId, lineNo);
      const report = await getReportHead(hospitalId, txId, lineNo);
      if (!result || !report || result.status !== "submitted") return null;
      const d = describe(order, result, report);
      if (d.outdated || !PUBLISHED.includes(d.stage) || !report.currentReport) return null;
      return { order, reportNo: report.currentReport };
    };
    const before = await stateOf();
    if (!before) return { ready: false };
    const part = await readFile(hospitalId, txId, lineNo, before.reportNo);           // integrity checked
    const after = await stateOf();
    if (!after || after.reportNo !== before.reportNo) return { ready: false };
    if (record) await log(hospitalId, PATIENT, "report.download", before.order, lineNo, txId, { reportNo: before.reportNo, audience: "patient", via: "report-qr" });
    return { ready: true, buffer: part.buffer, filename: part.filename, count: 1 };
  };

  const confirm = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line, result, report } = await load(hospitalId, txId, lineNo);
      assertOwner(user, order);
      const d = describe(order, result, report);
      if (!report || !PUBLISHED.includes(d.stage)) throw new LmError("LMS_NOT_FOUND", d.outdated ? "This report was replaced by a correction." : "Report not found.", 404);
      if (d.stage === "confirmed") return { report: receptionRow(order, line, result, report) };    // idempotent
      if (d.stage !== "viewed") throw new LmError("LMS_NOT_VIEWED", "Open the report before confirming receipt.", 409);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const auditEntry = entry("report.confirm", order, lineNo, txId, { reportNo: report.currentReport });
      return recovery.run(meta(hospitalId, user, "report.confirm", `report.confirm:${txId}:${lineNo}:n${report.currentReport}`, txId, lineNo), async (op) => {
      await op.intent({ txId, lineNo, reportNo: report.currentReport, at: nowIso });
      const { doc } = await store.update(headId(txId, lineNo), (x) => {
        if (x.status !== "viewed") throw new LmError("LMS_CONFLICT", "The report changed. Reload it.", 409);
        x.status = "confirmed"; x.confirmedAt = nowIso; x.confirmedBy = by;
        return touch(x, { nowIso, user });
      }, { retries: 0 });
      await op.commit();
      await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
      op.step("audit");
      return { report: receptionRow(order, line, result, doc) };
      });
    });
  };

  // ---- background recovery (called only by the recovery sweep) -------------------------------------------------
  const asActor = (a) => a || null;
  /** A repeated, state-guarded action: a refusal because the state has moved on means "nothing left to do", not an error. */
  const replayed = async (fn) => {
    try { await fn(); return { outcome: "completed" }; } catch (e) {
      // A revision conflict is retried later; a corrupt stored file cannot be fixed automatically (it is reported as unresolved).
      if (e instanceof LmError && e.code === "LMS_CONFLICT") throw new LmError("LMS_TEMPORARY", "The report changed while it was being repeated.", 409);
      if (e instanceof LmError && e.code === "LMS_FILE_CORRUPT") throw e;
      if (e instanceof LmError && !isTemporary(e)) return { outcome: "compensated", note: `not repeated: ${e.code}` };
      throw e;
    }
  };

  /** Generation: finish an interrupted one (adopting the version document already written) or repeat it after a temporary failure. */
  const recoverGeneration = async ({ op }) => {
    const cp = op.checkpoint || {};
    const report = await getReportHead(op.hospitalId, cp.txId, cp.lineNo);
    if (!report) return { outcome: "compensated", note: "report record not found" };
    if (cp.reportNo && report.currentReport >= cp.reportNo && ["generated", ...PUBLISHED].includes(report.status)) return { outcome: "completed" };
    if (report.status !== "approved" || report.resultVersion !== cp.resultVersion || !report.approval || report.approval.at !== cp.approvalAt) {
      return { outcome: "compensated", note: "the approval changed; the earlier attempt is superseded (any written version stays in the history)" };
    }
    return replayed(() => generate({ hospitalId: op.hospitalId, user: asActor(op.actor), txId: cp.txId, lineNo: cp.lineNo, design: cp.design }));
  };

  const recoverPublish = async ({ op }) => {
    const cp = op.checkpoint || {};
    const report = await getReportHead(op.hospitalId, cp.txId, cp.lineNo);
    if (!report) return { outcome: "compensated", note: "report record not found" };
    if (PUBLISHED.includes(report.status) && report.currentReport === cp.reportNo) return { outcome: "completed" };
    if (report.status !== "generated" || report.currentReport !== cp.reportNo || report.resultVersion !== cp.resultVersion) return { outcome: "compensated", note: "the report changed; publication is not repeated" };
    return replayed(() => publish({ hospitalId: op.hospitalId, user: asActor(op.actor), txId: cp.txId, lineNo: cp.lineNo }));
  };

  /** A timestamp field of the head or of its superseded history (a correction resets the head's fields). */
  const stampOf = (head, field, at) => [head, ...(head.history || [])].find((x) => x && x[field] === at) || null;
  const approvalAt = (head, at) => [head.approval, ...(head.history || []).map((x) => x.approval)].find((a) => a && a.at === at) || null;
  const revocationAt = (head, at) => (head.revocations || []).find((r) => r.at === at) || null;

  /**
   * Approve / revoke / view / confirm are single-record HUMAN actions: they are NEVER repeated. After a stop, the stored
   * report decides: the recorded event time is there -> the action happened (only its audit entry is repaired); it is
   * not there -> it never happened (nothing to undo).
   */
  const recoverMarker = async ({ op }) => {
    const cp = op.checkpoint || {};
    const head = await getReportHead(op.hospitalId, cp.txId, cp.lineNo);
    if (!head) return { outcome: "compensated", note: "report record not found" };
    const found = op.kind === "report.approve" ? approvalAt(head, cp.at)
      : op.kind === "report.revoke" ? revocationAt(head, cp.at)
        : stampOf(head, op.kind === "report.view" ? "viewedAt" : "confirmedAt", cp.at);
    return found ? { outcome: "completed" } : { outcome: "compensated", note: "the action was never written" };
  };

  /** The audit entry rebuilt from the STORED report / version (never from the journal), with the original event time. */
  const auditFor = async ({ op }) => {
    const cp = op.checkpoint || {};
    const head = await getReportHead(op.hospitalId, cp.txId, cp.lineNo);
    if (!head) return null;
    const target = { type: "lms_report", id: `${cp.txId}:${cp.lineNo}`, ref: head.hmsOrderNumber };
    switch (op.kind) {
      case "report.approve": { const a = approvalAt(head, cp.at); return a && { action: "report.approve", target, at: a.at, detail: { resultVersion: a.resultVersion, note: a.note, pathologist: a.pathologist || null } }; }
      case "report.revoke": { const r = revocationAt(head, cp.at); return r && { action: "report.revoke", target, at: r.at, detail: { resultVersion: r.resultVersion, reason: r.reason, stage: r.stage } }; }
      case "report.generate": {
        const v = await store.get(verId(cp.txId, cp.lineNo, cp.reportNo));
        return v && v.hospitalId === op.hospitalId ? { action: "report.generate", target, at: v.generatedAt, detail: { reportNo: v.reportNo, resultVersion: v.resultVersion, bytes: v.file.bytes, pages: v.pages, sha256: v.file.sha256 } } : null;
      }
      case "report.publish": return head.publishedAt && PUBLISHED.includes(head.status) ? { action: "report.publish", target, at: head.publishedAt, detail: { reportNo: cp.reportNo, resultVersion: cp.resultVersion } } : null;
      case "report.view": { const x = stampOf(head, "viewedAt", cp.at); return x && { action: "report.view", target, at: cp.at, detail: { reportNo: cp.reportNo } }; }
      case "report.confirm": { const x = stampOf(head, "confirmedAt", cp.at); return x && { action: "report.confirm", target, at: cp.at, detail: { reportNo: cp.reportNo } }; }
      default: return null;
    }
  };

  // ---- reception view: nothing but the report ---------------------------------------------------------------
  const receptionRow = (order, line, result, report) => {
    const d = describe(order, result, report);
    return {
      transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, orderedBy: creatorOf(order),
      patient: order.patient ? { name: order.patient.name, patientRef: order.patient.patientRef } : null,
      lineNo: line.lineNo, testName: line.name, reportNo: report.currentReport,
      stage: d.outdated ? "superseded" : d.stage, canDownload: !d.outdated && PUBLISHED.includes(d.stage),
      publishedAt: report.publishedAt || null, viewedAt: report.viewedAt || null, confirmedAt: report.confirmedAt || null,
    };
  };

  const deskList = async ({ hospitalId, user, orderNumber, patientRef, stage, limit = 100 }) => {
    const mine = scopeOf(user);
    const lim = Math.min(Math.max(1, Number(limit) || 100), MAX_ROWS);
    if (stage !== undefined && stage !== "" && !["published", "viewed", "confirmed", "pending"].includes(stage)) throw new LmError("LMS_BAD_QUERY", "Unknown report stage.", 400);
    let heads = [];
    if (orderNumber || patientRef || mine) {
      const found = await orders.list({ hospitalId, orderNumber: orderNumber || undefined, patientRef: patientRef ? String(patientRef).toUpperCase() : undefined, orderedBy: mine, limit: mine && !orderNumber && !patientRef ? MAX_ROWS : 50 });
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
      if (!order || order.hospitalId !== hospitalId || !ownsOrder(user, order)) continue;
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

  // ---- reception: search of ALL report lines (status only for unfinished ones, PDF only for released ones) ----------------
  const DESK_STATUSES = ["pending", "processing", "pending_approval", "approved", "delivered", "cancelled"];
  const DESK_LABELS = { pending: "Pending", processing: "Processing", pending_approval: "Pending Approval", approved: "Approved", delivered: "Delivered", cancelled: "Cancelled" };
  /**
   * What reception is told about one test line, from the real workflow only. Pending = no sample submitted yet; Processing =
   * sample submitted, results being entered; Pending Approval = results entered, manual approval not recorded or the approved
   * report not yet released; Approved = released by the laboratory (viewable / downloadable); Delivered = receipt confirmed.
   */
  const deskStatusOf = (order, line, result, report) => {
    if (order.status === STATUS.CANCELLED) return { key: "cancelled", approval: "Not approved", canDownload: false, final: false, source: null };
    const d = describe(order, result, report);
    if (d.stage !== "no_result") {
      // A submitted result is visible to reception at once. Only a recorded manual approval makes it Approved / Final; before that
      // the PDF is the preliminary copy that is stamped NOT APPROVED on every page.
      if (PUBLISHED.includes(d.stage)) return { key: d.stage === "confirmed" ? "delivered" : "approved", approval: "Approved", canDownload: true, final: true, source: "report" };
      const recorded = !!report && !d.outdated && report.status !== "revoked" && !!report.approval;
      if (recorded) return { key: "approved", approval: "Approved", canDownload: true, final: true, source: "copy" };
      return { key: "pending_approval", approval: d.outdated ? "Replaced by a correction, awaiting new approval" : "Awaiting approval", canDownload: true, final: false, source: "copy" };
    }
    const submitted = ["collected", "received", "processing", "completed"].includes(line.lineStatus);
    return { key: submitted || (result && result.status === "draft") ? "processing" : "pending", approval: "Not approved", canDownload: false, final: false, source: null };
  };

  /** The attributes ordered on a test line ([{code,name}], never a price); null for a whole-test line. */
  const attributesOf = (line) => (Array.isArray(line.attributes) && line.attributes.length ? line.attributes.map((a) => ({ code: a.code, name: a.name })) : null);

  const deskSearch = async ({ hospitalId, user, orderNumber, patientRef, patientName, token, test, from, to, status, referredBy, referralType, limit = 100, skip = 0, q }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 100), MAX_ROWS);       // how many ORDERS one page reads (each brings all its test lines)
    const sk = Math.max(0, Number(skip) || 0);
    // Referral filters: a kind (internal / external / self / none = no referral recorded) and/or text that appears in the doctor name, hospital name or referral ID.
    const refType = referralType ? String(referralType).trim().toLowerCase() : "";
    if (refType && refType !== "all" && ![...REFERRAL_TYPES, "none"].includes(refType)) throw new LmError("LMS_BAD_QUERY", "Unknown referral type.", 400);
    const refQ = referredBy ? String(referredBy).trim().toLowerCase() : "";
    if (status !== undefined && status !== "" && status !== "all" && !DESK_STATUSES.includes(status)) throw new LmError("LMS_BAD_QUERY", "Unknown report status.", 400);
    const fromMs = from ? Date.parse(from) : null; const toMs = to ? Date.parse(to) + 86400000 : null;   // `to` is a whole day, inclusive
    if ((from && Number.isNaN(fromMs)) || (to && Number.isNaN(toMs))) throw new LmError("LMS_BAD_QUERY", "Invalid date.", 400);
    // `q` is the one search box: an order number, a token, or a patient ID (or its part). Digits alone may be an order number OR a token.
    const qv = q ? String(q).trim().slice(0, 60) : "";
    let found;
    if (qv) {
      const scope = scopeOf(user);
      if (/^\d+$/.test(qv)) {
        const [byOrder, byTok] = await Promise.all([orders.list({ hospitalId, orderNumber: qv, orderedBy: scope, limit: 200 }), orders.byToken({ hospitalId, token: qv, by: scope })]);
        const merged = new Map(); for (const o of [...byOrder, ...byTok]) merged.set(o._id, o);
        const all = [...merged.values()].sort((a, b) => String(b.orderedAt || "").localeCompare(String(a.orderedAt || "")));
        found = all.slice(sk, sk + lim); found.total = all.length;
      } else if (/^(?:[TB]-?)?\d+(?:-\d{4})?$/i.test(qv)) found = await orders.list({ hospitalId, orderNumber: qv, orderedBy: scope, limit: lim, skip: sk });
      else found = await orders.list({ hospitalId, patientRef: qv.toUpperCase(), orderedBy: scope, limit: lim, skip: sk });
    } else found = await orders.list({ hospitalId, orderNumber: orderNumber || undefined, patientRef: patientRef ? String(patientRef).toUpperCase() : undefined, orderedBy: scopeOf(user), limit: lim, skip: sk });
    const [testRows, cats] = await Promise.all([tests.list(hospitalId), categories ? categories.list(hospitalId) : []]);
    const byHms = new Map(testRows.map((t) => [t.hmsTestId, t]));
    const catMap = new Map(cats.map((c) => [c.code, c]));
    const cfg = await settings.get(hospitalId);
    const designName = new Map(describeDesigns().map((x) => [x.id, x.name]));
    const nameQ = patientName ? String(patientName).trim().toLowerCase() : ""; const testQ = test ? String(test).trim().toLowerCase() : "";
    const out = [];
    for (const order of found) {
      if (order.hospitalId !== hospitalId || !ownsOrder(user, order)) continue;
      const orderedMs = Date.parse(order.orderedAt || "") || 0;
      if (fromMs !== null && orderedMs < fromMs) continue;
      if (toMs !== null && orderedMs >= toMs) continue;
      if (nameQ && !String((order.patient && order.patient.name) || "").toLowerCase().includes(nameQ)) continue;
      if (token && String(order.hmsTokenNumber) !== String(token).trim()) continue;
      if (refType || refQ) {
        const ref = referralOf(order);
        if (refType && refType !== "all" && (refType === "none" ? ref !== null : !ref || ref.type !== refType)) continue;
        if (refQ && !(ref && [ref.doctorName, ref.hospitalName, ref.referralId].some((x) => x && x.toLowerCase().includes(refQ)))) continue;
      }
      for (const line of order.tests) {
        if (testQ && !String(line.name).toLowerCase().includes(testQ)) continue;
        const result = await getResultHead(hospitalId, order.hmsTransactionId, line.lineNo);
        const report = await getReportHead(hospitalId, order.hmsTransactionId, line.lineNo);
        const st = deskStatusOf(order, line, result, report);
        if (status && status !== "all" && st.key !== status) continue;
        const def = line.hmsTestId ? byHms.get(line.hmsTestId) : testRows.find((t) => t.hmsTestName === line.name || t.name === line.name);
        const chain = []; let cur = def && def.categoryCode ? catMap.get(def.categoryCode) : null; const seen = new Set();
        while (cur && !seen.has(cur.code)) { seen.add(cur.code); chain.unshift(cur); cur = cur.parentCode ? catMap.get(cur.parentCode) : null; }
        const samples = await loadSamples(hospitalId, line.sampleIds);
        const collected = samples.map((s) => s.collectedAt).filter(Boolean).sort()[0] || null;
        let design = null; let reportDate = null;
        if (st.source === "report") {
          const v = await store.get(verId(order.hmsTransactionId, line.lineNo, report.currentReport));
          design = v && v.hospitalId === hospitalId ? v.design || cfg.defaultDesign : null;
          reportDate = report.publishedAt || null;
        } else if (st.source === "copy") {
          // Not released yet: the copy is drawn in the design chosen for the order (or the hospital default), never a stored change.
          const sel = await orderSelection(hospitalId, order.hmsTransactionId);
          design = resolveDesign(cfg, undefined, sel && sel.design);
          reportDate = (result && result.submittedAt) || null;
        }
        out.push({
          transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, orderedAt: order.orderedAt, orderedBy: creatorOf(order), referredBy: referralOf(order),
          patient: order.patient ? { name: order.patient.name, patientRef: order.patient.patientRef } : null,
          lineNo: line.lineNo, testName: line.name, group: chain[0] ? chain[0].name : "", subgroup: chain.length > 1 ? chain.slice(1).map((c) => c.name).join(" > ") : "",
          attributes: attributesOf(line),
          collectedAt: collected, reportDate, status: st.key, statusLabel: DESK_LABELS[st.key], approvalStatus: st.approval,
          canDownload: st.canDownload, final: st.final, source: st.source, reportNo: st.source === "report" ? report.currentReport : 0,
          design, designName: design ? designName.get(design) || design : null,
          viewedAt: st.source === "report" ? report.viewedAt || null : null, confirmedAt: st.source === "report" ? report.confirmedAt || null : null,
          stage: st.source === "report" ? describe(order, result, report).stage : null,
          portal: st.source === "report" && report.reportPortal ? report.reportPortal : null,
        });
      }
    }
    // Paging facts: `scanned` = orders this page read (the next page skips them), `total` = all orders when nothing narrows the list.
    const more = found.total !== undefined ? sk + found.length < found.total : found.more !== undefined ? found.more : found.length >= lim;
    const narrowed = !!(qv || orderNumber || patientRef || nameQ || testQ || token || status || fromMs !== null || toMs !== null || refType || refQ);
    const scope = scopeOf(user);
    const total = narrowed ? undefined
      : scope ? (typeof orders.totalFor === "function" ? await Promise.resolve(orders.totalFor(hospitalId, scope)).catch(() => undefined) : undefined)
        : typeof orders.total === "function" ? await Promise.resolve(orders.total()).catch(() => undefined) : undefined;
    return pagingFacts(out, { scanned: found.length, more, total });
  };

  // ---- administrator view: everything about one report, without changing anything -------------------------------------------
  /**
   * The Administrator's read-only view of one test line: patient and order, the ordered attributes, the real workflow status and the
   * entered results with their units, reference ranges and flags (from the stored result version, exactly as a report shows them).
   * No price is returned. Reading changes nothing (no "viewed" stamp).
   */
  const adminDetail = async ({ hospitalId, txId, lineNo: raw }) => {
    const { order, line, lineNo, result, report } = await load(hospitalId, txId, raw);
    const st = deskStatusOf(order, line, result, report);
    const d = describe(order, result, report);
    let entered = null;
    if (result && result.currentVersion > 0) {
      const ver = await results.getVersion({ hospitalId, txId, lineNo, version: result.currentVersion });
      const { tv, sections } = await sectionsFor(hospitalId, ver);
      const approved = !!report && !d.outdated && report.status !== "revoked" && !!report.approval;
      const model = buildReportModel({
        order: { orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName, orderedAt: order.orderedAt, patient: order.patient },
        basis: ver.patientBasis || {}, test: { name: tv.name || result.lineName }, sections, fieldConfig: tv.fieldConfig || {}, version: ver,
        approval: approved ? report.approval : null, reportRef: "", generatedAt: now().toISOString(),
      });
      entered = {
        version: ver.version, submittedAt: ver.submittedAt, submittedBy: ver.submittedBy ? ver.submittedBy.name || "" : "", basis: ver.patientBasis || {},
        flagged: model.flagged, critical: model.critical,
        rows: model.rows.map((r) => (r.section ? { section: r.section } : { label: r.cells[0], value: r.cells[1], unit: r.cells[2], range: r.cells[3], flag: r.cells[4], severity: r.flag })),
      };
    }
    const cats = categories ? await categories.list(hospitalId) : [];
    const def = line.hmsTestId ? (await tests.list(hospitalId)).find((t) => t.hmsTestId === line.hmsTestId) : null;
    const chain = []; const byCode = new Map(cats.map((c) => [c.code, c])); const seen = new Set();
    for (let cur = def && def.categoryCode ? byCode.get(def.categoryCode) : null; cur && !seen.has(cur.code); cur = cur.parentCode ? byCode.get(cur.parentCode) : null) { seen.add(cur.code); chain.unshift(cur); }
    return {
      order: { transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskName: order.deskName || null, orderedAt: order.orderedAt, orderedBy: creatorOf(order), referredBy: referralOf(order), orderStatus: order.status, patient: order.patient || null },
      line: { lineNo: line.lineNo, testName: line.name, group: chain[0] ? chain[0].name : "", subgroup: chain.length > 1 ? chain.slice(1).map((c) => c.name).join(" > ") : "", attributes: attributesOf(line) },
      status: { key: st.key, label: DESK_LABELS[st.key], approval: st.approval, final: st.final, canDownload: st.canDownload, stage: d.stage },
      approval: report && !d.outdated && report.status !== "revoked" ? report.approval || null : null,
      publishedAt: report && !d.outdated ? report.publishedAt || null : null,
      portal: report && !d.outdated && report.reportPortal ? report.reportPortal : null, confirmedAt: report && !d.outdated ? report.confirmedAt || null : null,
      reportNo: report && !d.outdated ? report.currentReport || 0 : 0,
      result: entered,
    };
  };

  /**
   * Administrator PDF. The released report is returned as stored; before release the on-the-fly copy (stamped NOT APPROVED unless a manual
   * approval is recorded). It never marks the report "viewed": that marker belongs to the reception desk's hand-over.
   */
  const downloadForAdmin = async ({ hospitalId, user, txId, lineNo: raw }) => {
    const lineNo = parseLine(raw);
    const { order, result, report } = await load(hospitalId, txId, lineNo);
    const d = describe(order, result, report);
    if (d.stage === "no_result" || order.status === STATUS.CANCELLED) throw new LmError("LMS_NOT_FOUND", "Report not found.", 404);
    if (report && report.reportCount > 0 && !d.outdated && ["generated", ...PUBLISHED].includes(d.stage)) {
      const out = await readFile(hospitalId, txId, lineNo, report.currentReport);
      await log(hospitalId, user, "report.download", order, lineNo, txId, { reportNo: report.currentReport, audience: "administrator" });
      return out;
    }
    return preview({ hospitalId, user, txId, lineNo });
  };

  return { releasedBundle, releasedReport, adminDetail, downloadForAdmin, deskSearch, getReport, designs, orderDesign, setOrderDesign, sample, preview, worklist, worklistTotal, approve, revoke, generate, publish, portalInfo, setPortal, downloadForLab, downloadForReception, confirm, deskList, headId, verId, describe, recoverGeneration, recoverPublish, recoverMarker, auditFor };
};

module.exports = { createReportService, PUBLISHED };
