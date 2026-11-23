/**
 * The shared vocabulary for "the cash does not match the system".
 *
 * Both places where money is taken off a desk use this: the Daily Closing (count the drawer at day end)
 * and the Employee Ledger (collect a day's takings whenever the accountant walks the floor). They were
 * two separate flows asking two different sets of questions about the same event, which meant the same
 * shortfall could be classified one way at 6pm and another way the next morning.
 */

/** A difference smaller than this is rounding, not a variance worth explaining. */
export const HAS_VAR = (v) => Math.abs(Number(v) || 0) >= 0.5;

/**
 * Why the desk cash differs from the system.
 *
 * `settledDefault` says whether that reason normally leaves the employee owing anything: money handed
 * to the bank or spent on a desk expense is accounted for, so nothing carries; genuinely missing cash
 * carries until it is recovered.
 */
export const REASONS = [
  { code: "deposited", label: "Handed over / deposited", severity: "info",      settledDefault: true,  hint: "Cash taken from the desk and given to the admin or bank — explains a lower count." },
  { code: "expense",   label: "Paid a desk expense",     severity: "info",      settledDefault: true,  hint: "Petty cash spent from the desk." },
  { code: "shortage",  label: "Shortage — to recover",   severity: "danger",    settledDefault: false, hint: "Cash missing; to be recovered from the receptionist." },
  { code: "waived",    label: "Shortage — waived",       severity: "warning",   settledDefault: true,  hint: "Missing cash approved as a write-off." },
  { code: "excess",    label: "Excess / extra cash",     severity: "warning",   settledDefault: true,  hint: "More cash counted than the system recorded." },
  { code: "other",     label: "Other (see note)",        severity: "secondary", settledDefault: false, hint: "Describe in the note." },
];

export const reasonByCode = (c) => REASONS.find((r) => r.code === c);

/**
 * Spread an amount received across the days it covers, OLDEST FIRST.
 *
 * When an accountant takes Rs 5,000 against three days holding Rs 4,200 / 3,800 / 9,120, the money has
 * to land on specific days or the passbook stops telling the truth. Oldest first is the rule a cashier
 * would apply by hand: clear the longest-standing day before touching a newer one.
 *
 * @param {Array<{date: string, notSubmitted: number}>} days
 * @param {number} received
 * @returns {{ perDay: Record<string, number>, allocated: number, shortfall: number }}
 */
export const allocateOldestFirst = (days, received) => {
  const perDay = {};
  let left = Math.max(0, Number(received) || 0);
  const ordered = [...(days || [])].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const d of ordered) {
    const due = Math.max(0, Number(d.notSubmitted) || 0);
    if (due <= 0 || left <= 0) continue;
    const take = Math.min(due, left);
    perDay[d.date] = Math.round(take * 100) / 100;
    left = Math.round((left - take) * 100) / 100;
  }
  const expected = ordered.reduce((n, d) => n + Math.max(0, Number(d.notSubmitted) || 0), 0);
  const allocated = Object.values(perDay).reduce((n, v) => n + v, 0);
  return {
    perDay,
    allocated: Math.round(allocated * 100) / 100,
    // Left over after every day is covered means MORE was handed in than the desks owed — an excess.
    excess: Math.round(left * 100) / 100,
    shortfall: Math.round(Math.max(0, expected - allocated) * 100) / 100,
  };
};
