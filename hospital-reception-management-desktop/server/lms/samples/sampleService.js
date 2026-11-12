/**
 * @module LMS/Samples
 *
 * Sample registration and tracking. A sample `lms:sample:<ID>` is linked to ONE order (never several) and to one or
 * more of that order's test lines, so one tube can serve several tests. Collection and receipt are SEPARATE steps:
 *
 *   collected -> received -> processing -> completed          (the normal path, each step by the technician)
 *   collected | received | processing -> rejected             (with a reason; its lines go back to "awaiting sample")
 *
 * A replacement for a rejected sample is registered with `replacesSampleId` and keeps the link both ways. A rejected
 * sample may have several replacements, each covering part of its tests (a test is replaced once).
 *
 * ID format `L-YYMMDD-NNNN` (per-day sequence from a counter document, retried on conflict; the deterministic
 * document id makes a duplicate impossible). The ID is also the Code 128 barcode value.
 *
 * Every test line shows a status derived from its samples. The first sample moves the order to `in_progress`,
 * which switches on the Phase 2 rule that later HMS changes are FLAGGED for review instead of applied silently.
 * Walk-in orders (no registered patient) cannot be sampled: the patient must be registered in HMS first.
 * Registration needs a configured, active test (so the sample type can be validated).
 */
const { LmsError } = require("../common/errors");
const { normalizeCode, str, int, bad, head, touch } = require("../config/common");
const { orderIdFor, STATUS } = require("../orders/orderService");

