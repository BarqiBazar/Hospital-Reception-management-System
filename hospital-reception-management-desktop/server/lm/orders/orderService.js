/**
 * @module LM/Orders
 *
 * HMS -> LM order flow, in-process. A laboratory transaction in HMS (billing already done there) becomes an
 * LM order document `lms:order:<HMS transaction _id>`.
 *
 *  - IDEMPOTENT BY CONSTRUCTION: the order _id is derived from the HMS transaction _id, so a second creation
 *    is physically rejected by the database (409). Replays, retries and the catch-up job cannot create a
 *    duplicate order.
 *  - LM never registers patients and never touches billing. It keeps the HMS patient references and a
 *    minimal snapshot (name, patient id, age, gender, father/husband name).
 *  - Voided / deleted HMS transactions cancel the LM order. After laboratory work has started (later
 *    phases) a change is FLAGGED for review, never silently applied.
 *  - Billing never depends on this: `syncSafe` swallows and logs every error.
 *  - Outcomes worth keeping (created / updated / cancelled / flagged / error) are written to the integration
 *    log as `lms:evt:*` documents.
 */
const crypto = require("crypto");
const { LmError } = require("../common/errors");
const { logError } = require("../../utils/logger");
const { NOOP } = require("../recovery/recoveryService");
const { isTemporary } = require("../recovery/retryPolicy");

const ORDER_PREFIX = "lms:order:";
const STATUS = { RECEIVED: "received", IN_PROGRESS: "in_progress", CANCELLED: "cancelled" };

const orderIdFor = (txId) => `${ORDER_PREFIX}${txId}`;

/** A laboratory visit: category code "laboratory" or at least one billed test. */
const isLabTransaction = (tx) => {
  if (!tx || typeof tx !== "object") return false;
  const code = tx.category && tx.category.code;
  const tests = tx.fee && Array.isArray(tx.fee.tests) ? tx.fee.tests : [];
  return code === "laboratory" || tests.length > 0;
};

const hospitalIdOfTx = (tx) => (tx && (tx.adminId || tx.admin)) || null;

const cleanTests = (tx) => {
  const list = tx.fee && Array.isArray(tx.fee.tests) ? tx.fee.tests : [];
  return list
    .filter((t) => t && typeof t.name === "string" && t.name.trim())
    .map((t, i) => ({
      lineNo: i + 1,
      // Stable HMS catalogue id (present on transactions created after this module was installed;
      // older records carry the name only and are matched by name in Phase 3).
      hmsTestId: typeof t.id === "string" && t.id ? t.id : null,
      name: String(t.name).trim().slice(0, 200),
    }));
};

const snapshotOf = (tx) => ({
  hmsPatientId: tx.patient_id && tx.patient_id !== "walk-in" ? String(tx.patient_id) : null,
  patientRef: tx.patient_ref ? String(tx.patient_ref) : null,        // human id P-######
  name: String(tx.patient_name || "").slice(0, 200),
  fatherHusbandName: String(tx.patient_father || "").slice(0, 200),
  age: tx.patient_age === undefined ? null : tx.patient_age,
  gender: String(tx.patient_gender || "").slice(0, 20),
});

/** Everything that matters to the laboratory, hashed, so "did anything change?" is one comparison. */
const fingerprintOf = (tx) => crypto.createHash("sha256").update(JSON.stringify({
  status: tx.status || "",
  order: tx.orderNumber || tx.receiptNumber || "",
  patient: snapshotOf(tx),
  tests: cleanTests(tx),
})).digest("hex");

/** The desk identifier HMS uses for the token counter: the OPD/desk id, or "default" when the visit has none. */
const deskIdOf = (tx) => (tx && tx.opd && tx.opd.id ? String(tx.opd.id) : "default");
const deskNameOf = (tx) => (tx && tx.opd && tx.opd.name ? String(tx.opd.name).slice(0, 100) : null);

