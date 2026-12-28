/**
 * @module LM/Samples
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
 *
 * `performedBy` (an active Technician from the admin-maintained list) is MANDATORY on every registration: who actually
 * performs/collects the test, separate from `collectedBy` (the signed-in account), since several real technicians may
 * share one laboratory login.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, int, bad, head, touch } = require("../config/common");
const { orderIdFor, STATUS } = require("../orders/orderService");
const { NOOP } = require("../recovery/recoveryService");

const SAMPLE_ID_RE = /^L(?:-\d{6}-\d{4,}|\d{1,9})$/;
const STATUS_RANK = { collected: 1, received: 2, processing: 3, completed: 4 };
const RANK_NAME = ["", "collected", "received", "processing", "completed"];
const TRANSITIONS = { receive: ["collected", "received"], start: ["received", "processing"], complete: ["processing", "completed"] };
const REJECTABLE = ["collected", "received", "processing"];
const MAX_LINES = 50;
const LABEL_RE = /^[A-Z0-9][A-Z0-9._-]{0,29}$/;     // the number on a tube sticker typed by the technician (no printing needed)
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const two = (n) => String(n).padStart(2, "0");
const dayKey = (d) => `${two(d.getFullYear() % 100)}${two(d.getMonth() + 1)}${two(d.getDate())}`;

const createSampleService = ({ store, audit, orders, tests, sampleTypes, reasons, technicians, labelConfig, recovery = NOOP, now = () => new Date() }) => {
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
        try { await store.create({ _id: id, type: "lms_seq", schemaVersion: 1, hospitalId, lmsCreatedAt: nowIso, lmsUpdatedAt: nowIso, n: 0 }); } catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; }
      }
      let n = 0;
      await store.update(id, (d) => { d.n += 1; n = d.n; d.lmsUpdatedAt = now().toISOString(); return d; }, { retries: 50 });
      return n;
    }
    throw new LmError("LMS_SEQUENCE", "Could not allocate a sample number.", 500);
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

  /** The label number as typed: spaces ignored, upper case. "" = none. Throws when it is not a usable number. */
  const cleanLabel = (value) => {
    const v = String(value === undefined || value === null ? "" : value).replace(/\s+/g, "").toUpperCase();
    if (!v) return "";
    if (!LABEL_RE.test(v)) throw bad("labelNumber", "The label number may use letters, digits, dot, dash and underscore only (up to 30 characters).");
    return v;
  };

  /**
   * Link a label number to ONE sample (and so to one patient). A claim document with a fixed id makes a second use impossible; a claim
   * whose sample was never created (a registration that failed half way) is taken over.
   */
  const claimLabel = async (hospitalId, label, sampleId, nowIso) => {
    const id = `lms:samplelabel:${label}`;
    try { await store.create({ _id: id, type: "lms_seq", schemaVersion: 1, hospitalId, lmsCreatedAt: nowIso, lmsUpdatedAt: nowIso, label, sampleId }); return; }
    catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; }
    const cur = await store.get(id);
    const holder = cur && cur.sampleId ? await store.get(idFor(cur.sampleId)) : null;
    if (holder && holder.type === "lms_sample") throw new LmError("LMS_LABEL_IN_USE", `Label ${label} is already linked to ${holder.patient.name} (sample ${holder.sampleId}).`, 409, { field: "labelNumber" });
    await store.update(id, (d) => { d.sampleId = sampleId; d.lmsUpdatedAt = nowIso; return d; });
  };

  // ---- registration -----------------------------------------------------------------------------------
  const register = async ({ hospitalId, user, txId, body }) => withLock(orderIdFor(txId), async () => {
    const orderId = orderIdFor(txId);
    const order = await orders.get({ hospitalId, orderId });
    if (!order) throw new LmError("LMS_NOT_FOUND", "Order not found.", 404);
    if (order.status === STATUS.CANCELLED) throw new LmError("LMS_ORDER_CANCELLED", "This order was cancelled in HMS. No sample can be registered.", 409);
    if (order.walkIn || !order.patient || !order.patient.patientRef) throw new LmError("LMS_WALKIN_NOT_ALLOWED", "This is a walk-in visit. Register the patient in HMS first, then bill the test again.", 409);

    const typeCode = normalizeCode(body && body.sampleTypeCode, "sampleTypeCode");
    const type = await sampleTypes.get(hospitalId, typeCode);
    if (!type) throw bad("sampleTypeCode", `Sample type ${typeCode} does not exist.`);
    if (!type.active) throw bad("sampleTypeCode", `Sample type ${typeCode} is inactive.`);

    // Who actually performs/collects this test: mandatory, and separate from `collectedBy` (the signed-in account), since
    // several real technicians may share one laboratory login.
    if (!body || !body.performedByCode) throw bad("performedByCode", "Pick who performed this test.");
    const performedByCode = normalizeCode(body.performedByCode, "performedByCode");
    const performer = await technicians.get(hospitalId, performedByCode);
    if (!performer) throw bad("performedByCode", `Technician ${performedByCode} does not exist.`);
    if (!performer.active) throw bad("performedByCode", `Technician ${performedByCode} is inactive.`);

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
      if (twice.length) throw new LmError("LMS_ALREADY_REPLACED", `Test ${twice.join(", ")} of that sample was already replaced by ${done.find((x) => x.lineNos.includes(twice[0])).sampleId}.`, 409);
    }

    const resolved = [];
    for (const line of lines) {
      const r = await tests.resolveForLine(hospitalId, line);
      if (!r || !r.test.active) throw new LmError("LMS_TEST_NOT_CONFIGURED", `"${line.name}" is not configured in the laboratory yet. Ask the Administrator to configure and activate it.`, 409, { lineNo: line.lineNo });
      if (!r.test.sampleRequirements.some((q) => q.sampleTypeCode === typeCode)) throw new LmError("LMS_SAMPLE_TYPE_MISMATCH", `"${line.name}" does not use sample type ${typeCode}.`, 409, { lineNo: line.lineNo });
      if (existing.some((s) => s.status !== "rejected" && s.sampleTypeCode === typeCode && s.lineNos.includes(line.lineNo))) throw new LmError("LMS_ALREADY_SAMPLED", `"${line.name}" already has a ${typeCode} sample.`, 409, { lineNo: line.lineNo });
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

    const labelNumber = cleanLabel(body.labelNumber);   // validated before a sample number is used
    const seq = await nextSequence(hospitalId, "all");    // one running number per hospital: L1, L2, L3 ... (older samples keep L-YYMMDD-NNNN)
    const sampleId = `L${seq}`;
    const nowIso = nowDate.toISOString();
    if (labelNumber) await claimLabel(hospitalId, labelNumber, sampleId, nowIso);
    const by = actorOf(user);
    const sample = {
      ...head({ id: idFor(sampleId), type: "lms_sample", hospitalId, nowIso, user }),
      sampleId, barcode: sampleId, labelNumber: labelNumber || null,
      orderId, hmsTransactionId: order.hmsTransactionId, hmsOrderNumber: order.hmsOrderNumber,
      patient: { patientRef: order.patient.patientRef, name: order.patient.name, age: order.patient.age, gender: order.patient.gender },
      sampleTypeCode: typeCode, sampleTypeName: type.name,
      lineNos: [...lineNos].sort((a, b) => a - b),
      lines: resolved.map(({ line, test }) => ({ lineNo: line.lineNo, name: line.name, testCode: test.code })),
      status: "collected", collectedAt: collected.toISOString(), collectedBy: by,
      performedBy: { code: performer.code, name: performer.name },
      replacesSampleId: replaced ? replaced.sampleId : null, replacedBySampleIds: [], note,
      history: [{ at: nowIso, by, from: null, to: "collected", note: note || null }],
    };
    // Intent is recorded BEFORE the write. From the moment the sample document exists it is never rolled back (the barcode may already be on a tube): a
    // failure of the later steps is rolled FORWARD by the background recovery (replaced-link, order lines, audit).
    const auditEntry = { action: "sample.register", target: { type: "lms_sample", id: sampleId, ref: order.hmsOrderNumber }, detail: { sampleType: typeCode, lineNos: sample.lineNos, replaces: sample.replacesSampleId, performedBy: sample.performedBy } };
    return recovery.run({ hospitalId, kind: "sample.register", key: `sample.register:${sampleId}`, resource: { type: "lms_sample", id: sampleId }, user }, async (op) => {
      await op.intent({ sampleId, orderId, replaces: sample.replacesSampleId });      // ids only; the audit entry is rebuilt from the sample
      await store.create(sample);
      await op.commit();
      await linkReplacement(hospitalId, user, sample.replacesSampleId, sampleId, nowIso);
      await refreshOrder(hospitalId, orderId);
      await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
      op.step("audit");
      return sample;
    });
  });

  /**
   * Register a sample and, when the caller may (`canAdvance`), mark it RECEIVED and PROCESSING straight away: the technician registers a
   * sample at the bench, so the three steps are one action on screen. Nothing is merged underneath: this is `register` followed by the
   * ordinary `receive` and `start`, each with its own recovery journal, history entry and audit entry. If a later step cannot be done the
   * sample simply stays at the last good status (it already exists, its barcode may be on a tube) and `note` says what was not done;
   * it is never an error after registration. Returns { sample, progress, advanced, note }.
   */
  const registerAndStart = async ({ hospitalId, user, txId, body, canAdvance }) => {
    let sample = await register({ hospitalId, user, txId, body });
    const out = { sample, progress: sample.status, advanced: false, note: null };
    if (!canAdvance) { out.note = "Registered. Your account cannot mark it received and processing; someone with that permission must."; return out; }
    try {
      await step({ hospitalId, user, sampleId: sample.sampleId, action: "receive" });
      sample = await step({ hospitalId, user, sampleId: sample.sampleId, action: "start" });
      return { sample, progress: sample.status, advanced: true, note: null };
    } catch (e) {
      const latest = await get(hospitalId, sample.sampleId).catch(() => null);
      return { sample: latest || sample, progress: (latest || sample).status, advanced: false, note: `Registered, but it could not be marked received and processing: ${e && e.message ? e.message : "unknown error"}` };
    }
  };

  /** Idempotent: records on the rejected sample that `sampleId` replaces part of it. */
  const linkReplacement = async (hospitalId, user, rejectedId, sampleId, nowIso) => {
    if (!rejectedId) return;
    await store.update(idFor(rejectedId), (d) => {
      if ((d.replacedBySampleIds || []).includes(sampleId)) return null;
      d.replacedBySampleIds = [...(d.replacedBySampleIds || []), sampleId];
      return touch(d, { nowIso, user });
    });
  };

  // ---- status changes ---------------------------------------------------------------------------------
  const own = async (hospitalId, sampleId) => {
    if (!SAMPLE_ID_RE.test(String(sampleId))) throw new LmError("LMS_BAD_ID", "Invalid sample id.", 400);
    const s = await store.get(idFor(sampleId));
    return s && s.type === "lms_sample" && s.hospitalId === hospitalId ? s : null;
  };

  /**
   * One status change with background protection: the intent (sample id, action, event time; no free text) is recorded
   * BEFORE the write; afterwards the order's lines are refreshed and the audit entry written, and recovery finishes
   * either step if it fails or the process stops. Human actions are never replayed.
   */
  const transition = ({ hospitalId, user, current, nowIso, action, to }, write) => recovery.run({
    hospitalId, kind: "sample.transition", key: `sample.transition:${current.sampleId}:${action}:${nowIso}`, resource: { type: "lms_sample", id: current.sampleId }, user,
  }, async (op) => {
    await op.intent({ sampleId: current.sampleId, orderId: current.orderId, action, to, at: nowIso });
    const { doc, auditEntry } = await write();
    await op.commit();
    await refreshOrder(hospitalId, doc.orderId);
    await audit.record({ hospitalId, user, ...auditEntry, key: op.auditKey() });
    op.step("audit");
    return doc;
  });

  const step = async ({ hospitalId, user, sampleId, action }) => {
    const [from, to] = TRANSITIONS[action];
    const current = await own(hospitalId, sampleId);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Sample not found.", 404);
    const nowIso = now().toISOString();
    const by = actorOf(user);
    return transition({ hospitalId, user, current, nowIso, action: `sample.${action}`, to }, async () => {
      const { doc } = await store.update(idFor(sampleId), (d) => {
        if (d.status !== from) throw new LmError("LMS_BAD_TRANSITION", `A sample that is "${d.status}" cannot be moved to "${to}" (it must be "${from}").`, 409);
        d.status = to;
        const stampKey = { receive: "received", start: "started", complete: "completed" }[action];
        d[`${stampKey}At`] = nowIso; d[`${stampKey}By`] = by;
        d.history.push({ at: nowIso, by, from, to, note: null });
        return touch(d, { nowIso, user });
      });
      return { doc, auditEntry: { action: `sample.${action}`, target: { type: "lms_sample", id: sampleId, ref: doc.hmsOrderNumber } } };
    });
  };

  const reject = async ({ hospitalId, user, sampleId, body }) => {
    const current = await own(hospitalId, sampleId);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Sample not found.", 404);
    const reasonCode = normalizeCode(body && body.reasonCode, "reasonCode");
    const reason = await reasons.get(hospitalId, reasonCode);
    if (!reason) throw bad("reasonCode", `Rejection reason ${reasonCode} does not exist.`);
    if (!reason.active) throw bad("reasonCode", `Rejection reason ${reasonCode} is inactive.`);
    const note = str(body.note, "note", { required: false, max: 300 });
    const nowIso = now().toISOString();
    const by = actorOf(user);
    return transition({ hospitalId, user, current, nowIso, action: "sample.reject", to: "rejected" }, async () => {
      const { doc } = await store.update(idFor(sampleId), (d) => {
        if (!REJECTABLE.includes(d.status)) throw new LmError("LMS_BAD_TRANSITION", `A sample that is "${d.status}" cannot be rejected.`, 409);
        const from = d.status;
        d.status = "rejected";
        d.rejection = { reasonCode, reasonName: reason.name, note: note || null, at: nowIso, by };
        d.history.push({ at: nowIso, by, from, to: "rejected", note: `${reason.name}${note ? `: ${note}` : ""}` });
        return touch(d, { nowIso, user });
      });
      return { doc, auditEntry: { action: "sample.reject", target: { type: "lms_sample", id: sampleId, ref: doc.hmsOrderNumber }, detail: { reasonCode, note: note || null } } };
    });
  };

  // ---- background recovery (called only by the recovery sweep) -------------------------------------------------
  /** Finish a registration that stopped after the sample document was written. Nothing is ever deleted. */
  const recoverRegistration = async ({ op }) => {
    const cp = op.checkpoint || {};
    return withLock(cp.orderId, async () => {
      const sample = await store.get(idFor(cp.sampleId));
      if (!sample || sample.hospitalId !== op.hospitalId) return { outcome: "compensated", note: "sample was never written; nothing to finish" };
      // An HMS cancellation/void may have arrived between the sample and the order refresh. The sample (possibly already
      // on a tube) is kept untouched and its registration audit entry is written, but the order's lines are NOT updated.
      const order = await orders.get({ hospitalId: op.hospitalId, orderId: cp.orderId });
      if (!order || order.status === STATUS.CANCELLED) return { outcome: "unresolved", audit: true, note: "the order was cancelled in HMS after the sample was registered; the sample is kept, the order was not updated" };
      await linkReplacement(op.hospitalId, op.actor, cp.replaces, cp.sampleId, now().toISOString());
      await refreshOrder(op.hospitalId, cp.orderId);
      return { outcome: "completed" };
    });
  };

  /**
   * Finish a status change. The stored history decides whether the write happened: an entry with the recorded event
   * time and target status means yes (roll forward); no entry means it never happened (compensate: nothing to undo).
   */
  const recoverTransition = async ({ op }) => {
    const cp = op.checkpoint || {};
    const sample = await store.get(idFor(cp.sampleId));
    if (!sample || sample.hospitalId !== op.hospitalId) return { outcome: "compensated", note: "sample not found" };
    if (!(sample.history || []).some((h) => h.at === cp.at && h.to === cp.to)) return { outcome: "compensated", note: "the status change was never written" };
    await refreshOrder(op.hospitalId, cp.orderId);
    return { outcome: "completed" };
  };

  /** The audit entry rebuilt from the STORED sample (never from the journal). Null when the event is not in the record. */
  const auditFor = async ({ op }) => {
    const cp = op.checkpoint || {};
    const sample = await store.get(idFor(cp.sampleId));
    if (!sample || sample.hospitalId !== op.hospitalId) return null;
    const target = { type: "lms_sample", id: sample.sampleId, ref: sample.hmsOrderNumber };
    if (op.kind === "sample.register") return { action: "sample.register", target, at: sample.lmsCreatedAt, detail: { sampleType: sample.sampleTypeCode, lineNos: sample.lineNos, replaces: sample.replacesSampleId, performedBy: sample.performedBy } };
    const entry = (sample.history || []).find((h) => h.at === cp.at && h.to === cp.to);
    if (!entry) return null;
    if (cp.to === "rejected") return { action: "sample.reject", target, at: entry.at, detail: { reasonCode: sample.rejection && sample.rejection.reasonCode, note: (sample.rejection && sample.rejection.note) || null } };
    return { action: cp.action, target, at: entry.at };
  };

  // ---- reads ------------------------------------------------------------------------------------------
  const get = (hospitalId, sampleId) => own(hospitalId, sampleId);

  const byBarcode = async (hospitalId, value) => {
    // Scanned or typed by hand: surrounding spaces and letter case do not matter (the barcode only carries the Sample ID).
    const v = String(value || "").trim().toUpperCase();
    if (!SAMPLE_ID_RE.test(v)) {
      // not a Sample ID: it may be a label number typed at collection
      const lab = LABEL_RE.test(v) ? await store.get(`lms:samplelabel:${v}`) : null;
      const linked = lab && lab.sampleId ? await own(hospitalId, lab.sampleId) : null;
      if (linked) return linked;
    }
    if (!SAMPLE_ID_RE.test(v)) throw new LmError("LMS_BAD_BARCODE", "That is not a laboratory Sample ID.", 400);
    const s = await own(hospitalId, v);
    if (!s) throw new LmError("LMS_NOT_FOUND", "No sample has that barcode.", 404);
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
    if (patientRef && !status && typeof store.searchByPatientRef === "function") {
      // The patient ID may be typed in part ("BEU-0800" finds THQ-KH-BEU-0800): every sample whose patient ID contains it.
      const found = await store.searchByPatientRef("samplesByPatientRef", hospitalId, patientRef, { limit: lim, skip: sk });
      const out = found.docs; out.total = found.total;
      return out;
    }
    if (patientRef) rows = await store.query("samplesByPatientRef", { startkey: [hospitalId, `${String(patientRef)}￰`, {}], endkey: [hospitalId, String(patientRef)], descending: true, include_docs: true, limit: lim, skip: sk });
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
        lineNo: line.lineNo, name: line.name, hmsTestId: line.hmsTestId, ...(line.attributes ? { attributes: line.attributes } : {}), ...c,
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
    if (!s) throw new LmError("LMS_NOT_FOUND", "Sample not found.", 404);
    return {
      barcodeValue: s.sampleId, sampleId: s.sampleId, labelNumber: s.labelNumber || null, patientName: s.patient.name, patientRef: s.patient.patientRef,
      orderNumber: s.hmsOrderNumber, sampleType: s.sampleTypeName, collectedAt: s.collectedAt,
      tests: s.lines.map((l) => ({ lineNo: l.lineNo, code: l.testCode, name: l.name })), label: await labelConfig.get(hospitalId),
    };
  };

  /** All samples in the laboratory (for the unfiltered list's "N of TOTAL"). */
  const total = () => store.viewTotal("samplesByTime");
  return { total, register, registerAndStart, receive: (a) => step({ ...a, action: "receive" }), start: (a) => step({ ...a, action: "start" }), complete: (a) => step({ ...a, action: "complete" }), reject, get, byBarcode, list, orderDetail, labelData, listForOrder, refreshOrder, computeLine, recoverRegistration, recoverTransition, auditFor, SAMPLE_ID_RE };
};

module.exports = { createSampleService, SAMPLE_ID_RE, dayKey };
