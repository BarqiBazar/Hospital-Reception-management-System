/**
 * CARD-SCHEME CLAIMS — the accountant's ledger of money owed by a Health Card programme.
 *
 * Claims are RAISED BY THE SERVER when a visit is recorded (see transaction.controller · raiseClaim),
 * never posted by a client: a claim is a demand for public money, so nothing outside this process may
 * invent one. What the accountant does here is move existing claims through their lifecycle — submit a
 * batch, record what the scheme paid, refund a patient who fronted the money for an inactive card.
 *
 * The rules live in utils/claims.js (states, legal transitions, what a shortfall refunds); this file is
 * the plumbing: scope, validation, persistence, and an audit line on every change.
 */

const { v4: uuidv4 } = require("uuid");
const { dbClaims, dbTransactionsRef } = require("../db/config");
const { logError } = require("../utils/logger");
const { idMatches } = require("../utils/patientId");
const eventBus = require("../utils/eventBus");
const {
  CLAIM_STATUSES, OPEN_STATUSES, canTransition, statusAfterReceipt, refundableAmount, historyEntry,
} = require("../utils/claims");

const { canRefund } = require("../utils/txPolicy");

const scopeOf = (user) => (user.role === "admin" ? user._id : user.adminId);
const num = (n) => Math.max(0, Math.round(Number(n) || 0));
const announce = () => { try { eventBus.broadcast("claims"); } catch (e) { /* non-fatal */ } };

/**
 * C-000123. Same counter-doc + 409-retry pattern as the transaction ref, in the same counter database,
 * under its own key so it cannot disturb the transaction numbering.
 */
const generateClaimRef = async () => {
  const _id = "claim_counter";
  try {
    let doc;
    try { doc = await dbTransactionsRef.get(_id); }
    catch (e) { doc = { _id, last_claim_ref: 0 }; }
    const next = (Number(doc.last_claim_ref) || 0) + 1;
    await dbTransactionsRef.put({ ...doc, last_claim_ref: next });
    return `C-${String(next).padStart(6, "0")}`;
  } catch (err) {
    if (err.status === 409 || err.statusCode === 409) return generateClaimRef();
    // A claim without a pretty number is still a claim — never lose the money over a counter.
    return `C-${uuidv4().slice(0, 8).toUpperCase()}`;
  }
};

/** Loads claims by id, refusing anything outside the caller's hospital. */
const loadScoped = async (owner, ids) => {
  const out = [];
  for (const id of ids) {
    try {
      const doc = await dbClaims.get(id);
      if (doc && doc.type === "claim" && doc.adminId === owner) out.push(doc);
    } catch (e) { /* gone or not ours — skipped, and reported as `missed` */ }
  }
  return out;
};

/**
 * Applies one state change to many claims, writing history and reporting per-claim failures instead of
 * failing the batch: an accountant marking 40 claims received must not lose 39 to one bad row.
 */
const applyBulk = async (req, res, { ids, to, mutate, label }) => {
  const owner = scopeOf(req.user);
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!list.length) return res.status(400).json({ message: "Select at least one claim." });

  const claims = await loadScoped(owner, list);
  const missed = list.length - claims.length;
  const updated = [];
  const refused = [];

  for (const claim of claims) {
    const target = typeof to === "function" ? to(claim) : to;
    if (!canTransition(claim.status, target)) {
      refused.push({ claimRef: claim.claimRef, from: claim.status, reason: `cannot go from ${claim.status} to ${target}` });
      continue;
    }
    const patch = (typeof mutate === "function" ? mutate(claim) : {}) || {};
    updated.push({
      ...claim,
      ...patch,
      status: target,
      history: [...(claim.history || []), historyEntry(claim.status, target, req.user, patch.$note || label)],
      updatedAt: new Date().toISOString(),
      $note: undefined,
    });
  }

  if (updated.length) await dbClaims.bulkDocs(updated.map(({ $note, ...d }) => d));
  announce();
  return res.status(200).json({
    message: `${updated.length} claim${updated.length === 1 ? "" : "s"} updated.`,
    updated: updated.length,
    refused,
    missed,
  });
};

/**
 * GET /claims — the working list.
 * Filters by status (or the "open"/"all" shorthands), date range and free text, paginated in memory
 * over an indexed status/date range rather than over the whole ledger.
 */
