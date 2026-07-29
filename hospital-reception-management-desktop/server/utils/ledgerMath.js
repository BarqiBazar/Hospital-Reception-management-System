/**
 * Pure arithmetic for the employee cash ledger.
 *
 * Split out of the controller so it can be tested without a database: these three functions decide how
 * much money the hospital thinks each employee is holding, and getting one of them wrong means either
 * chasing a receptionist for cash they already handed in, or not chasing one who is holding it.
 */

const num = (n) => Number(n) || 0;
const round2 = (n) => Math.round(num(n) * 100) / 100;

/**
 * How a ledger entry moves the employee's OUTSTANDING BALANCE.
 *
 *   settlement  → reduces what they owe (they paid back a shortfall)
 *   shortfall   → increases it, unless settled on the spot (then zero, kept for history)
 *   excess      → reduces it (they handed in more than the system recorded)
 *   adjustment  → the accountant says which way
 *   handover    → ZERO
 *
 * A handover deliberately does not move the balance. Handing in the day's takings is not paying off a
 * debt — that money was never a debt; the employee was holding the hospital's cash and gave it back.
 * The balance tracks only VARIANCES: money that went missing (shortfall), money over-remitted
 * (excess), and the settlements that clear them.
 *
 * Treating a handover as a settlement was wrong and visibly so: every desk that handed in its takings
 * accumulated a credit equal to those takings, so the ledger came to believe the hospital owed its
 * receptionists everything they had ever collected.
 *
 * The handover still shows up — it counts towards `handedOver`, it reduces `notSubmitted`, and it is
 * listed in the employee's movements. It just does not pretend to be a debt repayment.
 */
const deltaFor = (kind, amount, direction, settled) => {
  const amt = Math.abs(num(amount));
  if (kind === "handover") return 0;
  // A shortfall only carries when it is NOT settled on the spot. Same rule the daily closing applies,
  // so a difference means the same thing whichever screen recorded it.
  if (kind === "shortfall") return settled ? 0 : amt;
  if (kind === "excess") return -amt;
  if (kind === "adjustment") return direction === "increase" ? amt : -amt;
  return -amt;
};

/**
 * Does this entry move the outstanding balance at all?
 *
 * Read the KIND rather than trusting the stored `delta`: handovers written before the rule above was
 * fixed carry a negative delta on disk, and replaying those would resurrect the phantom credits.
 */
const affectsBalance = (entry) => !!entry && entry.kind !== "handover";

/**
 * Total handed in DIRECTLY (outside a day-end closing) per staff member, within a date window.
 * Returns `{ [staffId]: { amount, lastAt } }`; `lastAt` is the most recent handover's timestamp.
 */
const handoversByStaff = (entries, startDate, endDate) => {
  const out = {};
  for (const e of entries || []) {
    if (!e || e.kind !== "handover") continue;
    const date = `${e.date || ""}`;
    if (startDate && date < startDate) continue;
    if (endDate && date > endDate) continue;
    const row = out[e.staffId] || (out[e.staffId] = { amount: 0, lastAt: "" });
    row.amount = round2(row.amount + num(e.amount));
    const at = `${e.createdAt || ""}`;
    if (at && at > row.lastAt) row.lastAt = at;
  }
  return out;
};

/**
 * The same totals, but broken down BY DAY — keyed `[staffId][date]`.
 *
 * The period figure alone cannot answer "how much is still in the desk". Hand in Rs 9,840 against
 * Rs 8,980 collected and the period difference is zero, so the employee reads as clear — while
 * nineteen individual days still hold cash, because the money all landed on one date. Day-level detail
 * is the only way the summary and the passbook can agree.
 */
const handoversByStaffDay = (entries, startDate, endDate) => {
  const out = {};
  for (const e of entries || []) {
    if (!e || e.kind !== "handover") continue;
    const date = `${e.date || ""}`;
    if (startDate && date < startDate) continue;
    if (endDate && date > endDate) continue;
    const staff = out[e.staffId] || (out[e.staffId] = {});
    staff[date] = round2((staff[date] || 0) + num(e.amount));
  }
  return out;
};

/**
 * Roll a set of days up into the three figures the employee row shows.
 *
 * `notSubmitted` is the SUM OF EACH DAY'S shortfall, not the difference of the totals. A day that was
 * over-paid cannot cancel out a day whose cash is still in the drawer — that is exactly how an employee
 * came to show "Clear" while their own passbook listed Rs 8,120 across 21 uncollected days.
 *
 * @param {Array<{collected: number, handedOver: number}>} days
 */
const rollUpDays = (days) => {
  let collected = 0;
  let handedOver = 0;
  let still = 0;
  for (const d of days || []) {
    const c = num(d?.collected);
    const h = num(d?.handedOver);
    collected += c;
    handedOver += h;
    still += Math.max(0, c - h);
  }
  return { collected: round2(collected), handedOver: round2(handedOver), notSubmitted: round2(still) };
};

/**
 * Cash the employee is still holding: everything they collected, less everything they have handed in
 * (by closing or directly).
 *
 * Floored at zero. Handing in MORE than was collected is an over-remittance, and that belongs in the
 * variance and the running balance — surfacing it here as a negative "not submitted" would read as the
 * hospital owing the desk money it is holding, which is not what this column means.
 */
const notSubmitted = (collected, handedOver) => Math.max(0, round2(num(collected) - num(handedOver)));

module.exports = { deltaFor, affectsBalance, handoversByStaff, handoversByStaffDay, rollUpDays, notSubmitted, round2 };
