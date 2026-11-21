/**
 * @module LM/Results
 *
 * Result entry and validation (Phase 4). A result belongs to ONE test line of ONE order:
 *
 *   head      `lms:result:<txId>:<lineNo>`            status, pointer to the latest version, the working draft
 *   versions  `lms:resultver:<txId>:<lineNo>:<n>`     IMMUTABLE once written (the store refuses to update them)
 *
 *   none --save--> draft --submit--> submitted            (Phase 4 ends here; approval, PDF and delivery are Phase 5)
 *   submitted --start correction (reason)--> correcting --submit--> submitted (version n+1)
 *
 * Rules (decided by the Super Admin):
 *  - results can be entered only after ALL required samples of the test line are received;
 *  - drafts may be incomplete; submission validates everything; configured hard limits block submission;
 *    reference-range deviations are WARNINGS (neutral wording, never a diagnosis);
 *  - a submitted result is read-only: the only way to change it is a correction with a reason, which creates the
 *    next version; every earlier version and the audit history are preserved;
 *  - a draft pins the test version (and so the template version) current when it was created, and a correction
 *    keeps the ORIGINAL pins, so versions stay comparable and an edit of the test never changes an open result;
 *  - drafts are saved manually (no autosave) with an optimistic-concurrency token (`expectedRev`).
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, bad, head, touch } = require("../config/common");
const { fieldsOf } = require("../config/templates");
const { orderIdFor, STATUS } = require("../orders/orderService");
const { evaluate, structuralProblems, normalize } = require("./validator");
const { NOOP } = require("../recovery/recoveryService");

const READY_STATUSES = ["received", "processing", "completed"];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DESK_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const TOKEN_RE = /^[A-Za-z0-9-]{1,20}$/;

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A template definition reduced to the given field codes (sections left without fields are dropped). */
const onlyFields = (definition, codes) => ({ ...definition, sections: definition.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => codes.includes(f.code)) })).filter((s) => s.fields.length) });

