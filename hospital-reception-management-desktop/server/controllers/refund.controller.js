/**
 * Fee-model refunds (government-hospital model).
 *
 * Replaces the inherited pharmacy/stock refund controller (items, batches, restocking) — none of
 * which exists in the fee-only model. A refund here is money handed back against a recorded fee
 * transaction, performed only by Super Admin / Medical Superintendent / Accountant, always partial-
 * or-full against what was actually COLLECTED at the desk (never the scheme's receivable — a card
 * scheme is unbilled through the claims workflow, not refunded at a desk).
 *
 * Integrity model:
 *  - The refund DB is the source of truth: the refundable amount is (collected − Σ completed
 *    refunds read from the DB), so a lost denormalization stamp can never re-open headroom.
 *  - Refund docs are append-only; a mistake is corrected by VOIDING the refund (kept, stamped),
 *    never by deleting it.
 *  - Same duplicate protection as fee creation: a client idempotency key becomes the refund _id, so
 *    a retried/double-clicked refund cannot pay out twice; an over-refund race is compensated by a
 *    post-write re-check that voids the loser.
 *  - Every refund/void is also written to the append-only audit trail (utils/audit).
 */
const { v4: uuidv4 } = require("uuid");
const { dbTransactions, dbRefund, dbRefundRef } = require("../db/config");
const { canRefund } = require("../utils/txPolicy");
const { appendAudit } = require("../utils/audit");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");
const { collectedLaterOf } = require("../utils/balance");

const getScopeKey = (user) => (user.role === "admin" ? user._id : user.adminId);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// How the money goes back to the patient. "cash" at the desk; the two transfer methods carry a
// reference, mirroring how the fee itself was recorded.
const REFUND_METHODS = new Set(["cash", "bank_transfer", "digital_wallet"]);

/** Sequential human refund number R-<n>-<year> — same counter pattern as receipt numbers. */
const generateRefundRef = async () => {
  try {
    let last = 0;
    let doc = { _id: "id_counter", last_refund_ref: 0 };
    try {
      const result = await dbRefundRef.query("refund_ref/latestRefundRef");
      if (result.rows.length > 0) {
        last = Number(result.rows[0].value) || 0;
        doc = await dbRefundRef.get("id_counter");
      }
    } catch (e) {
      if (e.status !== 404 && e.statusCode !== 404) throw e;
    }
    const next = (Number(doc.last_refund_ref) || last) + 1;
    doc.last_refund_ref = next;
    await dbRefundRef.put(doc);
    return `R-${next}-${new Date().getFullYear()}`;
  } catch (err) {
    if (err.status === 409 || err.statusCode === 409) return generateRefundRef();
    logError("REFUND CONTROLLER - REF: ", err.message);
    // A refund must never fail for want of a pretty number.
    return `R-${uuidv4().slice(0, 8)}`;
  }
};

/** Money actually received on this visit (at the desk, plus later balance payments) — the only pool a refund can come from. */
const collectedOf = (tx) => {
  const collected = tx?.fee?.collected;
  const atBilling = collected != null ? Number(collected) || 0 : Number(tx?.paidAmount) || 0;
  return atBilling + collectedLaterOf(tx);
};

/** All refund docs ever issued against one transaction (completed and voided). */
const refundsFor = async (adminId, transactionId) => {
  const r = await dbRefund.query("refunds/byAdminAndTransaction", {
    key: [adminId, transactionId],
    include_docs: true,
  });
  // The view emits the doc as its value (legacy shape) — prefer include_docs but accept either.
  return r.rows.map((row) => row.doc || row.value).filter(Boolean);
};

const completedTotal = (refunds) =>
  refunds.filter((r) => r.status === "completed").reduce((s, r) => s + (Number(r.amount) || 0), 0);

/**
 * Re-stamp the denormalized refund summary on the transaction (409-retried). The refund DB stays
 * authoritative; this stamp is what lists/slips read without a second query.
 */
const stampTransaction = async (transactionId, adminId, actor) => {
  const refunds = await refundsFor(adminId, transactionId);
  const total = completedTotal(refunds);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const tx = await dbTransactions.get(transactionId);
      const collected = collectedOf(tx);
      const fully = collected > 0 && total >= collected;
      const updated = {
        ...tx,
        refundedTotal: total,
        refunds: refunds
          .filter((r) => r.status === "completed")
          .map((r) => ({ refundId: r.refundId, amount: r.amount, reason: r.reason, method: r.method, at: r.createdAt, by: r.refundedBy?.name || "" })),
        // A fully refunded fee surfaces under the "refund" tab; a partial one stays "paid" and shows
        // its refundedTotal. Void/delete are corrections of the RECORD and always win.
        status: tx.status === "void" || tx.status === "delete" ? tx.status : fully ? "refund" : "paid",
        updatedAt: new Date().toISOString(),
      };
      await dbTransactions.put(updated);
      return updated;
    } catch (e) {
      if (e.status !== 409 && e.statusCode !== 409) throw e;
    }
  }
  logError("REFUND CONTROLLER - STAMP: ", `could not stamp tx ${transactionId} after retries`);
  return null;
};

