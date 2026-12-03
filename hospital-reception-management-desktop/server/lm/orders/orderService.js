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
const { referralOf } = require("../../utils/referral");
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

/** The attributes billed on one test line (no prices: what was paid lives in the HMS transaction). `null` = a whole-test line. */
const cleanAttributes = (t) => {
  if (!Array.isArray(t.attributes) || !t.attributes.length) return null;
  const out = t.attributes.filter((a) => a && typeof a.code === "string" && a.code).map((a) => ({ attributeId: String(a.id || "").slice(0, 80), code: String(a.code).slice(0, 40), name: String(a.name || "").slice(0, 120) }));
  return out.length ? out : null;
};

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
      ...(cleanAttributes(t) ? { attributes: cleanAttributes(t) } : {}),
    }));
};

const snapshotOf = (tx) => ({
  hmsPatientId: tx.patient_id && tx.patient_id !== "walk-in" ? String(tx.patient_id) : null,
  patientRef: tx.patient_ref ? String(tx.patient_ref) : null,        // human id P-######
  name: String(tx.patient_name || "").slice(0, 200),
  fatherHusbandName: String(tx.patient_father || "").slice(0, 200),
  age: tx.patient_age === undefined ? null : tx.patient_age,
  gender: String(tx.patient_gender || "").slice(0, 20),
  ...(tx.patient_email ? { email: String(tx.patient_email).slice(0, 120) } : {}),      // optional: where the report link is e-mailed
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

/**
 * The HMS account that created the order (the receptionist at the fee desk, or the Super Admin). The ACCOUNT ID is the
 * immutable, unique HMS account `_id` (staff uuid / Super Admin id): it is what ownership is matched on. Name, username and
 * role are a SNAPSHOT for display (a later rename does not change who owns the order). `accountCode` is a short display form
 * of the id (first 8 letters/digits, upper case); it is never used for matching.
 */
const accountCodeOf = (id) => String(id || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
const orderedByOf = (tx, account = null) => {
  const u = (tx && tx.createdByUser) || {};
  const accountId = String((tx && tx.createdBy) || u._id || "");
  if (!accountId) return null;
  const a = account || {};
  const role = u.role === "admin" || a.role === "admin" ? "admin" : "staff";
  return {
    accountId,
    accountCode: accountCodeOf(accountId),
    name: String(u.name || a.name || a.fullName || u.username || a.username || "").slice(0, 100),
    username: String(u.username || a.username || "").slice(0, 100),
    role,
    staffRole: role === "admin" ? null : (u.staffRole || a.staffRole ? String(u.staffRole || a.staffRole).slice(0, 40) : null),
  };
};

const buildOrder = (tx, nowIso, account = null) => ({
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
  orderedBy: orderedByOf(tx, account),
  // Who referred the patient (internal doctor / external hospital and doctor / self), as recorded at the desk. null = not recorded.
  // Deliberately NOT part of fingerprintOf: adding it there would re-hash every existing order and flag them all as changed.
  referredBy: referralOf(tx),
  status: tx.status === "void" || tx.status === "delete" ? STATUS.CANCELLED : STATUS.RECEIVED,
  reviewRequired: null,
  sourceFingerprint: fingerprintOf(tx),
  orderedAt: tx.createdAt || nowIso,
  lmsCreatedAt: nowIso,
  lmsUpdatedAt: nowIso,
});

const createOrderService = ({ store, recovery = NOOP, now = () => new Date(), lookupAccount = async () => null }) => {
  /** Display details of the creating account when the transaction itself carries only the id (older HMS records). Best effort. */
  const creatorOf = async (tx) => {
    const u = (tx && tx.createdByUser) || {};
    const id = (tx && tx.createdBy) || u._id;
    if (!id) return null;
    let account = null;
    if (!u.name || !u.username || (u.role !== "admin" && !u.staffRole)) {
      try { account = await lookupAccount(String(id)); } catch (e) { account = null; }
    }
    return orderedByOf(tx, account);
  };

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
        const order = buildOrder(tx, nowIso);
        order.orderedBy = await creatorOf(tx);
        await store.create(order);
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
      // Orders created before receptionist tracking existed: record the creating account once (never overwritten later).
      if (!existing.orderedBy) await fillOrderedBy(id, tx);
      return { result: "duplicate", orderId: id };
    }

    const cancelling = tx.status === "void" || tx.status === "delete";
    let outcome = "updated";
    const creator = existing.orderedBy ? null : await creatorOf(tx);
    const { changed } = await store.update(id, (cur) => {
      if (cur.sourceFingerprint === fingerprint) return null;           // someone else already applied it
      if (!cur.orderedBy && creator) cur.orderedBy = creator;           // set once, never replaced: the creator owns the order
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

  const fillOrderedBy = async (id, tx) => {
    const creator = await creatorOf(tx);
    if (!creator) return false;
    const { changed } = await store.update(id, (d) => { if (d.orderedBy) return null; d.orderedBy = creator; return d; });
    return !!changed;
  };

  /**
   * One-off repair for orders created before receptionist tracking: read the creating account from the HMS transaction.
   * Idempotent (an order that already has `orderedBy` is never changed). `fetchTransaction(txId)` returns the HMS document.
   */
  const backfillOrderedBy = async ({ hospitalId, fetchTransaction }) => {
    const summary = { examined: 0, filled: 0, missingTransaction: 0, noCreator: 0 };
    const PAGE = 200;
    for (let skip = 0; ; skip += PAGE) {
      const rows = await store.query("ordersByTime", { startkey: [hospitalId], endkey: [hospitalId, {}], include_docs: true, limit: PAGE, skip });
      for (const r of rows) {
        const d = r.doc;
        if (!d || d.orderedBy) continue;
        summary.examined += 1;
        const tx = await fetchTransaction(d.hmsTransactionId);
        if (!tx) { summary.missingTransaction += 1; continue; }
        if (await fillOrderedBy(d._id, tx)) summary.filled += 1; else summary.noCreator += 1;
      }
      if (rows.length < PAGE) break;
    }
    return summary;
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
  const list = async ({ hospitalId, orderNumber, patientRef, status, orderedBy, limit = 50, skip = 0 }) => {
    const lim = Math.min(Math.max(1, Number(limit) || 50), 200);
    const sk = Math.max(0, Number(skip) || 0);
    let rows;
    if (orderNumber) {
      // Typing just the number is enough: "123", "T123" and "T-123" all find "T-123-2026".
      const short = /^(?:T-?)?(\d+)$/i.exec(String(orderNumber).trim());
      rows = short
        ? await store.query("ordersByOrderNumber", { startkey: [hospitalId, `T-${short[1]}-`], endkey: [hospitalId, `T-${short[1]}-\ufff0`], include_docs: true, limit: lim, skip: sk })
        : await store.query("ordersByOrderNumber", { key: [hospitalId, String(orderNumber)], include_docs: true, limit: lim, skip: sk });
    } else if (orderedBy && !patientRef) {
      // One account's own orders, newest first (index: [hospitalId, accountId, orderedAt]).
      rows = await store.query("ordersByCreator", {
        startkey: [hospitalId, String(orderedBy), {}], endkey: [hospitalId, String(orderedBy)], descending: true, include_docs: true, limit: lim, skip: sk,
      });
    } else if (patientRef && typeof store.searchByPatientRef === "function" && !status) {
      // The patient ID may be typed in part ("BEU-0800" finds THQ-KH-BEU-0800): every order whose patient ID contains it.
      const found = await store.searchByPatientRef("ordersByPatientRef", hospitalId, patientRef, { limit: lim, skip: sk, filter: orderedBy ? (d) => !!(d.orderedBy && d.orderedBy.accountId === String(orderedBy)) : null });
      const out = found.docs; out.total = found.total; out.more = found.more;
      return out;
    } else if (patientRef) {
      rows = await store.query("ordersByPatientRef", {
        startkey: [hospitalId, `${String(patientRef)}￰`, {}], endkey: [hospitalId, String(patientRef)], descending: true, include_docs: true, limit: lim, skip: sk,
      });
    } else {
      rows = await store.query("ordersByTime", {
        startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true, limit: lim, skip: sk,
      });
    }
    let docs = rows.map((r) => r.doc).filter(Boolean);
    if (orderedBy) docs = docs.filter((d) => d.orderedBy && d.orderedBy.accountId === String(orderedBy));
    return status ? docs.filter((d) => d.status === status) : docs;
  };

  const get = async ({ hospitalId, orderId }) => {
    const doc = await store.get(orderId);
    if (!doc || doc.type !== "lms_order" || doc.hospitalId !== hospitalId) return null;   // other hospital = not found
    return doc;
  };

  /** Orders that carry this token number (any desk, any month), newest first; `by` limits them to one account's own orders. */
  const byToken = async ({ hospitalId, token, by }) => {
    if (typeof store.searchByPatientRef !== "function") return [];
    const found = await store.searchByPatientRef("ordersByToken", hospitalId, String(token), { limit: 500, skip: 0, exact: true, filter: by ? (d) => !!(d.orderedBy && d.orderedBy.accountId === String(by)) : null });
    return found.docs.slice().sort((a, b) => String(b.orderedAt || "").localeCompare(String(a.orderedAt || "")));
  };

  /** How many orders one account created (a receptionist's own list), from the index keys; kept for a few seconds. */
  const ownCounts = new Map();
  const totalFor = async (hospitalId, accountId) => {
    if (typeof store.countByRef === "function") return store.countByRef("ordersByCreator", hospitalId, String(accountId));     // in-memory list, always up to date
    const k = `${hospitalId}|${accountId}`; const hit = ownCounts.get(k);
    if (hit && Date.now() - hit.at < 15000) return hit.n;
    const rows = await store.query("ordersByCreator", { startkey: [hospitalId, String(accountId)], endkey: [hospitalId, String(accountId), {}] });
    ownCounts.set(k, { at: Date.now(), n: rows.length }); return rows.length;
  };

  /** All orders in the laboratory (for the unfiltered list's "N of TOTAL"). */
  const total = () => store.viewTotal("ordersByTime");
  return { syncFromTransaction, syncSafe, reconcile, list, byToken, total, totalFor, get, backfillOrderedBy };
};

module.exports = { createOrderService, isLabTransaction, orderIdFor, fingerprintOf, buildOrder, deskIdOf, orderedByOf, accountCodeOf, STATUS, ORDER_PREFIX };