const createResultService = ({ store, audit, orders, tests, templates, samples, attributes = null, recovery = NOOP, now = () => new Date() }) => {
  const headId = (txId, lineNo) => `lms:result:${txId}:${lineNo}`;
  const verId = (txId, lineNo, n) => `lms:resultver:${txId}:${lineNo}:${n}`;
  const actorOf = (user) => ({ id: (user && user._id) || "", name: String((user && (user.name || user.username)) || "").slice(0, 100) });

  // One change at a time per result line (single server process).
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

  const loadOrderLine = async (hospitalId, txId, lineNoRaw) => {
    const lineNo = parseLine(lineNoRaw);
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    const line = order.tests.find((t) => t.lineNo === lineNo);
    if (!line) throw new LmError("LMS_NOT_FOUND", "That test is not part of this order.", 404);
    return { order, line, lineNo };
  };

  const patientBasis = (order) => ({ age: order.patient && order.patient.age !== undefined ? order.patient.age : null, gender: (order.patient && order.patient.gender) || "" });

  /** May a result be entered now? Every required sample of the line must be received (or further along). */
  const readiness = async (hospitalId, order, line) => {
    const list = await samples.listForOrder(hospitalId, order._id);
    const r = await tests.resolveForLine(hospitalId, line);
    const c = samples.computeLine(line, list, r && r.test.active ? r : null);
    const ready = READY_STATUSES.includes(c.lineStatus);
    const reason = ready ? null
      : c.lineStatus === "awaiting_sample" ? "No sample has been registered for this test yet."
        : c.lineStatus === "partial_samples" ? "Not every required sample type has been collected yet."
          : "Every required sample must be received before a result can be entered.";
    return { ready, lineStatus: c.lineStatus, reason, sampleIds: c.sampleIds };
  };

  /** The configuration a result is entered against: pinned by an existing head, else the test's current version. */
  const pinned = async (hospitalId, headDoc, line) => {
    let testCode; let testVersion;
    if (headDoc) { testCode = headDoc.testCode; testVersion = headDoc.testVersion; }
    else {
      const r = await tests.resolveForLine(hospitalId, line);
      if (!r || !r.test.active) throw new LmError("LMS_TEST_NOT_CONFIGURED", `"${line.name}" is not configured in the laboratory yet. Ask the Administrator to configure and activate it.`, 409, { lineNo: line.lineNo });
      testCode = r.test.code; testVersion = r.test.version;
    }
    const tv = await tests.getVersion(hospitalId, testCode, testVersion);
    if (!tv || !tv.templateCode || !tv.templateVersion) throw new LmError("LMS_TEST_NOT_CONFIGURED", `"${line.name}" has no complete configuration (version ${testVersion}).`, 409, { lineNo: line.lineNo });
    const tpl = await templates.getVersion(hospitalId, tv.templateCode, tv.templateVersion);
    if (!tpl) throw new LmError("LMS_TEST_NOT_CONFIGURED", `The result template of "${line.name}" is missing.`, 409);
    let definition = tpl.definition; let fields = fieldsOf(definition); let fieldConfig = tv.fieldConfig || {};
    // Attribute-priced line: ONLY the fields of the ordered attributes. The choice is pinned on the result head at the first
    // save, so a later change to an attribute never changes an open result. A legacy line (no attributes) keeps the whole template.
    let fieldCodes = null;
    if (headDoc) fieldCodes = Array.isArray(headDoc.fieldCodes) ? headDoc.fieldCodes : null;
    else if (line.attributes && line.attributes.length) {
      fieldCodes = attributes ? await attributes.fieldCodesFor(hospitalId, testCode, line.attributes.map((a) => a.code), fields.map((f) => f.code)) : null;
      if (!fieldCodes || !fieldCodes.length) throw new LmError("LMS_TEST_NOT_CONFIGURED", `The attributes ordered for "${line.name}" have no result fields mapped yet. Ask the Administrator to map them.`, 409, { lineNo: line.lineNo });
    }
    if (fieldCodes) {
      definition = onlyFields(definition, fieldCodes); fields = fieldsOf(definition);
      fieldConfig = Object.fromEntries(Object.entries(fieldConfig).filter(([k]) => fieldCodes.includes(k)));
    }
    return { testCode, testVersion, name: tv.name, templateCode: tv.templateCode, templateVersion: tv.templateVersion, definition, fieldConfig, fields, fieldCodes };
  };

  const headView = (h) => (h ? {
    status: h.status, currentVersion: h.currentVersion, rev: h._rev, draft: h.draft || null, correction: h.correction || null,
    submittedAt: h.submittedAt || null, submittedBy: h.submittedBy || null, testVersion: h.testVersion, templateVersion: h.templateVersion,
  } : null);

  const listVersions = async (hospitalId, txId, lineNo, h) => {
    const out = [];
    for (let n = 1; h && n <= h.currentVersion; n += 1) {
      const v = await store.get(verId(txId, lineNo, n));
      if (v && v.hospitalId === hospitalId) out.push({ version: v.version, submittedAt: v.submittedAt, submittedBy: v.submittedBy, reason: v.reason, previousVersion: v.previousVersion, changedFields: (v.changes || []).length, warnings: (v.warnings || []).length });
    }
    return out;
  };

  const getHead = async (hospitalId, txId, lineNo) => {
    const h = await store.get(headId(txId, lineNo));
    return h && h.hospitalId === hospitalId && h.type === "lms_result" ? h : null;
  };

  // ---- reading ----------------------------------------------------------------------------------------
  /** Everything the result screen needs for one test line. */
  const getResult = async ({ hospitalId, txId, lineNo: lineRaw }) => {
    const { order, line, lineNo } = await loadOrderLine(hospitalId, txId, lineRaw);
    const h = await getHead(hospitalId, txId, lineNo);
    const ready = await readiness(hospitalId, order, line);
    let form = null; let configProblem = null;
    try { form = await pinned(hospitalId, h, line); } catch (e) { if (e instanceof LmError && e.code === "LMS_TEST_NOT_CONFIGURED") configProblem = e.message; else throw e; }
    const cancelled = order.status === STATUS.CANCELLED;
    return {
      order: { transactionId: order.hmsTransactionId, orderNumber: order.hmsOrderNumber, token: order.hmsTokenNumber, deskId: order.deskId || order.opdId || "default", deskName: order.deskName || null, status: order.status, orderedAt: order.orderedAt, reviewRequired: order.reviewRequired || null, patient: order.patient },
      line: { lineNo: line.lineNo, name: line.name, lineStatus: line.lineStatus || "awaiting_sample", attributes: line.attributes || null },
      patientBasis: patientBasis(order), readiness: ready, cancelled, configProblem,
      test: form ? { code: form.testCode, name: form.name, version: form.testVersion, templateCode: form.templateCode, templateVersion: form.templateVersion } : null,
      definition: form ? form.definition : null, fieldConfig: form ? form.fieldConfig : null,
      result: headView(h), versions: await listVersions(hospitalId, txId, lineNo, h),
      canStart: !cancelled && ready.ready && !!form && !h,
    };
  };

  const getVersion = async ({ hospitalId, txId, lineNo: lineRaw, version }) => {
    const lineNo = parseLine(lineRaw);
    const n = Number(version);
    if (!Number.isInteger(n) || n < 1) throw new LmError("LMS_BAD_ID", "Invalid version.", 400);
    const v = await store.get(verId(txId, lineNo, n));
    if (!v || v.hospitalId !== hospitalId) throw new LmError("LMS_NOT_FOUND", "Result version not found.", 404);
    return v;
  };

  /** Validate without saving: what the screen shows live. */
  const check = async ({ hospitalId, txId, lineNo: lineRaw, values }) => {
    const { order, line } = await loadOrderLine(hospitalId, txId, lineRaw);
    const h = await getHead(hospitalId, txId, line.lineNo);
    const form = await pinned(hospitalId, h, line);
    const sp = structuralProblems(form.fields, values);
    if (sp.length) throw new LmError("LMS_VALIDATION", sp[0].message, 400, { field: sp[0].fieldCode, problems: sp });
    const r = evaluate({ fields: form.fields, fieldConfig: form.fieldConfig, values, patient: patientBasis(order) });
    return { errors: r.errors, warnings: r.warnings, notices: r.notices, evaluations: r.evaluations, canSubmit: r.errors.length === 0 };
  };

  // ---- drafts -----------------------------------------------------------------------------------------
  const assertOpen = (order) => { if (order.status === STATUS.CANCELLED) throw new LmError("LMS_ORDER_CANCELLED", "This order was cancelled in HMS. No result can be entered.", 409); };

  const changedCodes = (a, b) => { const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]); return [...keys].filter((k) => !sameJson((a || {})[k], (b || {})[k])).sort(); };

  const saveDraft = async ({ hospitalId, user, txId, lineNo: lineRaw, values, expectedRev, correction = false }) => {
    const lineNo = parseLine(lineRaw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line } = await loadOrderLine(hospitalId, txId, lineNo);
      assertOpen(order);
      const h = await getHead(hospitalId, txId, lineNo);
      if (correction) {
        if (!h || h.status !== "correcting") throw new LmError("LMS_NO_CORRECTION", "No correction is open for this result. Start a correction first.", 409);
      } else if (h && h.status === "submitted") {
        throw new LmError("LMS_RESULT_LOCKED", "This result is submitted and read-only. Start a correction to change it.", 409);
      } else if (h && h.status === "correcting") {
        throw new LmError("LMS_RESULT_LOCKED", "A correction is open for this result. Continue it as a correction.", 409);
      }
      const form = await pinned(hospitalId, h, line);                    // a configuration problem is reported before a sample problem
      if (!correction) {
        const ready = await readiness(hospitalId, order, line);
        if (!ready.ready) throw new LmError("LMS_SAMPLES_NOT_RECEIVED", ready.reason, 409);
      }
      const sp = structuralProblems(form.fields, values);
      if (sp.length) throw new LmError("LMS_VALIDATION", sp[0].message, 400, { field: sp[0].fieldCode, problems: sp });
      const ev = evaluate({ fields: form.fields, fieldConfig: form.fieldConfig, values, patient: patientBasis(order) });
      const nowIso = now().toISOString();
      const by = actorOf(user);
      let saved; let before = {};
      if (!h) {
        const doc = {
          ...head({ id: headId(txId, lineNo), type: "lms_result", hospitalId, nowIso, user }),
          orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: line.name,
          testCode: form.testCode, testVersion: form.testVersion, templateCode: form.templateCode, templateVersion: form.templateVersion,
          ...(form.fieldCodes ? { fieldCodes: form.fieldCodes, attributeCodes: (line.attributes || []).map((a) => a.code) } : {}),
          status: "draft", currentVersion: 0, draft: { values: ev.values, savedAt: nowIso, savedBy: by, basedOnVersion: null }, correction: null,
        };
        try { saved = await store.create(doc); } catch (e) { if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_STALE_DRAFT", "This result was just started by someone else. Reload it.", 409); throw e; }
      } else {
        if (!expectedRev || expectedRev !== h._rev) throw new LmError("LMS_STALE_DRAFT", "The draft was changed since you opened it. Reload it before saving.", 409);
        before = (h.draft && h.draft.values) || {};
        const r = await store.update(headId(txId, lineNo), (d) => {
          if (d._rev !== expectedRev) throw new LmError("LMS_STALE_DRAFT", "The draft was changed since you opened it. Reload it before saving.", 409);
          d.draft = { ...(d.draft || {}), values: ev.values, savedAt: nowIso, savedBy: by };
          return touch(d, { nowIso, user });
        }, { retries: 0 });
        saved = r.doc;
      }
      const changed = changedCodes(before, ev.values);
      if (changed.length || !h) await audit.record({ hospitalId, user, action: correction ? "result.correction.draft" : "result.draft", target: { type: "lms_result", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber }, detail: { fields: changed } });
      return { result: headView(saved), errors: ev.errors, warnings: ev.warnings, notices: ev.notices, evaluations: ev.evaluations, canSubmit: ev.errors.length === 0 };
    });
  };

  // ---- submission (first version and corrections) -------------------------------------------------------------
  const finish = async ({ hospitalId, user, txId, lineNo: lineRaw, expectedRev, correction }) => {
    const lineNo = parseLine(lineRaw);
    return withLock(headId(txId, lineNo), async () => {
      const { order, line } = await loadOrderLine(hospitalId, txId, lineNo);
      assertOpen(order);
      const h = await getHead(hospitalId, txId, lineNo);
      if (!h) throw new LmError("LMS_NO_DRAFT", "There is no draft to submit. Save a draft first.", 409);
      if (h.status === "submitted") throw new LmError("LMS_ALREADY_SUBMITTED", "This result was already submitted.", 409);
      if (correction ? h.status !== "correcting" : h.status !== "draft") throw new LmError("LMS_RESULT_LOCKED", correction ? "No correction is open for this result." : "A correction is open: submit it as a correction.", 409);
      if (!expectedRev || expectedRev !== h._rev) throw new LmError("LMS_STALE_DRAFT", "The draft was changed since you opened it. Reload it before submitting.", 409);
      if (!correction) {
        const ready = await readiness(hospitalId, order, line);
        if (!ready.ready) throw new LmError("LMS_SAMPLES_NOT_RECEIVED", ready.reason, 409);
      }
      const form = await pinned(hospitalId, h, line);
      const values = (h.draft && h.draft.values) || {};
      const ev = evaluate({ fields: form.fields, fieldConfig: form.fieldConfig, values, patient: patientBasis(order) });
      if (ev.errors.length) throw new LmError("LMS_RESULT_INVALID", `The result cannot be submitted: ${ev.errors.length} problem${ev.errors.length === 1 ? "" : "s"} to fix.`, 422, { errors: ev.errors, warnings: ev.warnings });

      const n = h.currentVersion + 1;
      let changes = null; let previous = null;
      if (correction) {
        previous = await store.get(verId(txId, lineNo, h.currentVersion));
        if (!previous) throw new LmError("LMS_NOT_FOUND", "The result version being corrected is missing.", 500);
        const labels = new Map(form.fields.map((f) => [f.code, (form.fieldConfig[f.code] && form.fieldConfig[f.code].label) || f.label || f.code]));
        changes = changedCodes(previous.values, ev.values).map((c) => ({ fieldCode: c, label: labels.get(c) || c, from: previous.values[c] === undefined ? null : previous.values[c], to: ev.values[c] === undefined ? null : ev.values[c] }));
        if (!changes.length) throw new LmError("LMS_NO_CHANGES", "The correction does not change any value.", 409);
      }
      const nowIso = now().toISOString();
      const by = actorOf(user);
      const ver = {
        ...head({ id: verId(txId, lineNo, n), type: "lms_result_version", hospitalId, nowIso, user }),
        orderId: order._id, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber, lineNo, lineName: line.name,
        testCode: h.testCode, testVersion: h.testVersion, templateCode: h.templateCode, templateVersion: h.templateVersion,
        ...(Array.isArray(h.fieldCodes) ? { fieldCodes: h.fieldCodes, attributeCodes: h.attributeCodes || [] } : {}),
        version: n, values: ev.values, warnings: ev.warnings, notices: ev.notices, evaluations: ev.evaluations,
        patientBasis: patientBasis(order), sampleIds: (await readiness(hospitalId, order, line)).sampleIds,
        submittedAt: nowIso, submittedBy: by, reason: correction ? h.correction.reason : null, previousVersion: correction ? h.currentVersion : null, changes,
      };
      const auditEntry = { action: correction ? "result.correction.submit" : "result.submit", target: { type: "lms_result", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber },
        detail: { version: n, fields: Object.keys(ev.values).length, warnings: ev.warnings.length, reason: correction ? h.correction.reason : null, changed: correction ? changes.map((c) => c.fieldCode) : null } };
      // INTENT first (ids and numbers only: no values, no reason text). The version document is permanent history; from
      // the moment it exists a failure is rolled FORWARD by the background recovery (head pointer, audit entry) and a
      // submitted result is never deleted or reverted.
      return recovery.run({ hospitalId, kind: "result.submit", key: `result.submit:${txId}:${lineNo}:v${n}`, resource: { type: "lms_result", id: `${txId}:${lineNo}` }, user }, async (op) => {
        await op.intent({ txId, lineNo, version: n, correction: !!correction });
        try { await store.create(ver); } catch (e) {
          if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e;
          // A previous attempt wrote the version but not the head: finish it only if it is the very same submission.
          const existing = await store.get(verId(txId, lineNo, n));
          if (!(existing && sameJson(existing.values, ev.values) && existing.submittedBy.id === by.id)) throw new LmError("LMS_CONFLICT", "A different version was already written. Reload the result.", 409);
        }
        await op.commit();
        const { doc } = await store.update(headId(txId, lineNo), (d) => {
          if (d._rev !== expectedRev || d.currentVersion !== n - 1) throw new LmError("LMS_STALE_DRAFT", "The result was changed during submission. Reload it.", 409);
          return markSubmitted(d, n, nowIso, by, user);
        }, { retries: 0 });
        await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
        op.step("audit");
        return { result: headView(doc), version: ver, warnings: ev.warnings, notices: ev.notices };
      });
    });
  };

  const markSubmitted = (d, n, nowIso, by, user) => {
    d.status = "submitted"; d.currentVersion = n; d.draft = null; d.correction = null; d.submittedAt = nowIso; d.submittedBy = by;
    return touch(d, { nowIso, user });
  };

  /**
   * Background recovery: a version document was written but the head did not move (or the audit entry is missing).
   * Rolls forward ONLY when the head still holds exactly the draft that was submitted; if the draft changed since, the
   * orphan version is kept as history and the operation is reported as unresolved.
   */
  const recoverSubmission = async ({ op }) => {
    const cp = op.checkpoint || {};
    const { txId, lineNo, version: n } = cp;
    return withLock(headId(txId, lineNo), async () => {
      const ver = await store.get(verId(txId, lineNo, n));
      if (!ver || ver.hospitalId !== op.hospitalId) return { outcome: "compensated", note: "version was never written; nothing to finish" };
      const h = await getHead(op.hospitalId, txId, lineNo);
      if (!h) return { outcome: "unresolved", note: "result head is missing" };
      if (h.currentVersion >= n) return { outcome: "completed" };                                      // the head had moved after all
      const open = cp.correction ? "correcting" : "draft";
      // Re-check the order NOW: nothing may be completed for an order cancelled in HMS. The version and the draft stay exactly as they are.
      const order = await orders.get({ hospitalId: op.hospitalId, orderId: orderIdFor(txId) });
      if (!order) return { outcome: "unresolved", note: "the order was not found; the written version is kept in the history" };
      if (order.status === STATUS.CANCELLED) return { outcome: "unresolved", note: "the order was cancelled in HMS; the submission was not completed (version and draft kept as they are)" };
      if (h.currentVersion === n - 1 && h.status === open && sameJson(h.draft && h.draft.values, ver.values)) {
        await store.update(headId(txId, lineNo), (d) => {
          if (d.currentVersion >= n) return null;
          if (d.currentVersion !== n - 1 || d.status !== open || !sameJson(d.draft && d.draft.values, ver.values)) throw new LmError("LMS_CONFLICT", "The result changed during recovery.", 409);
          return markSubmitted(d, n, ver.submittedAt, ver.submittedBy, { _id: ver.submittedBy.id, name: ver.submittedBy.name });
        }, { retries: 3 });
        return { outcome: "completed" };
      }
      return { outcome: "unresolved", note: "the draft changed after the submission failed; the written version is kept in the history" };
    });
  };

  /** The audit entry rebuilt from the STORED version document (never from the journal). Null if no such version. */
  const auditFor = async ({ op }) => {
    const cp = op.checkpoint || {};
    const ver = await store.get(verId(cp.txId, cp.lineNo, cp.version));
    if (!ver || ver.hospitalId !== op.hospitalId) return null;
    return {
      action: cp.correction ? "result.correction.submit" : "result.submit", at: ver.submittedAt,
      target: { type: "lms_result", id: `${cp.txId}:${cp.lineNo}`, ref: ver.hmsOrderNumber },
      detail: { version: ver.version, fields: Object.keys(ver.values || {}).length, warnings: (ver.warnings || []).length, reason: cp.correction ? ver.reason : null, changed: cp.correction ? (ver.changes || []).map((c) => c.fieldCode) : null },
    };
  };

  const submit = (a) => finish({ ...a, correction: false });
  const submitCorrection = (a) => finish({ ...a, correction: true });

  // ---- corrections ------------------------------------------------------------------------------------
  const startCorrection = async ({ hospitalId, user, txId, lineNo: lineRaw, reason, expectedRev }) => {
    const lineNo = parseLine(lineRaw);
    return withLock(headId(txId, lineNo), async () => {
      const { order } = await loadOrderLine(hospitalId, txId, lineNo);
      assertOpen(order);
      const text = str(reason, "reason", { min: 3, max: 300 });
      const h = await getHead(hospitalId, txId, lineNo);
      if (!h || h.status !== "submitted") throw new LmError("LMS_NOT_SUBMITTED", "Only a submitted result can be corrected.", 409);
      if (!expectedRev || expectedRev !== h._rev) throw new LmError("LMS_STALE_DRAFT", "The result was changed since you opened it. Reload it.", 409);
      const latest = await store.get(verId(txId, lineNo, h.currentVersion));
      if (!latest) throw new LmError("LMS_NOT_FOUND", "The latest result version is missing.", 500);
      const nowIso = now().toISOString(); const by = actorOf(user);
      const { doc } = await store.update(headId(txId, lineNo), (d) => {
        if (d._rev !== expectedRev) throw new LmError("LMS_STALE_DRAFT", "The result was changed since you opened it. Reload it.", 409);
        d.status = "correcting";
        d.draft = { values: JSON.parse(JSON.stringify(latest.values)), savedAt: nowIso, savedBy: by, basedOnVersion: h.currentVersion };
        d.correction = { reason: text, startedAt: nowIso, startedBy: by };
        return touch(d, { nowIso, user });
      }, { retries: 0 });
      await audit.record({ hospitalId, user, action: "result.correction.start", target: { type: "lms_result", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber }, detail: { version: h.currentVersion, reason: text } });
      return { result: headView(doc) };
    });
  };

  /** Abandon an open correction: the submitted result stays exactly as it was. */
  const discardCorrection = async ({ hospitalId, user, txId, lineNo: lineRaw, expectedRev }) => {
    const lineNo = parseLine(lineRaw);
    return withLock(headId(txId, lineNo), async () => {
      const { order } = await loadOrderLine(hospitalId, txId, lineNo);
      const h = await getHead(hospitalId, txId, lineNo);
      if (!h || h.status !== "correcting") throw new LmError("LMS_NO_CORRECTION", "No correction is open for this result.", 409);
      if (!expectedRev || expectedRev !== h._rev) throw new LmError("LMS_STALE_DRAFT", "The result was changed since you opened it. Reload it.", 409);
      const nowIso = now().toISOString();
      const { doc } = await store.update(headId(txId, lineNo), (d) => { d.status = "submitted"; d.draft = null; d.correction = null; return touch(d, { nowIso, user }); }, { retries: 0 });
      await audit.record({ hospitalId, user, action: "result.correction.discard", target: { type: "lms_result", id: `${txId}:${lineNo}`, ref: order.hmsOrderNumber }, detail: { version: h.currentVersion, reason: h.correction && h.correction.reason } });
      return { result: headView(doc) };
    });
  };

  // ---- search ---------------------------------------------------------------------------------------------
  const resultsOfOrders = async (hospitalId, orderDocs) => {
    const out = new Map();
    for (const o of orderDocs) {
      const rows = await store.query("resultsByOrder", { startkey: [hospitalId, o._id], endkey: [hospitalId, o._id, {}], include_docs: true });
      out.set(o._id, new Map(rows.map((r) => r.doc).filter(Boolean).map((d) => [d.lineNo, d])));
    }
    return out;
  };

  const summarize = (orderDocs, heads) => orderDocs.map((o) => ({
    transactionId: o.hmsTransactionId, orderNumber: o.hmsOrderNumber, token: o.hmsTokenNumber, deskId: o.deskId || o.opdId || "default", deskName: o.deskName || null,
    orderedAt: o.orderedAt, status: o.status, reviewRequired: o.reviewRequired || null, patient: o.patient,
    lines: o.tests.map((l) => {
      const h = (heads.get(o._id) || new Map()).get(l.lineNo);
      const lineStatus = l.lineStatus || "awaiting_sample";
      return { lineNo: l.lineNo, name: l.name, lineStatus, ready: READY_STATUSES.includes(lineStatus), resultStatus: h ? h.status : "none", currentVersion: h ? h.currentVersion : 0 };
    }),
  }));

  /**
   * Find orders by HMS order number, by patient ID, or by TOKEN. A token is a monthly serial per desk, so the token
   * search needs all three of token number, desk and month/year (UTC month of the visit); anything less is refused.
   */
  const search = async ({ hospitalId, orderNumber, patientRef, token, desk, month, limit = 50 }) => {
    const modes = [orderNumber, patientRef, token].filter((x) => x !== undefined && x !== null && `${x}`.trim() !== "");
    const has = (x) => x !== undefined && x !== null && `${x}`.trim() !== "";
    if (!has(token) && (has(desk) || has(month)) && !has(orderNumber) && !has(patientRef)) throw new LmError("LMS_TOKEN_SEARCH", "A token search needs the token number, the desk and the month.", 400, { missing: ["token"] });
    if (modes.length === 0) throw new LmError("LMS_BAD_QUERY", "Search by order number, patient ID, or token (with desk and month).", 400);
    if (modes.length > 1) throw new LmError("LMS_BAD_QUERY", "Search by one thing at a time: order number, patient ID, or token.", 400);
    const lim = Math.min(Math.max(1, Number(limit) || 50), 100);
    let found;
    if (has(token)) {
      const missing = [];
      if (!has(desk)) missing.push("desk"); if (!has(month)) missing.push("month");
      if (missing.length) throw new LmError("LMS_TOKEN_SEARCH", `A token search needs the token number, the desk and the month. Missing: ${missing.join(" and ")}.`, 400, { missing });
      const t = String(token).trim(); const d = String(desk).trim(); const m = String(month).trim();
      if (!TOKEN_RE.test(t)) throw bad("token", "The token number may contain only letters, digits and dashes.");
      if (!DESK_RE.test(d)) throw bad("desk", "Invalid desk.");
      if (!MONTH_RE.test(m)) throw bad("month", "The month must look like 2026-11 (year-month).");
      const rows = await store.query("ordersByToken", { key: [hospitalId, d, m, t], include_docs: true, limit: lim });
      found = rows.map((r) => r.doc).filter(Boolean);
    } else if (has(orderNumber)) {
      found = await orders.list({ hospitalId, orderNumber: String(orderNumber).trim().slice(0, 60), limit: lim });
    } else {
      const p = String(patientRef).trim().toUpperCase().slice(0, 60);
      found = await orders.list({ hospitalId, patientRef: p, limit: lim });
    }
    return summarize(found, await resultsOfOrders(hospitalId, found));
  };

  /**
   * Work that is READY for result entry, without typing a search: orders (newest first, among the latest 200) that have a sample, each with
   * only the tests whose samples are received (or further) and whose result is not yet submitted (none / draft / correction in progress).
   * Same row shape as `search`, so the screen shows both the same way. Read-only.
   */
  const waiting = async ({ hospitalId, limit = 100 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 100), 100);
    const recent = await orders.list({ hospitalId, limit: 200 });
    const candidates = recent.filter((o) => o.hospitalId === hospitalId && o.status === "in_progress");
    const rows = summarize(candidates, await resultsOfOrders(hospitalId, candidates));
    const out = [];
    for (const row of rows) {
      const lines = row.lines.filter((l) => l.ready && ["none", "draft", "correcting"].includes(l.resultStatus));
      if (lines.length) out.push({ ...row, lines });
      if (out.length >= lim) break;
    }
    return out;
  };

  /** Desks that have orders (for the token search), with how many orders each. */
  const desks = async ({ hospitalId }) => {
    const rows = await store.query("ordersByDesk", { startkey: [hospitalId], endkey: [hospitalId, {}], group_level: 3 });
    const map = new Map();
    for (const r of rows) {
      const [, deskId, name] = r.key;
      const cur = map.get(deskId) || { deskId, name: "", orders: 0 };
      cur.orders += r.value; if (name && !cur.name) cur.name = name;
      map.set(deskId, cur);
    }
    return [...map.values()].sort((a, b) => a.deskId.localeCompare(b.deskId)).map((d) => ({ deskId: d.deskId, name: d.name || (d.deskId === "default" ? "Default (no desk)" : d.deskId), orders: d.orders }));
  };

  return { getResult, getVersion, check, saveDraft, submit, startCorrection, discardCorrection, submitCorrection, search, waiting, desks, readiness, normalize, headId, verId, recoverSubmission, auditFor };
};

module.exports = { createResultService, READY_STATUSES, MONTH_RE };