const buildOrder = (tx, nowIso) => ({
  _id: orderIdFor(tx._id),
  type: "lms_order",
  schemaVersion: 1,
  hospitalId: hospitalIdOfTx(tx),
  hmsTransactionId: tx._id,
  hmsOrderNumber: String(tx.orderNumber || tx.receiptNumber || ""),
  hmsTokenNumber: tx.tokenNumber === undefined || tx.tokenNumber === null ? null : String(tx.tokenNumber),
  hmsStatus: tx.status || "paid",
  opdId: tx.opd && tx.opd.id ? String(tx.opd.id) : null,
  // The HMS desk the visit was billed at. HMS numbers tokens per desk and month (counter key = desk id or "default"
  // + YYYY-MM of the creation date, UTC), so a token is only unique together with its desk and month.
  deskId: deskIdOf(tx), deskName: deskNameOf(tx),
  patient: snapshotOf(tx),
  walkIn: !tx.patient_id || tx.patient_id === "walk-in",
  tests: cleanTests(tx),
  status: tx.status === "void" || tx.status === "delete" ? STATUS.CANCELLED : STATUS.RECEIVED,
  reviewRequired: null,
  sourceFingerprint: fingerprintOf(tx),
  orderedAt: tx.createdAt || nowIso,
  lmsCreatedAt: nowIso,
  lmsUpdatedAt: nowIso,
});

