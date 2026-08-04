/**
 * CARD-SCHEME CLAIMS — the money the hospital is owed by a card programme, and what happens to it.
 *
 * A visit priced against a Health Card produces a claim. There are TWO kinds, and telling them apart
 * is the whole reason this ledger exists:
 *
 *   fundedBy: "programme"  the card was active. The patient walked out paying nothing; the scheme owes
 *                          the hospital. Money received is the hospital's INCOME.
 *   fundedBy: "patient"    the card was not active. The patient paid at the desk so they could be
 *                          treated, and the hospital is chasing the scheme ON THEIR BEHALF. Money
 *                          received is NOT income — it is REFUNDED to the patient.
 *
 * The lifecycle, and nothing may skip a step:
 *
 *   pending ──submit──▶ submitted ──receive──▶ received ──┬─▶ settled              (programme-funded)
 *      │                    │                             └─▶ refund_due ─▶ refunded  (patient-funded)
 *      └────────────────────┴──▶ rejected / written_off / voided
 *
 * `voided` is for a visit that was cancelled — the claim stops existing as money without vanishing
 * from the audit trail.
 */

const CLAIM_STATUSES = [
  "pending",      // raised at the desk, not yet sent to the scheme
  "submitted",    // sent to the scheme in a batch, awaiting payment
  "received",     // the scheme paid (fully or in part)
  "settled",      // programme-funded and banked — nothing further to do
  "refund_due",   // patient-funded and paid by the scheme — the patient is owed their money back
  "refunded",     // the patient has been paid back
  "rejected",     // the scheme refused it
  "written_off",  // the hospital gave up on it (or absorbed a shortfall)
  "voided",       // the visit behind it was cancelled
];

const OPEN_STATUSES = ["pending", "submitted"];                 // still chasing the scheme
const CLOSED_STATUSES = ["settled", "refunded", "rejected", "written_off", "voided"];

/**
 * What each status is ALLOWED to become. Anything else is a bug or a stale screen, and is refused.
 *
 * Note that receiving the money does not leave a claim sitting at "received": the payment arriving IS
 * the moment it resolves, and WHO funded it decides where — the hospital's books (settled) or the
 * patient's hand (refund_due). "received" is kept as a legal state only for data written before that,
 * so nothing in the ledger becomes unmovable.
 */
const TRANSITIONS = {
  pending: ["submitted", "received", "settled", "refund_due", "rejected", "written_off", "voided"],
  // Receiving without submitting happens (the scheme pays an old batch nobody recorded) — allowed, and
  // the audit trail shows the skip. Going BACK to pending is not: money does not un-arrive.
  submitted: ["received", "settled", "refund_due", "rejected", "written_off", "voided", "pending"],
  received: ["settled", "refund_due", "written_off"],
  refund_due: ["refunded", "written_off"],
  settled: [],
  refunded: [],
  rejected: ["submitted", "written_off"],   // resubmit after fixing the paperwork
  written_off: [],
  voided: [],
};

const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);

const num = (n) => Math.max(0, Math.round(Number(n) || 0));

/**
 * Where a received claim lands: the hospital's books, or the patient's hand.
 * This is the one decision the whole feature exists to get right.
 */
const statusAfterReceipt = (claim) => (claim?.fundedBy === "patient" ? "refund_due" : "settled");

/**
 * WHAT THE PATIENT GETS BACK when the scheme pays less than was claimed.
 *
 * Default: refund what actually arrived — the hospital cannot hand over money it never received.
 * `refundInFull` is the accountant deliberately absorbing the shortfall, which is recorded as a
 * write-off note on the claim rather than hidden inside a bigger refund.
 */
const refundableAmount = (claim, { refundInFull = false } = {}) => {
  const paid = num(claim?.fee ?? claim?.amount);
  const received = num(claim?.receipt?.amount);
  return refundInFull ? paid : Math.min(paid, received);
};

/** One line of history. Every state change writes one — an exemption must be answerable months later. */
const historyEntry = (from, to, user, note) => ({
  at: new Date().toISOString(),
  by: user?.name || user?.username || user?._id || "",
  byId: user?._id || "",
  from,
  to,
  note: `${note || ""}`,
});

/**
 * Builds the claim for ONE visit.
 *
 * A visit is one claim, not one per line: the scheme is billed per patient visit, and that is what the
 * receipt number identifies. `fee.programme` and `fee.recovery` can never both be non-zero for the
 * same visit — the card is either honoured or it is not — so the amount is unambiguous.
 *
 * @returns the claim doc, or null when this visit owes nobody anything.
 */
const claimFromTransaction = (txn, { claimRef, user }) => {
  if (!txn) return null;
  const programme = num(txn.fee?.programme);
  const recovery = num(txn.fee?.recovery);
  const amount = programme || recovery;
  if (!amount) return null;

  const nowIso = new Date().toISOString();
  return {
    type: "claim",
    claimRef,
    adminId: txn.adminId,
    // What this claim is against.
    transactionId: txn._id,
    receiptNumber: txn.receiptNumber || txn.orderNumber || "",
    visitDate: (txn.createdAt || nowIso).slice(0, 10),
    service: txn.category?.code || "general",
    serviceName: txn.category?.name || "",
    opd: txn.opd?.name || "",
    patient: {
      patient_id: txn.patient_ref || txn.patient_id || "",
      name: txn.patient_name || "",
      phone: txn.patient_phone || "",
      cnic: txn.patient_cnic || "",
    },
    card: {
      number: txn.healthCard?.number || txn.patient_card || "",
      holder: txn.healthCard?.beneficiary || txn.patient_card_holder || "",
      // The status the visit was PRICED under — a later reactivation must not rewrite this history.
      status: txn.healthCard?.status || "unknown",
    },
    amount,
    // Kept apart from `amount` so a partial receipt can never quietly redefine what was claimed.
    fee: amount,
    fundedBy: programme ? "programme" : "patient",
    status: "pending",
    batch: null,
    receipt: null,
    refund: null,
    history: [historyEntry("", "pending", user, programme ? "Raised — scheme billed" : "Raised — patient paid against an inactive card")],
    createdAt: nowIso,
    createdBy: user?._id || "",
    updatedAt: nowIso,
  };
};

module.exports = {
  CLAIM_STATUSES,
  OPEN_STATUSES,
  CLOSED_STATUSES,
  TRANSITIONS,
  canTransition,
  statusAfterReceipt,
  refundableAmount,
  historyEntry,
  claimFromTransaction,
};
