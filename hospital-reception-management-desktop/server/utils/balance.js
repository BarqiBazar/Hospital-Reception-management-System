/**
 * BALANCE BILLING (laboratory): a lab fee may be saved unpaid or part paid, and the rest collected later.
 *
 * Pure helpers, no database. The one rule everything else depends on:
 *
 *   `paidAmount` and `fee.collected` keep their original meaning — money taken AT BILLING, by the person who billed, on
 *   `createdAt`. Money received later is NEVER added to them. It is appended to `collections[]` (each entry has its own
 *   date, method and receiver) and totalled in `collectedLater`. So no report is ever back-dated.
 *
 * Only a transaction carrying the `balance` marker can be collected against:
 *
 *   balance: { patientDue,      // the patient's own share of the bill (what a full payment at the desk would have taken)
 *              settledStatus }  // the paymentStatus the visit takes once nothing is owed (paid | partial = scheme + cash)
 *
 * Records without the marker (every earlier visit, every other desk) behave exactly as before.
 */
const { isOpdAllowed, isReceptionist, resolveAllowedDesks } = require("./opdScope");

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const hasBalance = (tx) => !!(tx && tx.balance && typeof tx.balance === "object");
const collectionsOf = (tx) => (Array.isArray(tx && tx.collections) ? tx.collections : []);
const sumCollections = (list) => r2((list || []).reduce((s, c) => s + (Number(c && c.amount) || 0), 0));
const collectedLaterOf = (tx) => sumCollections(collectionsOf(tx));

/** Money taken at billing. Older rows without a split fall back to what was recorded as paid. */
const paidAtBillingOf = (tx) => r2(tx && tx.fee && tx.fee.collected != null ? tx.fee.collected : tx && tx.paidAmount);

/** Everything actually received from the patient on this visit: at billing plus later. */
const receivedOf = (tx) => r2(paidAtBillingOf(tx) + collectedLaterOf(tx));

/** What the patient still owes on a balance order; 0 for any other record. */
const outstandingOf = (tx) => {
  if (!hasBalance(tx)) return 0;
  return Math.max(0, r2(r2(tx.balance.patientDue) - r2(tx.paidAmount) - collectedLaterOf(tx)));
};

/**
 * The money a REPORT row counts for one visit on its own day: normally the bill; for a balance order only what has really
 * been received that day plus the card-scheme share (later money is counted on the day it arrives).
 */
const reportAmountOf = (tx, billed, programme, collected) => (hasBalance(tx) ? r2(Number(programme || 0) + Number(collected || 0)) : billed);

const canCollect = (tx) => hasBalance(tx) && tx.status === "paid" && outstandingOf(tx) > 0;

/**
 * "Amount received now" as sent by the desk. Absent = the full share (today's behaviour). Anything else must be a real
 * number between 0 and the patient's share: a blank or garbled value must never silently record an unpaid bill.
 */
const parseAmountPaid = (raw, patientDue) => {
  const due = r2(patientDue);
  if (raw === undefined || raw === null) return { amount: due, partial: false };
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || r2(raw) > due) {
    return { error: `The amount received must be a number from 0 to ${due}.` };
  }
  const amount = r2(raw);
  return { amount, partial: amount < due };
};

/** A laboratory visit: category "laboratory", or any billed test (the same rule the laboratory module uses). */
const isLabVisit = (tx) => !!tx && ((!!tx.category && tx.category.code === "laboratory")
  || !!(tx.fee && Array.isArray(tx.fee.tests) && tx.fee.tests.length));

/** Did this account record the visit? */
const isOwnVisit = (user, tx) => {
  const by = tx && (tx.createdBy || (tx.createdByUser && tx.createdByUser._id));
  return !!by && !!user && by === user._id;
};

/**
 * Who may take money for, and print the report link of, a laboratory visit: Super Admin, Medical Superintendent,
 * Accountant, a receptionist assigned to that desk, and the receptionist account that raised the order. (Role based:
 * staff sessions do not carry `permissions`.)
 */
const canHandleLabBilling = (user, tx) => {
  if (!user) return false;
  if (user.role === "admin") return true;
  const role = user.staffRole || "receptionist";
  if (role === "admin" || role === "accountant") return true;
  if (role !== "receptionist") return false;
  if (isOpdAllowed(user, tx && tx.opd && tx.opd.id, tx && tx.category && tx.category.code)) return true;
  return isLabVisit(tx) && isOwnVisit(user, tx);
};

/**
 * May this user be SHOWN a visit? Only laboratory visits are restricted: a receptionist who does not work the laboratory
 * desk sees the laboratory orders their own account raised, and nobody else's. Everyone else (Super Admin, Medical
 * Superintendent, Accountant, technician, laboratory-desk receptionists, receptionists with no desk assigned) and every
 * non-laboratory visit are unaffected.
 */
const canSeeLabVisit = (user, tx) => {
  if (!user) return false;
  if (!isReceptionist(user) || !isLabVisit(tx) || isOwnVisit(user, tx)) return true;
  return isOpdAllowed(user, tx.opd && tx.opd.id, "laboratory");
};

/**
 * True when no laboratory visit can ever be hidden from this user, so a list may be served straight from the database.
 * An old OPD-id assignment can only be judged visit by visit, so it is not in this group.
 */
const seesEveryLabVisit = (user) => {
  if (!isReceptionist(user)) return true;
  const allowed = resolveAllowedDesks(user);
  return !allowed || allowed.codes.includes("laboratory");
};

module.exports = {
  r2, hasBalance, collectionsOf, sumCollections, collectedLaterOf, paidAtBillingOf, receivedOf, outstandingOf,
  reportAmountOf, canCollect, parseAmountPaid, canHandleLabBilling, isLabVisit, canSeeLabVisit, seesEveryLabVisit,
};