const listClaims = async (req, res) => {
  try {
    const owner = scopeOf(req.user);
    const { status = "all", from = "", to = "", search = "", skip = 0, limit = 50 } = req.query;

    const wanted = status === "all" ? CLAIM_STATUSES
      : status === "open" ? OPEN_STATUSES
        : CLAIM_STATUSES.includes(status) ? [status] : CLAIM_STATUSES;

    let rows = [];
    for (const s of wanted) {
      const r = await dbClaims.query("claims/byStatus", {
        startkey: [owner, s, ""], endkey: [owner, s, {}], include_docs: true,
      });
      rows = rows.concat(r.rows.map((x) => x.doc).filter(Boolean));
    }

    const term = `${search}`.trim().toLowerCase();
    const filtered = rows.filter((c) => {
      if (from && (c.visitDate || "") < from) return false;
      if (to && (c.visitDate || "") > to) return false;
      if (!term) return true;
      if (idMatches(c.patient?.patient_id, term)) return true;
      return [c.claimRef, c.receiptNumber, c.patient?.name, c.card?.number, c.batch?.ref]
        .filter(Boolean).join(" ").toLowerCase().includes(term);
    });

    // Newest first — an accountant works today's money, then last week's.
    filtered.sort((a, b) => `${b.createdAt || ""}`.localeCompare(`${a.createdAt || ""}`));

    const start = Number(skip) || 0;
    const size = Math.min(200, Math.max(1, Number(limit) || 50));
    return res.status(200).json({
      claims: filtered.slice(start, start + size),
      total: filtered.length,
      totalAmount: filtered.reduce((s, c) => s + num(c.amount), 0),
    });
  } catch (err) {
    logError("CLAIM CONTROLLER - LIST: ", err);
    return res.status(500).json({ message: "Could not load claims." });
  }
};

/** GET /claims/summary — the tiles: what is owed, what is awaiting money, what a patient is owed. */
const claimSummary = async (req, res) => {
  try {
    const owner = scopeOf(req.user);
    const r = await dbClaims.query("claims/totalsByStatus", {
      startkey: [owner], endkey: [owner, {}], group: true, reduce: true,
    });
    const byStatus = r.rows.reduce((acc, row) => ({ ...acc, [row.key[1]]: num(row.value) }), {});
    const counts = await dbClaims.query("claims/byStatus", { startkey: [owner], endkey: [owner, {}], reduce: false });
    const countByStatus = counts.rows.reduce((acc, row) => {
      const s = row.key[1];
      return { ...acc, [s]: (acc[s] || 0) + 1 };
    }, {});
    return res.status(200).json({
      byStatus,
      countByStatus,
      // The three numbers the accountant actually watches.
      outstanding: num(byStatus.pending),
      awaiting: num(byStatus.submitted),
      refundsDue: num(byStatus.refund_due),
    });
  } catch (err) {
    logError("CLAIM CONTROLLER - SUMMARY: ", err);
    return res.status(500).json({ message: "Could not load the claim summary." });
  }
};

/**
 * GET /claims/day?date=YYYY-MM-DD — one day's card-scheme activity, for the day-end closing.
 *
 * The number that matters here is `refundsPaid`: real cash that left the drawer today for visits that
 * may have happened months ago. It is NOT desk takings and belongs to no receptionist, so the closing
 * screen shows it as its own hospital-level line rather than folding it into anyone's cash.
 */
const claimDay = async (req, res) => {
  try {
    const owner = scopeOf(req.user);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || "") ? req.query.date : new Date().toISOString().slice(0, 10);

    const refunds = await dbClaims.query("claims/refundsByDate", {
      key: [owner, date], include_docs: true, reduce: false,
    });
    const refundDocs = refunds.rows.map((r) => r.doc).filter(Boolean);

    const raised = await dbClaims.query("claims/byDate", { key: [owner, date], include_docs: true, reduce: false });
    const raisedDocs = raised.rows.map((r) => r.doc).filter(Boolean).filter((c) => c.status !== "voided");

    return res.status(200).json({
      date,
      // Cash out of the drawer today.
      refundsPaid: refundDocs.reduce((s, c) => s + num(c.refund?.amount), 0),
      refundCount: refundDocs.length,
      refunds: refundDocs.map((c) => ({
        claimRef: c.claimRef, patient: c.patient?.name || "", amount: num(c.refund?.amount),
        slipRef: c.refund?.slipRef || "", by: c.refund?.by || "", visitDate: c.visitDate,
      })),
      // Claims this day's visits created — money owed to the hospital, which is not in the drawer.
      raisedAmount: raisedDocs.reduce((s, c) => s + num(c.amount), 0),
      raisedCount: raisedDocs.length,
      // Of those, the ones the patient fronted because their card was not active.
      patientFundedAmount: raisedDocs.filter((c) => c.fundedBy === "patient").reduce((s, c) => s + num(c.amount), 0),
    });
  } catch (err) {
    logError("CLAIM CONTROLLER - DAY: ", err);
    return res.status(500).json({ message: "Could not load the day's claim activity." });
  }
};

