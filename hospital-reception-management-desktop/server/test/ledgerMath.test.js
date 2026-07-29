const { test } = require("node:test");
const assert = require("node:assert");
const { deltaFor, affectsBalance, handoversByStaff, handoversByStaffDay, rollUpDays, notSubmitted } = require("../utils/ledgerMath");

test("a settlement reduces what the employee owes", () => {
  assert.equal(deltaFor("settlement", 500), -500);
  assert.equal(deltaFor("settlement", 500, "increase"), -500);  // direction is meaningless here
});

test("a HANDOVER does not move the balance at all", () => {
  // Handing in the day's takings is not repaying a debt — that cash was never a debt. Treating it as a
  // settlement gave every desk a credit equal to everything it had ever collected.
  assert.equal(deltaFor("handover", 9120), 0);
  assert.equal(deltaFor("handover", 9120, "increase"), 0);
  assert.equal(deltaFor("handover", 9120, "decrease"), 0);
});

test("balance replay ignores handovers by KIND, not by their stored delta", () => {
  // Entries written before the rule was fixed carry delta = -amount on disk. Replaying those would
  // resurrect the phantom credit, so the balance must key off the kind.
  const legacy = { kind: "handover", amount: 9120, delta: -9120 };
  assert.equal(affectsBalance(legacy), false);
  assert.equal(affectsBalance({ kind: "settlement", delta: -500 }), true);
  assert.equal(affectsBalance({ kind: "shortfall", delta: 500 }), true);
  assert.equal(affectsBalance({ kind: "adjustment", delta: 200 }), true);
  assert.equal(affectsBalance(null), false);
});

test("a desk that hands in everything owes nothing and is owed nothing", () => {
  // The end-to-end shape of the bug that was reported: collect, hand in, balance untouched.
  const entries = [
    { kind: "handover", staffId: "s1", date: "2026-07-29", amount: 9120, delta: -9120 },
  ];
  const balance = entries.filter(affectsBalance).reduce((n, e) => n + e.delta, 0);
  assert.equal(balance, 0);
  assert.equal(notSubmitted(9120, handoversByStaff(entries, "2026-07-01", "2026-07-31").s1.amount), 0);
});

test("a shortfall carries only when it was NOT settled on the spot", () => {
  // The same rule the daily closing applies, so a difference means the same thing whichever screen
  // recorded it: money still missing is a debt; money already recovered is history.
  assert.equal(deltaFor("shortfall", 820, undefined, false), 820);
  assert.equal(deltaFor("shortfall", 820, undefined, true), 0);
});

test("an excess reduces what the employee owes", () => {
  assert.equal(deltaFor("excess", 300), -300);
});

test("adjustment moves the balance the way the accountant chose", () => {
  assert.equal(deltaFor("adjustment", 200, "increase"), 200);
  assert.equal(deltaFor("adjustment", 200, "decrease"), -200);
});

test("deltaFor ignores the sign of the amount", () => {
  // The UI cannot submit a negative amount, but a bad payload must not flip the direction of the entry.
  assert.equal(deltaFor("settlement", -500), -500);
  assert.equal(deltaFor("adjustment", -200, "increase"), 200);
});

test("handoversByStaff totals per employee and keeps the latest timestamp", () => {
  const entries = [
    { kind: "handover", staffId: "s1", date: "2026-07-10", amount: 1000, createdAt: "2026-07-10T09:00:00Z" },
    { kind: "handover", staffId: "s1", date: "2026-07-10", amount: 500, createdAt: "2026-07-10T14:00:00Z" },
    { kind: "handover", staffId: "s2", date: "2026-07-10", amount: 250, createdAt: "2026-07-10T11:00:00Z" },
  ];
  const out = handoversByStaff(entries, "2026-07-01", "2026-07-31");
  assert.equal(out.s1.amount, 1500);
  assert.equal(out.s1.lastAt, "2026-07-10T14:00:00Z");
  assert.equal(out.s2.amount, 250);
});