const SAMPLE_ID_RE = /^L-\d{6}-\d{4,}$/;
const STATUS_RANK = { collected: 1, received: 2, processing: 3, completed: 4 };
const RANK_NAME = ["", "collected", "received", "processing", "completed"];
const TRANSITIONS = { receive: ["collected", "received"], start: ["received", "processing"], complete: ["processing", "completed"] };
const REJECTABLE = ["collected", "received", "processing"];
const MAX_LINES = 50;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const two = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${two(d.getFullYear() % 100)}${two(d.getMonth() + 1)}${two(d.getDate())}`;

const createSampleService = ({ store, audit, orders, tests, sampleTypes, reasons, labelConfig, now = () => new Date() }) => {
  const idFor = (sampleId) => `lms:sample:${sampleId}`;

  // One registration at a time per order (single server process): two parallel registrations cannot both claim a line.
  const locks = new Map();
  const withLock = async (key, fn) => {
    const prev = locks.get(key) || Promise.resolve();
    let release;
    const gate = new Promise((r) => { release = r; });
    const tail = prev.then(() => gate);
    locks.set(key, tail);
    await prev;
    try { return await fn(); } finally { release(); if (locks.get(key) === tail) locks.delete(key); }
  };

  const actorOf = (user) => ({ id: (user && user._id) || "", name: String((user && (user.name || user.username)) || "").slice(0, 100) });

  const listForOrder = async (hospitalId, orderId) => {
    const rows = await store.query("samplesByOrder", { startkey: [hospitalId, orderId], endkey: [hospitalId, orderId, {}], include_docs: true });
    return rows.map((r) => r.doc).filter(Boolean);
  };

  /** Next number of the day. Increments are retried on conflict, so every caller gets a different number. */
  const nextSequence = async (hospitalId, key) => {
    const id = `lms:seq:sample:${key}`;
    const nowIso = now().toISOString();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if (!(await store.get(id))) {
        try { await store.create({ _id: id, type: "lms_seq", schemaVersion: 1, hospitalId, lmsCreatedAt: nowIso, lmsUpdatedAt: nowIso, n: 0 }); } catch (e) { if (!(e instanceof LmsError && e.code === "LMS_DUPLICATE")) throw e; }
      }
      let n = 0;
      await store.update(id, (d) => { d.n += 1; n = d.n; d.lmsUpdatedAt = now().toISOString(); return d; }, { retries: 50 });
      return n;
    }
    throw new LmsError("LMS_SEQUENCE", "Could not allocate a sample number.", 500);
  };

  // ---- line status ------------------------------------------------------------------------------------
  const computeLine = (line, samples, resolution) => {
    const covering = samples.filter((s) => s.status !== "rejected" && s.lineNos.includes(line.lineNo));
    // A rejected sample still "owes" this test a recollection unless a replacement already covers the test.
    const replacedLines = (rej) => new Set(samples.filter((x) => x.replacesSampleId === rej.sampleId).flatMap((x) => x.lineNos));
    const released = samples.filter((s) => s.status === "rejected" && s.lineNos.includes(line.lineNo) && !replacedLines(s).has(line.lineNo));
    const required = resolution ? resolution.test.sampleRequirements.map((r) => r.sampleTypeCode) : null;
    const missing = required ? required.filter((t) => !covering.some((s) => s.sampleTypeCode === t)) : (covering.length ? [] : ["?"]);
    let lineStatus;
    if (!covering.length) lineStatus = "awaiting_sample";
    else if (missing.length) lineStatus = "partial_samples";
    else lineStatus = RANK_NAME[Math.min(...covering.map((s) => STATUS_RANK[s.status]))];
    return { lineStatus, sampleIds: covering.map((s) => s.sampleId), needsRecollection: released.length > 0 && missing.length > 0 };
  };

  /** Recompute every line's status (and the order's) from its samples. Safe to call at any time. */
  const refreshOrder = async (hospitalId, orderId) => {
    await store.update(orderId, async (order) => {
      if (order.hospitalId !== hospitalId) return null;
      const samples = await listForOrder(hospitalId, orderId);
      let changed = false;
      for (const line of order.tests) {
        const resolution = await tests.resolveForLine(hospitalId, line);
        const c = computeLine(line, samples, resolution);
        if (line.lineStatus !== c.lineStatus || JSON.stringify(line.sampleIds || []) !== JSON.stringify(c.sampleIds) || !!line.needsRecollection !== c.needsRecollection) {
          line.lineStatus = c.lineStatus; line.sampleIds = c.sampleIds; line.needsRecollection = c.needsRecollection; changed = true;
        }
      }
      if (samples.length && order.status === STATUS.RECEIVED) { order.status = STATUS.IN_PROGRESS; changed = true; }
      if (!changed) return null;
      order.lmsUpdatedAt = now().toISOString();
      return order;
    }, { retries: 20 });
  };

  // ---- registration -----------------------------------------------------------------------------------
  const register = async ({ hospitalId, user, txId, body }) => withLock(orderIdFor(txId), async () => {
    const orderId = orderIdFor(txId);
    const order = await orders.get({ hospitalId, orderId });
    if (!order) throw new LmsError("LMS_NOT_FOUND", "Order not found.", 404);
    if (order.status === STATUS.CANCELLED) throw new LmsError("LMS_ORDER_CANCELLED", "This order was cancelled in HMS. No sample can be registered.", 409);
    if (order.walkIn || !order.patient || !order.patient.patientRef) throw new LmsError("LMS_WALKIN_NOT_ALLOWED", "This is a walk-in visit. Register the patient in HMS first, then bill the test again.", 409);

    const typeCode = normalizeCode(body && body.sampleTypeCode, "sampleTypeCode");
    const type = await sampleTypes.get(hospitalId, typeCode);
    if (!type) throw bad("sampleTypeCode", `Sample type ${typeCode} does not exist.`);
    if (!type.active) throw bad("sampleTypeCode", `Sample type ${typeCode} is inactive.`);

    const lineNos = Array.isArray(body.lineNos) ? body.lineNos : [];
    if (!lineNos.length || lineNos.length > MAX_LINES) throw bad("lineNos", "Choose at least one test for this sample.");
    if (new Set(lineNos).size !== lineNos.length) throw bad("lineNos", "A test is listed twice.");
    const lines = lineNos.map((n) => {
      int(n, "lineNos", { min: 1, max: 100000 });
      const l = order.tests.find((x) => x.lineNo === n);
      if (!l) throw bad("lineNos", `This order has no test number ${n}.`);
      return l;
    });

    const existing = await listForOrder(hospitalId, orderId);
    let replaced = null;
    if (body.replacesSampleId !== undefined && body.replacesSampleId !== null && body.replacesSampleId !== "") {
      replaced = existing.find((s) => s.sampleId === body.replacesSampleId);
      if (!replaced) throw bad("replacesSampleId", "The sample to replace is not part of this order.");
      if (replaced.status !== "rejected") throw bad("replacesSampleId", "Only a rejected sample can be replaced.");
      if (replaced.sampleTypeCode !== typeCode) throw bad("sampleTypeCode", "A replacement must be the same sample type as the rejected sample.");
      if (!lineNos.every((n) => replaced.lineNos.includes(n))) throw bad("lineNos", "A replacement can only cover tests of the rejected sample.");
      const done = existing.filter((x) => x.replacesSampleId === replaced.sampleId);
      const twice = lineNos.filter((n) => done.some((x) => x.lineNos.includes(n)));
      if (twice.length) throw new LmsError("LMS_ALREADY_REPLACED", `Test ${twice.join(", ")} of that sample was already replaced by ${done.find((x) => x.lineNos.includes(twice[0])).sampleId}.`, 409);
    }

    const resolved = [];
    for (const line of lines) {
      const r = await tests.resolveForLine(hospitalId, line);
      if (!r || !r.test.active) throw new LmsError("LMS_TEST_NOT_CONFIGURED", `"${line.name}" is not configured in the laboratory yet. Ask the Administrator to configure and activate it.`, 409, { lineNo: line.lineNo });
      if (!r.test.sampleRequirements.some((q) => q.sampleTypeCode === typeCode)) throw new LmsError("LMS_SAMPLE_TYPE_MISMATCH", `"${line.name}" does not use sample type ${typeCode}.`, 409, { lineNo: line.lineNo });
      if (existing.some((s) => s.status !== "rejected" && s.sampleTypeCode === typeCode && s.lineNos.includes(line.lineNo))) throw new LmsError("LMS_ALREADY_SAMPLED", `"${line.name}" already has a ${typeCode} sample.`, 409, { lineNo: line.lineNo });
      resolved.push({ line, test: r.test });
    }

    const nowDate = now();
    let collected = nowDate;
    if (body.collectedAt !== undefined && body.collectedAt !== null && body.collectedAt !== "") {
      collected = new Date(body.collectedAt);
      if (typeof body.collectedAt !== "string" || Number.isNaN(collected.getTime())) throw bad("collectedAt", "Collection time is not a valid date and time.");
      if (collected.getTime() > nowDate.getTime() + FUTURE_TOLERANCE_MS) throw bad("collectedAt", "Collection time cannot be in the future.");
      if (order.orderedAt && collected.getTime() < new Date(order.orderedAt).getTime() - 60000) throw bad("collectedAt", "Collection time cannot be before the order was placed.");
    }
    const note = str(body.note, "note", { required: false, max: 300 });

    const seq = await nextSequence(hospitalId, dayKey(nowDate));
    const sampleId = `L-${dayKey(nowDate)}-${String(seq).padStart(4, "0")}`;
    const nowIso = nowDate.toISOString();
    const by = actorOf(user);
    const sample = {
      ...head({ id: idFor(sampleId), type: "lms_sample", hospitalId, nowIso, user }),
      sampleId, barcode: sampleId,
      orderId, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber,
      patient: { patientRef: order.patient.patientRef, name: order.patient.name, age: order.patient.age, gender: order.patient.gender },
      sampleTypeCode: typeCode, sampleTypeName: type.name,
      lineNos: [...lineNos].sort((a, b) => a - b),
      lines: resolved.map(({ line, test }) => ({ lineNo: line.lineNo, name: line.name, testCode: test.code })),
      status: "collected", collectedAt: collected.toISOString(), collectedBy: by,
      replacesSampleId: replaced ? replaced.sampleId : null, replacedBySampleIds: [], note,
      history: [{ at: nowIso, by, from: null, to: "collected", note: note || null }],
    };
    await store.create(sample);
    if (replaced) await store.update(idFor(replaced.sampleId), (d) => { d.replacedBySampleIds = [...(d.replacedBySampleIds || []), sampleId]; return touch(d, { nowIso, user }); });
    await refreshOrder(hospitalId, orderId);
    await audit.record({ hospitalId, user, action: "sample.register", target: { type: "lms_sample", id: sampleId, ref: order.hmsOrderNumber }, detail: { sampleType: typeCode, lineNos: sample.lineNos, replaces: sample.replacesSampleId } });
    return sample;
  });

  // ---- status changes ---------------------------------------------------------------------------------
  const own = async (hospitalId, sampleId) => {
    if (!SAMPLE_ID_RE.test(String(sampleId))) throw new LmsError("LMS_BAD_ID", "Invalid sample id.", 400);
    const s = await store.get(idFor(sampleId));
    return s && s.type === "lms_sample" && s.hospitalId === hospitalId ? s : null;
  };

  const step = async ({ hospitalId, user, sampleId, action }) => {
    const [from, to] = TRANSITIONS[action];
    const current = await own(hospitalId, sampleId);
    if (!current) throw new LmsError("LMS_NOT_FOUND", "Sample not found.", 404);
    const nowIso = now().toISOString();
    const by = actorOf(user);
    const { doc } = await store.update(idFor(sampleId), (d) => {
      if (d.status !== from) throw new LmsError("LMS_BAD_TRANSITION", `A sample that is "${d.status}" cannot be moved to "${to}" (it must be "${from}").`, 409);
      d.status = to;
      const stampKey = { receive: "received", start: "started", complete: "completed" }[action];
      d[`${stampKey}At`] = nowIso; d[`${stampKey}By`] = by;
      d.history.push({ at: nowIso, by, from, to, note: null });
      return touch(d, { nowIso, user });
    });
    await refreshOrder(hospitalId, doc.orderId);
    await audit.record({ hospitalId, user, action: `sample.${action}`, target: { type: "lms_sample", id: sampleId, ref: doc.hmsOrderNumber } });
    return doc;
  };

  const reject = async ({ hospitalId, user, sampleId, body }) => {
    const current = await own(hospitalId, sampleId);
    if (!current) throw new LmsError("LMS_NOT_FOUND", "Sample not found.", 404);
    const reasonCode = normalizeCode(body && body.reasonCode, "reasonCode");
    const reason = await reasons.get(hospitalId, reasonCode);
    if (!reason) throw bad("reasonCode", `Rejection reason ${reasonCode} does not exist.`);
    if (!reason.active) throw bad("reasonCode", `Rejection reason ${reasonCode} is inactive.`);
    const note = str(body.note, "note", { required: false, max: 300 });
    const nowIso = now().toISOString();
    const by = actorOf(user);
    const { doc } = await store.update(idFor(sampleId), (d) => {
      if (!REJECTABLE.includes(d.status)) throw new LmsError("LMS_BAD_TRANSITION", `A sample that is "${d.status}" cannot be rejected.`, 409);
      const from = d.status;
      d.status = "rejected";
      d.rejection = { reasonCode, reasonName: reason.name, note: note || null, at: nowIso, by };
      d.history.push({ at: nowIso, by, from, to: "rejected", note: `${reason.name}${note ? `: ${note}` : ""}` });
      return touch(d, { nowIso, user });
    });
    await refreshOrder(hospitalId, doc.orderId);
    await audit.record({ hospitalId, user, action: "sample.reject", target: { type: "lms_sample", id: sampleId, ref: doc.hmsOrderNumber }, detail: { reasonCode, note: note || null } });
    return doc;
  };

  // ---- reads ------------------------------------------------------------------------------------------
  const get = (hospitalId, sampleId) => own(hospitalId, sampleId);

  const byBarcode = async (hospitalId, value) => {
    const v = String(value || "").trim();
    if (!SAMPLE_ID_RE.test(v)) throw new LmsError("LMS_BAD_BARCODE", "That is not a laboratory sample barcode.", 400);
    const s = await own(hospitalId, v);
    if (!s) throw new LmsError("LMS_NOT_FOUND", "No sample has that barcode.", 404);
    return s;
  };

  const list = async ({ hospitalId, status, patientRef, orderNumber, limit = 50, skip = 0 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 50), 200);
    const sk = Math.max(0, Number(skip) || 0);
    if (orderNumber) {
      const found = await orders.list({ hospitalId, orderNumber: String(orderNumber), limit: 1 });
      return found.length ? listForOrder(hospitalId, found[0]._id) : [];
    }
    let rows;
    if (patientRef) rows = await store.query("samplesByPatientRef", { startkey: [hospitalId, String(patientRef), {}], endkey: [hospitalId, String(patientRef)], descending: true, include_docs: true, limit: lim, skip: sk });
    else if (status) rows = await store.query("samplesByStatus", { startkey: [hospitalId, String(status), {}], endkey: [hospitalId, String(status)], descending: true, include_docs: true, limit: lim, skip: sk });
    else rows = await store.query("samplesByTime", { startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true, limit: lim, skip: sk });
    return rows.map((r) => r.doc).filter(Boolean);
  };

  /** What the technician needs to work on an order: lines with their configuration status and their samples. */
  const orderDetail = async ({ hospitalId, txId }) => {
    const order = await orders.get({ hospitalId, orderId: orderIdFor(txId) });
    if (!order) return null;
    const samples = await listForOrder(hospitalId, order._id);
    const types = new Map((await sampleTypes.list(hospitalId)).map((t) => [t.code, t]));
    const lines = [];
    for (const line of order.tests) {
      const r = await tests.resolveForLine(hospitalId, line);
      const c = computeLine(line, samples, r && r.test.active ? r : null);
      lines.push({
        lineNo: line.lineNo, name: line.name, hmsTestId: line.hmsTestId, ...c,
        configStatus: !r ? "not_configured" : r.test.active ? "configured" : "inactive",
        matchedBy: r ? r.matchedBy : null,
        test: r ? { code: r.test.code, name: r.test.name, sampleRequirements: r.test.sampleRequirements.map((q) => ({ sampleTypeCode: q.sampleTypeCode, sampleTypeName: (types.get(q.sampleTypeCode) || {}).name || q.sampleTypeCode })) } : null,
      });
    }
    return { order, lines, samples, canRegister: order.status !== STATUS.CANCELLED && !order.walkIn && !!(order.patient && order.patient.patientRef) };
  };

  /** Everything needed to print a Code 128 label (the barcode value is the sample id). */
  const labelData = async ({ hospitalId, sampleId }) => {
    const s = await own(hospitalId, sampleId);
    if (!s) throw new LmsError("LMS_NOT_FOUND", "Sample not found.", 404);
    return {
      barcodeValue: s.sampleId, sampleId: s.sampleId, patientName: s.patient.name, patientRef: s.patient.patientRef,
      orderNumber: s.hmsOrderNumber, sampleType: s.sampleTypeName, collectedAt: s.collectedAt,
      tests: s.lines.map((l) => ({ lineNo: l.lineNo, code: l.testCode, name: l.name })), label: await labelConfig.get(hospitalId),
    };
  };

  return { register, receive: (a) => step({ ...a, action: "receive" }), start: (a) => step({ ...a, action: "start" }), complete: (a) => step({ ...a, action: "complete" }), reject, get, byBarcode, list, orderDetail, labelData, listForOrder, refreshOrder, computeLine, SAMPLE_ID_RE };
};

module.exports = { createSampleService, SAMPLE_ID_RE, dayKey };