/** POST /claims/submit — send a batch to the scheme. */
const submitClaims = async (req, res) => {
  if (!canRefund(req.user)) {
    return res.status(403).json({ message: "Only an Accountant, the Medical Superintendent or the Super Admin may do this." });
  }
  const ref = `${req.body?.batchRef || ""}`.trim();
  if (!ref) return res.status(400).json({ message: "A batch reference is required — it is how the scheme's reply is matched back." });
  const submittedAt = `${req.body?.submittedAt || ""}`.trim() || new Date().toISOString();
  return applyBulk(req, res, {
    ids: req.body?.ids,
    to: "submitted",
    label: `Submitted in batch ${ref}`,
    mutate: () => ({ batch: { ref, submittedAt, by: req.user.name || req.user.username || req.user._id } }),
  }).catch((err) => {
    logError("CLAIM CONTROLLER - SUBMIT: ", err);
    return res.status(500).json({ message: "Could not submit the claims." });
  });
};

/**
 * POST /claims/receive — record what the scheme actually paid.
 *
 * `amount` is optional and per-claim: absent means "paid in full". A short payment is recorded as it
 * is, and the claim still moves on — the shortfall is visible rather than rounded away.
 */
const receiveClaims = async (req, res) => {
  if (!canRefund(req.user)) {
    return res.status(403).json({ message: "Only an Accountant, the Medical Superintendent or the Super Admin may do this." });
  }
  const receivedAt = `${req.body?.receivedAt || ""}`.trim() || new Date().toISOString();
  const paymentRef = `${req.body?.paymentRef || ""}`.trim();
  const amounts = req.body?.amounts && typeof req.body.amounts === "object" ? req.body.amounts : {};
  return applyBulk(req, res, {
    ids: req.body?.ids,
    to: (claim) => statusAfterReceipt(claim),
    label: "Received from the scheme",
    mutate: (claim) => {
      const asked = amounts[claim._id];
      const amount = asked === undefined || asked === null || asked === "" ? num(claim.amount) : num(asked);
      const short = num(claim.amount) - amount;
      return {
        receipt: { amount, receivedAt, ref: paymentRef, by: req.user.name || req.user.username || req.user._id },
        $note: short > 0 ? `Received Rs ${amount} of Rs ${num(claim.amount)} — short by Rs ${short}` : `Received Rs ${amount}`,
      };
    },
  }).catch((err) => {
    logError("CLAIM CONTROLLER - RECEIVE: ", err);
    return res.status(500).json({ message: "Could not record the receipt." });
  });
};

/**
 * POST /claims/:id/refund — hand a patient back the money they fronted for an inactive card.
 *
 * Cash leaves the drawer here, for a visit that may be months old, to someone who is only entitled to
 * it because of that one visit. So the caller must quote the RECEIPT NUMBER off the patient's slip and
 * it must match this claim. That is why the slip carries the receipt number and no refund wording: the
 * number is the thing that proves which visit is being refunded, and it cannot be guessed from the
 * patient's name.
 *
 * Checked HERE, not only in the dialog: a screen can be bypassed, and this is public money.
 */