test("handoversByStaff counts ONLY handovers, and only inside the window", () => {
  const entries = [
    { kind: "handover", staffId: "s1", date: "2026-06-30", amount: 999, createdAt: "x" },  // before
    { kind: "handover", staffId: "s1", date: "2026-08-01", amount: 999, createdAt: "x" },  // after
    { kind: "settlement", staffId: "s1", date: "2026-07-10", amount: 999, createdAt: "x" }, // wrong kind
    { kind: "shortfall", staffId: "s1", date: "2026-07-10", amount: 999, createdAt: "x" },  // wrong kind
    { kind: "handover", staffId: "s1", date: "2026-07-10", amount: 100, createdAt: "x" },
  ];
  const out = handoversByStaff(entries, "2026-07-01", "2026-07-31");
  assert.equal(out.s1.amount, 100);
});

test("handoversByStaff survives junk entries", () => {
  assert.deepEqual(handoversByStaff(null, "2026-07-01", "2026-07-31"), {});
  const out = handoversByStaff([null, {}, { kind: "handover", staffId: "s1", date: "2026-07-05" }], "2026-07-01", "2026-07-31");
  assert.equal(out.s1.amount, 0);   // a missing amount is zero, not NaN
});

test("notSubmitted is what the employee is still holding", () => {
  assert.equal(notSubmitted(10000, 4000), 6000);
  assert.equal(notSubmitted(10000, 10000), 0);
});

test("notSubmitted never goes negative on an over-remittance", () => {
  // Handing in more than was collected is an over-remittance: it belongs in the variance and the running
  // balance. A negative here would read as the hospital owing the desk cash it is holding.
  assert.equal(notSubmitted(1000, 1500), 0);
});

test("notSubmitted rounds to paisa rather than carrying float error", () => {
  assert.equal(notSubmitted(0.3, 0.1), 0.2);          // 0.30 - 0.10 = 0.19999999999999998 raw
  assert.equal(notSubmitted(170510.55, 600.15), 169910.4);
});

test("rollUpDays sums each day's shortfall — an over-paid day cannot cancel an uncollected one", () => {
  // The exact shape of the reported bug: Rs 8,980 collected, Rs 9,840 handed in, so the period
  // difference is zero and the employee read as "Clear" — while 19 days still held Rs 8,120.
  const days = [
    { collected: 420, handedOver: 420 },     // 01 Jul - settled
    { collected: 440, handedOver: 440 },     // 02 Jul - settled
    { collected: 8120, handedOver: 0 },      // the days still holding cash
    { collected: 0, handedOver: 8980 },      // the lump that landed on one date
  ];
  const r = rollUpDays(days);
  assert.equal(r.collected, 8980);
  assert.equal(r.handedOver, 9840);
  assert.equal(r.notSubmitted, 8120);        // NOT max(0, 8980 - 9840) = 0
});

test("rollUpDays agrees with the passbook it is summarising", () => {
  const days = [
    { collected: 500, handedOver: 0 },
    { collected: 380, handedOver: 0 },
    { collected: 480, handedOver: 480 },
  ];
  const perDay = days.map((d) => notSubmitted(d.collected, d.handedOver));
  assert.equal(rollUpDays(days).notSubmitted, perDay.reduce((a, b) => a + b, 0));
});

test("rollUpDays handles an empty or junk day list", () => {
  assert.deepEqual(rollUpDays([]), { collected: 0, handedOver: 0, notSubmitted: 0 });
  assert.deepEqual(rollUpDays(null), { collected: 0, handedOver: 0, notSubmitted: 0 });
  assert.deepEqual(rollUpDays([null, {}]), { collected: 0, handedOver: 0, notSubmitted: 0 });
});

test("handoversByStaffDay keys each handover to its own date", () => {
  const entries = [
    { kind: "handover", staffId: "s1", date: "2026-07-01", amount: 420 },
    { kind: "handover", staffId: "s1", date: "2026-07-01", amount: 80 },
    { kind: "handover", staffId: "s1", date: "2026-07-02", amount: 440 },
    { kind: "settlement", staffId: "s1", date: "2026-07-02", amount: 999 },
  ];
  const out = handoversByStaffDay(entries, "2026-07-01", "2026-07-31");
  assert.equal(out.s1["2026-07-01"], 500);
  assert.equal(out.s1["2026-07-02"], 440);
});