/**
 * POST /transactions/:id/refunds — refund part or all of the collected amount.
 * Body: { amount, reason, method?, paymentRef?, clientRequestId? }
 */
const createRefund = async (req, res) => {
  try {
    if (!canRefund(req.user)) {
      return res.status(403).json({ message: "You are not allowed to refund. Ask an Accountant or the Medical Superintendent." });
    }
    const adminId = getScopeKey(req.user);
    const { id } = req.params;
    const { amount, reason = "", method = "cash", paymentRef = "", clientRequestId = "" } = req.body || {};

    // ---- Idempotent replay (same scheme as fee creation — the key becomes the refund _id).
    let requestKey = UUID_RE.test(`${clientRequestId}`.trim()) ? `${clientRequestId}`.trim().toLowerCase() : null;
    if (requestKey) {
      try {
        const existing = await dbRefund.get(requestKey);
        if (existing && existing.adminId === adminId) {
          return res.status(200).json({ message: "Refund already recorded (duplicate request ignored)", refund: existing, duplicate: true });
        }
        requestKey = null;
      } catch (e) {
        if (e.status !== 404 && e.statusCode !== 404) throw e;
      }
    }

    // ---- Load and vet the transaction.
    let tx;
    try {
      tx = await dbTransactions.get(id);
    } catch (e) {
      if (e.status === 404 || e.statusCode === 404) return res.status(404).json({ message: "Transaction not found" });
      throw e;
    }
    if (tx.adminId !== adminId) return res.status(404).json({ message: "Transaction not found" });
    if (tx.status === "void") return res.status(400).json({ message: "A voided fee has no money to refund." });
    if (tx.status === "delete") return res.status(400).json({ message: "A deleted record cannot be refunded." });
    if (tx.status === "pending") return res.status(400).json({ message: "This transaction was never collected." });

    const collected = collectedOf(tx);
    if (collected <= 0) {
      return res.status(400).json({ message: "Nothing was collected at the desk on this visit — there is no cash to refund. (A card-scheme amount is corrected through Health Card claims, not a desk refund.)" });
    }

    const existingRefunds = await refundsFor(adminId, tx._id);
    const already = completedTotal(existingRefunds);
    const refundable = Math.max(0, collected - already);

    const amt = Math.round(Number(amount) * 100) / 100;
    const why = `${reason || ""}`.trim();
    if (!why) return res.status(400).json({ message: "A refund reason is required." });
    if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ message: "Enter a refund amount greater than zero." });
    if (amt > refundable) {
      return res.status(400).json({
        message: refundable === 0
          ? "This transaction is already fully refunded."
          : `Only ${refundable} is refundable (collected ${collected}, already refunded ${already}).`,
        refundable,
      });
    }
    const payMethod = REFUND_METHODS.has(`${method}`) ? `${method}` : "cash";

    // ---- Record the refund (append-only).
    const refundRef = await generateRefundRef();
    const nowIso = new Date().toISOString();
    const refundDoc = {
      _id: requestKey || uuidv4(),
      type: "refund",
      refundId: refundRef,
      transactionId: tx._id,
      receiptNumber: tx.receiptNumber || tx.orderNumber || "",
      patient_id: tx.patient_id || "",
      patient_name: tx.patient_name || "",
      patient_ref: tx.patient_ref || "",
      category: tx.category || null,
      amount: amt,
      reason: why,
      method: payMethod,
      paymentRef: payMethod !== "cash" ? `${paymentRef || ""}`.trim() : "",
      status: "completed",
      adminId,
      refundedBy: {
        _id: req.user._id,
        name: req.user.name || req.user.fullName || req.user.username || req.user.email || "",
        role: req.user.role === "admin" ? "superadmin" : req.user.staffRole || "",
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    try {
      await dbRefund.put(refundDoc);
    } catch (e) {
      if ((e.status === 409 || e.statusCode === 409) && requestKey) {
        const existing = await dbRefund.get(requestKey);
        return res.status(200).json({ message: "Refund already recorded (duplicate request ignored)", refund: existing, duplicate: true });
      }
      throw e;
    }

    // ---- Over-refund race compensation: two parallel refunds may both have read the same headroom.
    // Re-read the committed total; if this write pushed it over the collected amount, void OURS.
    const afterRefunds = await refundsFor(adminId, tx._id);
    if (completedTotal(afterRefunds) > collected) {
      const mine = { ...refundDoc, _rev: (await dbRefund.get(refundDoc._id))._rev, status: "voided", voidReason: "Concurrent refund exceeded the refundable amount", voidedAt: new Date().toISOString() };
      await dbRefund.put(mine);
      return res.status(409).json({ message: "Another refund on this transaction was recorded at the same time — the refundable amount changed. Check the transaction and try again if money is still owed." });
    }

    // ---- Denormalize onto the transaction + audit + live refresh.
    const updatedTx = await stampTransaction(tx._id, adminId, req.user);
    await appendAudit({
      adminId,
      user: req.user,
      action: "transaction.refund",
      target: { type: "transaction", id: tx._id, ref: tx.receiptNumber || "" },
      reason: why,
      before: { refundedTotal: already, status: tx.status },
      after: { refundedTotal: already + amt, status: updatedTx?.status || tx.status },
      meta: { refundId: refundRef, amount: amt, method: payMethod, collected },
    });
    try { eventBus.broadcast("transactions"); } catch (e) { /* non-fatal */ }

    return res.status(201).json({
      message: "Refund recorded",
      refund: refundDoc,
      transaction: updatedTx || tx,
      refundable: Math.max(0, refundable - amt),
    });
  } catch (err) {
    logError("REFUND CONTROLLER - CREATE: ", err.message);
    console.error(err);
    return res.status(500).json({ message: "Could not record the refund." });
  }
};