const refundClaim = async (req, res) => {
  try {
  if (!canRefund(req.user)) {
    return res.status(403).json({ message: "Only an Accountant, the Medical Superintendent or the Super Admin may do this." });
  }
    const owner = scopeOf(req.user);
    const [claim] = await loadScoped(owner, [req.params.id]);
    if (!claim) return res.status(404).json({ message: "Claim not found." });
    if (!canTransition(claim.status, "refunded")) {
      return res.status(400).json({ message: `A claim that is "${claim.status}" cannot be refunded.` });
    }

    const quoted = `${req.body?.receiptNumber || ""}`.trim().toLowerCase();
    const expected = `${claim.receiptNumber || ""}`.trim().toLowerCase();
    if (!quoted) {
      return res.status(400).json({ message: "Enter the receipt number from the patient's slip before paying a refund.", field: "receiptNumber" });
    }
    if (expected && quoted !== expected) {
      return res.status(400).json({
        message: `That receipt number does not belong to this claim. The patient's slip should read ${claim.receiptNumber}.`,
        field: "receiptNumber",
      });
    }
    const refundInFull = !!req.body?.refundInFull;
    const amount = refundableAmount(claim, { refundInFull });
    if (amount <= 0) return res.status(400).json({ message: "Nothing was received for this claim, so there is nothing to refund yet." });

    const shortfall = num(claim.amount) - num(claim.receipt?.amount);
    const doc = {
      ...claim,
      status: "refunded",
      refund: {
        amount,
        paidAt: new Date().toISOString(),
        by: req.user.name || req.user.username || req.user._id,
        byId: req.user._id,
        method: "cash",
        // The patient signs for it; the slip number ties the drawer to the signature.
        slipRef: `${req.body?.slipRef || ""}`.trim(),
        // The receipt the accountant read off the patient's slip — the evidence they had it in hand.
        verifiedReceipt: `${req.body?.receiptNumber || ""}`.trim(),
        // Recorded openly: the hospital chose to cover what the scheme did not pay.
        absorbed: refundInFull && shortfall > 0 ? shortfall : 0,
      },
      history: [
        ...(claim.history || []),
        historyEntry(claim.status, "refunded", req.user,
          refundInFull && shortfall > 0
            ? `Refunded Rs ${amount} in full — hospital absorbed Rs ${shortfall}`
            : `Refunded Rs ${amount} to the patient`),
      ],
      updatedAt: new Date().toISOString(),
    };
    await dbClaims.put(doc);
    announce();
    return res.status(200).json({ message: `Rs ${amount} refunded to ${claim.patient?.name || "the patient"}.`, claim: doc });
  } catch (err) {
    logError("CLAIM CONTROLLER - REFUND: ", err);
    return res.status(500).json({ message: "Could not record the refund." });
  }
};

/** POST /claims/reject — the scheme refused it. Recoverable: a fixed claim can be resubmitted. */
const rejectClaims = async (req, res) => {
  if (!canRefund(req.user)) {
    return res.status(403).json({ message: "Only an Accountant, the Medical Superintendent or the Super Admin may do this." });
  }
  return applyBulk(req, res, {
    ids: req.body?.ids,
    to: "rejected",
    label: `Rejected by the scheme${req.body?.reason ? ` — ${req.body.reason}` : ""}`,
    mutate: () => ({ $note: `Rejected by the scheme${req.body?.reason ? ` — ${req.body.reason}` : ""}` }),
  }).catch((err) => {
    logError("CLAIM CONTROLLER - REJECT: ", err);
    return res.status(500).json({ message: "Could not reject the claims." });
  });
};

/** POST /claims/write-off — stop chasing it. A reason is required; this is public money. */
const writeOffClaims = async (req, res) => {
  if (!canRefund(req.user)) {
    return res.status(403).json({ message: "Only an Accountant, the Medical Superintendent or the Super Admin may do this." });
  }
  const reason = `${req.body?.reason || ""}`.trim();
  if (!reason) return res.status(400).json({ message: "A reason is required to write off a claim." });
  return applyBulk(req, res, {
    ids: req.body?.ids,
    to: "written_off",
    label: `Written off — ${reason}`,
    mutate: () => ({ $note: `Written off — ${reason}` }),
  }).catch((err) => {
    logError("CLAIM CONTROLLER - WRITE OFF: ", err);
    return res.status(500).json({ message: "Could not write off the claims." });
  });
};

/** GET /claims/patient/:patientRef — everything outstanding for one patient, for the desk. */
const claimsForPatient = async (req, res) => {
  try {
    const owner = scopeOf(req.user);
    const r = await dbClaims.query("claims/byPatient", {
      startkey: [owner, req.params.patientRef, ""], endkey: [owner, req.params.patientRef, {}], include_docs: true,
    });
    const claims = r.rows.map((x) => x.doc).filter(Boolean).reverse();
    return res.status(200).json({
      claims,
      // What this patient is owed right now — the desk can tell them when they ask.
      refundDue: claims.filter((c) => c.status === "refund_due").reduce((s, c) => s + refundableAmount(c), 0),
    });
  } catch (err) {
    logError("CLAIM CONTROLLER - BY PATIENT: ", err);
    return res.status(500).json({ message: "Could not load the patient's claims." });
  }
};

module.exports = {
  generateClaimRef,
  listClaims,
  claimSummary,
  claimDay,
  submitClaims,
  receiveClaims,
  refundClaim,
  rejectClaims,
  writeOffClaims,
  claimsForPatient,
};