const createOrderService = ({ store, recovery = NOOP, now = () => new Date() }) => {
  const logEvent = async (hospitalId, kind, orderId, detail) => {
    const at = now().toISOString();
    try {
      await store.create({
        _id: `lms:evt:${at}:${crypto.randomUUID().slice(0, 8)}`,
        type: "lms_event", schemaVersion: 1, hospitalId, at, lmsCreatedAt: at,
        source: "hms-transaction", kind, orderId: orderId || null, detail: detail || null,
      });
    } catch (e) {
      logError("LM EVENT LOG WRITE FAILED: ", e && e.message);
    }
  };

  /**
   * Create or update the LM order for one HMS transaction.
   * @returns {{result: string, orderId?: string}} result: created | duplicate | updated | cancelled | flagged | skipped
   */
  const syncFromTransaction = async (tx) => {
    if (!isLabTransaction(tx)) return { result: "skipped", reason: "not-laboratory" };
    const hospitalId = hospitalIdOfTx(tx);
    if (!tx._id || !hospitalId) return { result: "skipped", reason: "missing-id-or-scope" };
    const tests = cleanTests(tx);
    if (!tests.length) return { result: "skipped", reason: "no-tests" };

    const id = orderIdFor(tx._id);
    const nowIso = now().toISOString();
    const existing = await store.get(id);

    if (!existing) {
      try {
        await store.create(buildOrder(tx, nowIso));
      } catch (e) {
        // Lost a race with another creator of the same order: that is the "duplicate" outcome, not an error.
        if (e instanceof LmError && e.code === "LMS_DUPLICATE") return { result: "duplicate", orderId: id };
        throw e;
      }
      await logEvent(hospitalId, "order.created", id, { hmsOrderNumber: String(tx.orderNumber || ""), tests: tests.length });
      return { result: "created", orderId: id };
    }

    const fingerprint = fingerprintOf(tx);
    if (existing.sourceFingerprint === fingerprint) {
      // Orders created before token search existed lack the desk fields: add them quietly (no status or content change).
      if (existing.deskId === undefined) {
        await store.update(id, (d) => { if (d.deskId !== undefined) return null; d.deskId = deskIdOf(tx); d.deskName = deskNameOf(tx); return d; });
      }
      return { result: "duplicate", orderId: id };
    }

    const cancelling = tx.status === "void" || tx.status === "delete";
    let outcome = "updated";
    const { changed } = await store.update(id, (cur) => {
      if (cur.sourceFingerprint === fingerprint) return null;           // someone else already applied it
      const stamp = now().toISOString();
      cur.hmsStatus = tx.status || cur.hmsStatus;
      cur.sourceFingerprint = fingerprint;
      cur.lmsUpdatedAt = stamp;
      if (cancelling) {
        if (cur.status === STATUS.RECEIVED) {
          cur.status = STATUS.CANCELLED;
          cur.cancelledAt = stamp;
          outcome = "cancelled";
        } else if (cur.status !== STATUS.CANCELLED) {
          // Laboratory work already started: never cancel silently.
          cur.reviewRequired = { reason: `HMS transaction was ${tx.status}`, at: stamp };
          outcome = "flagged";
        }
      } else if (cur.status === STATUS.RECEIVED) {
        cur.tests = tests;                                              // nothing started yet: safe to follow HMS
        cur.patient = snapshotOf(tx);
        cur.hmsOrderNumber = String(tx.orderNumber || tx.receiptNumber || cur.hmsOrderNumber);
      } else if (cur.status !== STATUS.CANCELLED) {
        cur.reviewRequired = { reason: "HMS order details changed after laboratory work started", at: stamp };
        outcome = "flagged";
      }
      return cur;
    });
    if (!changed) return { result: "duplicate", orderId: id };
    await logEvent(hospitalId, `order.${outcome}`, id, { hmsStatus: tx.status || "" });
    return { result: outcome, orderId: id };
  };

  /** For HMS controllers: never throws, never blocks billing. */
  const syncSafe = async (tx) => {
    try {
      return await syncFromTransaction(tx);
    } catch (e) {
      logError("LM ORDER SYNC FAILED (billing unaffected): ", e && e.stack ? e.stack : e);
      try {
        const hospitalId = hospitalIdOfTx(tx);
        if (hospitalId) await logEvent(hospitalId, "order.error", tx && tx._id ? orderIdFor(tx._id) : null, { message: String(e && e.message).slice(0, 300) });
      } catch (e2) { /* the event log itself failed; the first error is already in the server log */ }
      // A TEMPORARY failure (database busy, timeout...) is repeated by the background job with backoff; the 10-minute
      // catch-up remains as a second safety net. Billing is not affected either way.
      try {
        const hospitalId = hospitalIdOfTx(tx);
        if (hospitalId && tx && tx._id && isTemporary(e)) {
          await recovery.begin({ hospitalId, kind: "order.sync", key: `order.sync:${tx._id}`, resource: { type: "lms_order", id: tx._id }, replay: { txId: tx._id } }).fail(e, "sync");
        }
      } catch (e3) { /* the journal is best effort */ }
      return { result: "error" };
    }
  };

  /**
   * Catch-up: re-examine HMS laboratory transactions of the last `days` days and apply anything the
   * immediate hook missed (HMS restarted mid-request, a void via another path, ...). Idempotent.
   * `fetchTransactions(hospitalId, sinceIso)` returns transaction documents.
   */
  const reconcile = async ({ hospitalId, days = 7, fetchTransactions }) => {
    const span = Math.min(Math.max(1, Number(days) || 7), 400);
    const since = new Date(now().getTime() - span * 86400000).toISOString();
    const txs = await fetchTransactions(hospitalId, since);
    const summary = { examined: 0, created: 0, updated: 0, cancelled: 0, flagged: 0, duplicate: 0, skipped: 0, error: 0 };
    for (const tx of txs) {
      summary.examined += 1;
      const r = await syncSafe(tx);
      summary[r.result] = (summary[r.result] || 0) + 1;
    }
    return { days: span, since, ...summary };
  };

  /** Worklist query: newest first, optional exact filters. */
  const list = async ({ hospitalId, orderNumber, patientRef, status, limit = 50, skip = 0 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 50), 200);
    const sk = Math.max(0, Number(skip) || 0);
    let rows;
    if (orderNumber) {
      rows = await store.query("ordersByOrderNumber", { key: [hospitalId, String(orderNumber)], include_docs: true, limit: lim, skip: sk });
    } else if (patientRef) {
      rows = await store.query("ordersByPatientRef", {
        startkey: [hospitalId, String(patientRef), {}], endkey: [hospitalId, String(patientRef)], descending: true, include_docs: true, limit: lim, skip: sk,
      });
    } else {
      rows = await store.query("ordersByTime", {
        startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true, limit: lim, skip: sk,
      });
    }
    const docs = rows.map((r) => r.doc).filter(Boolean);
    return status ? docs.filter((d) => d.status === status) : docs;
  };

  const get = async ({ hospitalId, orderId }) => {
    const doc = await store.get(orderId);
    if (!doc || doc.type !== "lms_order" || doc.hospitalId !== hospitalId) return null;   // other hospital = not found
    return doc;
  };

  return { syncFromTransaction, syncSafe, reconcile, list, get };
};

module.exports = { createOrderService, isLabTransaction, orderIdFor, fingerprintOf, buildOrder, deskIdOf, STATUS, ORDER_PREFIX };