/** GET /transactions/:id/refunds — refund history of one transaction (any tenant user; read-only). */
const getRefundsForTransaction = async (req, res) => {
  try {
    const adminId = getScopeKey(req.user);
    const refunds = await refundsFor(adminId, req.params.id);
    refunds.sort((a, b) => `${a.createdAt}`.localeCompare(`${b.createdAt}`));
    const tx = await dbTransactions.get(req.params.id).catch(() => null);
    const collected = tx && tx.adminId === adminId ? collectedOf(tx) : 0;
    const already = completedTotal(refunds);
    return res.status(200).json({
      refunds,
      collected,
      refunded: already,
      refundable: Math.max(0, collected - already),
    });
  } catch (err) {
    logError("REFUND CONTROLLER - LIST FOR TX: ", err.message);
    return res.status(500).json({ message: "Could not load refunds." });
  }
};

/** GET /refunds?startDate&endDate&page&rows — tenant refund ledger (feeds financial reports). */
const listRefunds = async (req, res) => {
  try {
    const adminId = getScopeKey(req.user);
    const start = req.query.startDate ? `${req.query.startDate}` : "";
    const end = req.query.endDate ? `${req.query.endDate}` : "￰";
    const page = Math.max(0, parseInt(req.query.page, 10) || 0);
    const rows = Math.min(500, Math.max(1, parseInt(req.query.rows, 10) || 50));

    const r = await dbRefund.query("refunds/byAdminAndDate", {
      startkey: [adminId, start],
      endkey: [adminId, end + "￰"],
      include_docs: true,
    });
    const all = r.rows.map((row) => row.doc).filter(Boolean).reverse(); // newest first
    const completed = all.filter((d) => d.status === "completed");
    return res.status(200).json({
      refunds: all.slice(page * rows, (page + 1) * rows),
      totalRefunds: all.length,
      totals: {
        count: completed.length,
        amount: completed.reduce((s, d) => s + (Number(d.amount) || 0), 0),
      },
    });
  } catch (err) {
    logError("REFUND CONTROLLER - LIST: ", err.message);
    return res.status(500).json({ message: "Could not load refunds." });
  }
};

/** POST /refunds/:refundId/void — cancel a recorded refund (kept + stamped, never deleted). */
const voidRefund = async (req, res) => {
  try {
    if (!canRefund(req.user)) {
      return res.status(403).json({ message: "You are not allowed to void refunds." });
    }
    const adminId = getScopeKey(req.user);
    const key = `${req.params.refundId || ""}`;
    const why = `${(req.body && req.body.reason) || ""}`.trim();
    if (!why) return res.status(400).json({ message: "A reason is required to void a refund." });

    // Accept either the doc _id or the human R-n-year number.
    let doc = await dbRefund.get(key).catch(() => null);
    if (!doc) {
      const r = await dbRefund.query("refunds/byAdminAndRefundId", { key: [adminId, key], include_docs: true });
      doc = r.rows.map((x) => x.doc || x.value).filter(Boolean)[0] || null;
    }
    if (!doc || doc.adminId !== adminId || doc.type !== "refund") return res.status(404).json({ message: "Refund not found" });
    if (doc.status === "voided") return res.status(400).json({ message: "This refund is already voided." });

    const updated = {
      ...doc,
      status: "voided",
      voidReason: why,
      voidedBy: { _id: req.user._id, name: req.user.name || req.user.username || "", role: req.user.role === "admin" ? "superadmin" : req.user.staffRole || "" },
      voidedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await dbRefund.put(updated);

    const updatedTx = await stampTransaction(doc.transactionId, adminId, req.user);
    await appendAudit({
      adminId,
      user: req.user,
      action: "refund.void",
      target: { type: "refund", id: doc._id, ref: doc.refundId },
      reason: why,
      before: { status: "completed", amount: doc.amount },
      after: { status: "voided" },
      meta: { transactionId: doc.transactionId, receiptNumber: doc.receiptNumber },
    });
    try { eventBus.broadcast("transactions"); } catch (e) { /* non-fatal */ }

    return res.status(200).json({ message: "Refund voided", refund: updated, transaction: updatedTx });
  } catch (err) {
    logError("REFUND CONTROLLER - VOID: ", err.message);
    return res.status(500).json({ message: "Could not void the refund." });
  }
};

module.exports = { createRefund, getRefundsForTransaction, listRefunds, voidRefund };
