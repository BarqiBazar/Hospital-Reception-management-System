/**
 * Laboratory balances on screen. A visit billed unpaid or part paid carries a `balance` marker; later payments are kept
 * apart from the money taken at billing (see server/utils/balance, which owns the rules and re-checks everything).
 */
import { paymentSummary, r2 } from "./paymentSummary.js";

/** What the patient still owes; 0 for a visit with no balance, or one voided / deleted / refunded. */
export const outstandingOf = (t) => (t && t.balance && t.status === "paid" ? paymentSummary(t).outstanding : 0);

/** Money actually received on this visit: at billing plus any later balance payments. */
export const receivedOf = (t) => r2(Number((t && t.fee && t.fee.collected != null ? t.fee.collected : t && t.paidAmount) || 0) + Number((t && t.collectedLater) || 0));

/** "unpaid" | "partial" while money is owed on a balance visit, else null. */
export const dueStateOf = (t) => (outstandingOf(t) > 0 ? (r2(Number(t.paidAmount) + Number(t.collectedLater || 0)) > 0 ? "partial" : "unpaid") : null);

/** Roles that may take money (the server also checks the receptionist's desk). */
export const mayTakeMoney = ({ isAdmin, staffRole } = {}) => !!isAdmin || ["admin", "accountant", "receptionist"].includes(staffRole || "receptionist");
