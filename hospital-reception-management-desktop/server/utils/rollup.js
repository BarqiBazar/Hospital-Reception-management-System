/**
 * Daily rollup summaries — the materialized aggregates that make reports/dashboards scale.
 *
 * One doc per day per hospital (`rollup:<adminId>:<YYYY-MM-DD>`) holds that day's totals and per-
 * category / per-desk / per-OPD / per-receptionist / per-method / emergency-outcome breakdowns.
 *
 * • buildDay()      — (re)computes a day's rollup from the DATE-SCOPED listByDate slice (one day, small).
 * • getDay()        — returns the cached rollup; computes+caches it on a miss.
 * • invalidateDay() — drops a day's rollup (called on every write that touches that day).
 * • getRange()      — sums the daily rollups over [start,end] → O(days), never O(transactions).
 *
 * Invalidate-on-write + compute-on-read keeps rollups always correct without touching them on the hot
 * write path beyond a single cheap delete.
 *
 * Laboratory balances: money received AFTER billing counts on the day and for the person who received it
 * (never as a visit). A day with no such payments rolls up exactly as before.
 */
const { dbTransactions, dbRollups } = require("../db/config");
const { hasBalance, outstandingOf, reportAmountOf } = require("./balance");
const { readCollections, collectorIdOf, collectorNameOf } = require("./collections");

const num = (n) => Number(n) || 0;
const DESK_LABELS = { general: "General OPD", emergency: "Emergency OPD", specialist: "Specialist OPD", laboratory: "Laboratory OPD" };
const LEVELS = ["P1", "P2", "P3", "P4", "P5"];
const OUTCOMES = ["sent_home", "admitted", "referred", "expired"];

const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
const rid = (adminId, date) => `rollup:${adminId}:${date}`;

// Bump this when the rollup's SHAPE changes: getDay() rebuilds any cached day stamped with an older
// version, so a new field can't be silently missing from days that were rolled up before it existed.
//   1 → original
//   2 → added `paidCash` (see below), so the employee ledger can read cash-in-hand from the rollup
//       instead of re-scanning every transaction in the period.
//   3 → per-row cash/program split now comes from fee.programme / fee.collected instead of being
//       inferred from the payment method. Days rolled up under v2 put a mixed bill's WHOLE amount in
//       one bucket, overstating a receptionist's expected cash — so every cached day must rebuild.
//   4 → added `byUnionCouncil` (patient visits grouped by the Union Council snapshotted on the
//       transaction), for the Home dashboard's "Patient Visits by Union Council" chart.
const ROLLUP_VERSION = 4;

// bump a {key -> {key,name,count,total,cash,digital,program,paidCash}} aggregate map.
// `cash` is the cash-method BILLED total; `paidCash` is what was actually taken at the desk — they
// differ only for unpaid/partial visits, and it is `paidCash` that a desk physically hands over.
/**
 * Accumulate one transaction into a breakdown row.
 *
 * `programAmt` / `collected` are passed in, NOT re-derived from the method: a bill can be part
 * scheme-owed and part cash (a card patient with a charged exception), and bucketing the WHOLE amount
 * under one method inflated that staff member's expected cash — which the daily closing then wrote
 * into their ledger as a debt they never owed.
 */
const rowOf = (map, key, name) => map[key] || (map[key] = { key: `${key}`, name, count: 0, total: 0, cash: 0, digital: 0, program: 0, paidCash: 0, later: 0, outstanding: 0 });

const bump = (map, key, name, amount, method, paidCash, programAmt, collected, outstanding = 0) => {
  const r = rowOf(map, key, name);
  r.count += 1; r.total += amount; r.outstanding += outstanding;
  const prog = programAmt === undefined ? (method === "health_card" ? amount : 0) : num(programAmt);
  const got = collected === undefined ? Math.max(0, amount - prog) : num(collected);
  r.program += prog;
  if (got > 0) { if (method === "cash") r.cash += got; else r.digital += got; }
  r.paidCash += num(paidCash);
};

/** A later payment of a balance: money only. It is not a visit, so the row's count does not move. */
const addMoney = (map, key, name, amount, method) => {
  const r = rowOf(map, key, name);
  r.total += amount; r.later += amount;
  if (method === "cash") { r.cash += amount; r.paidCash += amount; } else r.digital += amount;
};

// A rebuild that started before a write must not cache what it read: every invalidation moves the day on.
const generations = new Map();
const generationOf = (id) => generations.get(id) || 0;

// Compute a day's rollup from the date-scoped index (local-day window, ±1 day key pad for tz safety).
async function buildDay(adminId, date, attempt = 0) {
  const generation = generationOf(rid(adminId, date));
  const start = new Date(`${date}T00:00:00`).getTime();      // local midnight
  const end = new Date(`${date}T23:59:59.999`).getTime();
  const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
  const resp = await dbTransactions.query("transactions/listByDate", {
    startkey: [adminId, dayKey(start - 86400000)],
    endkey: [adminId, dayKey(end + 86400000) + "￿"],
    reduce: false,
  });
  const txns = resp.rows
    .map((r) => r.value)
    .filter((t) => t && t.category && t.status !== "delete" && t.status !== "void")
    .filter((t) => { const ms = new Date(t.createdAt || 0).getTime(); return ms >= start && ms <= end; });

  const byCategory = {}, byDesk = {}, byOpd = {}, byReceptionist = {}, byMethod = {}, byUnionCouncil = {};
  let revenue = 0, cash = 0, digital = 0, program = 0, later = 0, outstanding = 0;
  // Emergency P-level × outcome matrix (for the Daily Progress Report).
  const emergency = { total: 0, byLevel: {} };
  const ensureLvl = (l) => (emergency.byLevel[l] || (emergency.byLevel[l] = { level: l, count: 0, sent_home: 0, admitted: 0, referred: 0, expired: 0 }));

  for (const t of txns) {
    const billed = num(t.grandTotal ?? t.fee?.total);
    const method = t.paymentMethod || "cash";
    // A bill can be part scheme-billed and part collected (a card patient with a charged exception),
    // so the split is read from the transaction. Older rows have no split — fall back to the method,
    // which is exactly how they were recorded.
    const programAmt = t.fee?.programme != null ? num(t.fee.programme) : (method === "health_card" ? billed : 0);
    const collected = t.fee?.collected != null ? num(t.fee.collected) : Math.max(0, billed - programAmt);
    // An unpaid or part-paid visit counts only the money really received that day; what is still owed is shown apart.
    const amount = reportAmountOf(t, billed, programAmt, collected);
    const due = hasBalance(t) ? outstandingOf(t) : 0;
    outstanding += due;
    // Physical cash actually taken at the desk — the figure the employee ledger reconciles against.
    const paidCash = method === "cash" ? num(t.paidAmount ?? collected) : 0;
    program += programAmt;
    if (collected > 0) { if (method === "cash") cash += collected; else digital += collected; }
    revenue += collected; // money the hospital actually took, never the scheme's receivable

    const deskCode = t.category?.code || "other";
    bump(byCategory, t.category?.code || t.category?.name || "other", t.category?.name || "Other", amount, method, paidCash, programAmt, collected, due);
    bump(byDesk, deskCode, DESK_LABELS[deskCode] || t.category?.name || "Other", amount, method, paidCash, programAmt, collected, due);
    bump(byOpd, t.opd?.id || "none", t.opd?.name || "Unassigned", amount, method, paidCash, programAmt, collected, due);
    bump(byReceptionist, t.createdByUser?._id || t.createdBy || "unknown", t.createdByUser?.name || "Unknown", amount, method, paidCash, programAmt, collected, due);
    bump(byMethod, method, method, amount, method, paidCash, programAmt, collected, due);
    // Patient turnout by Union Council — "none" for a patient with no UC linked (walk-in, or
    // registered before the Tehsil/UC feature existed), shown as its own visible bucket rather than
    // silently dropped, so the chart also reflects how much of the patient base is still unlinked.
    bump(byUnionCouncil, t.patient_union_council || "none", t.patient_union_council || "Not linked", amount, method, paidCash, programAmt, collected, due);

    if (deskCode === "emergency") {
      emergency.total += 1;
      const lvl = ensureLvl(LEVELS.includes(t.emergencyLevel) ? t.emergencyLevel : "none");
      lvl.count += 1;
      if (OUTCOMES.includes(t.outcome)) lvl[t.outcome] += 1;
    }
  }

  // Balances paid on this day (whatever day the visit was): by the day received and by who received it.
  for (const c of await readCollections(adminId, start, end)) {
    const amount = num(c.amount);
    const method = c.method || "cash";
    const deskCode = c.category?.code || "other";
    revenue += amount; later += amount;
    if (method === "cash") cash += amount; else digital += amount;
    addMoney(byCategory, c.category?.code || c.category?.name || "other", c.category?.name || "Other", amount, method);
    addMoney(byDesk, deskCode, DESK_LABELS[deskCode] || c.category?.name || "Other", amount, method);
    addMoney(byOpd, c.opd?.id || "none", c.opd?.name || "Unassigned", amount, method);
    addMoney(byReceptionist, collectorIdOf(c), collectorNameOf(c), amount, method);
    addMoney(byMethod, method, method, amount, method);
  }

  const doc = {
    _id: rid(adminId, date), type: "rollup", adminId, date, version: ROLLUP_VERSION,
    totals: { revenue, cash, digital, program, visits: txns.length, later, outstanding },
    byCategory, byDesk, byOpd, byReceptionist, byMethod, byUnionCouncil, emergency,
    builtAt: new Date().toISOString(),
  };
  // Something was written for this day while it was being read: read it again rather than cache stale money.
  const moved = () => generationOf(doc._id) !== generation;
  if (moved() && attempt < 3) return buildDay(adminId, date, attempt + 1);
  if (moved()) return doc;
  try {
    const existing = await dbRollups.get(doc._id);
    doc._rev = existing._rev;
  } catch (e) { if (e.status !== 404 && e.statusCode !== 404) throw e; }
  try { await dbRollups.put(doc); } catch (e) { /* a concurrent build won; ignore conflict */ }
  if (moved()) {
    await dropDay(doc._id);
    if (attempt < 3) return buildDay(adminId, date, attempt + 1);
  }
  return doc;
}

async function getDay(adminId, date) {
  if (!isYmd(date)) return null;
  try {
    const doc = await dbRollups.get(rid(adminId, date));
    // A rollup built before a shape change is missing fields the callers now read — rebuild it once.
    if (num(doc.version) !== ROLLUP_VERSION) return await buildDay(adminId, date);
    return doc;
  } catch (e) {
    if (e.status === 404 || e.statusCode === 404) return await buildDay(adminId, date);
    throw e;
  }
}

async function dropDay(id) {
  try {
    const doc = await dbRollups.get(id);
    await dbRollups.remove(doc);
  } catch (e) { /* nothing to invalidate */ }
}

async function invalidateDay(adminId, date) {
  if (!isYmd(date)) return;
  generations.set(rid(adminId, date), generationOf(rid(adminId, date)) + 1);
  await dropDay(rid(adminId, date));
}

// Local YYYY-MM-DD for an ISO timestamp (matches how rollups bucket by day).
const localDay = (iso) => { const d = new Date(iso || Date.now()); const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const eachDay = (startDate, endDate) => {
  const out = [];
  let d = new Date(`${startDate}T12:00:00`);
  const end = new Date(`${endDate}T12:00:00`);
  const p = (n) => `${n}`.padStart(2, "0");
  while (d <= end && out.length < 3700) { // safety cap ~10 years
    out.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
};

// Sum daily rollups across a range. Returns the same shape a report needs, plus a per-day series.
async function getRange(adminId, startDate, endDate) {
  const days = eachDay(startDate, endDate);
  const totals = { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0, later: 0, outstanding: 0 };
  const byCategory = {}, byDesk = {}, byOpd = {}, byReceptionist = {}, byMethod = {}, byUnionCouncil = {};
  const emergency = { total: 0, byLevel: {} };
  const series = [];

  const mergeMap = (into, from) => {
    for (const k of Object.keys(from || {})) {
      const s = from[k];
      if (!into[k]) into[k] = { key: s.key, name: s.name, count: 0, total: 0, cash: 0, digital: 0, program: 0, later: 0, outstanding: 0 };
      const t = into[k];
      t.count += num(s.count); t.total += num(s.total); t.cash += num(s.cash); t.digital += num(s.digital); t.program += num(s.program);
      t.later += num(s.later); t.outstanding += num(s.outstanding);
      if (s.name) t.name = s.name;
    }
  };

  for (const date of days) {
    const r = await getDay(adminId, date);
    if (!r) { series.push({ date, revenue: 0, visits: 0 }); continue; }
    totals.revenue += num(r.totals.revenue); totals.cash += num(r.totals.cash);
    totals.digital += num(r.totals.digital); totals.program += num(r.totals.program); totals.visits += num(r.totals.visits);
    totals.later += num(r.totals.later); totals.outstanding += num(r.totals.outstanding);
    mergeMap(byCategory, r.byCategory); mergeMap(byDesk, r.byDesk); mergeMap(byOpd, r.byOpd);
    mergeMap(byReceptionist, r.byReceptionist); mergeMap(byMethod, r.byMethod);
    mergeMap(byUnionCouncil, r.byUnionCouncil);
    if (r.emergency) {
      emergency.total += num(r.emergency.total);
      for (const l of Object.keys(r.emergency.byLevel || {})) {
        const s = r.emergency.byLevel[l];
        const t = emergency.byLevel[l] || (emergency.byLevel[l] = { level: l, count: 0, sent_home: 0, admitted: 0, referred: 0, expired: 0 });
        t.count += num(s.count); t.sent_home += num(s.sent_home); t.admitted += num(s.admitted); t.referred += num(s.referred); t.expired += num(s.expired);
      }
    }
    series.push({ date, revenue: num(r.totals.revenue), visits: num(r.totals.visits) });
  }

  const sortDesc = (o) => Object.values(o).sort((a, b) => b.total - a.total);
  return {
    window: { startDate, endDate },
    totals,
    byCategory: sortDesc(byCategory), byDesk: sortDesc(byDesk), byOpd: sortDesc(byOpd),
    byReceptionist: sortDesc(byReceptionist), byPaymentMethod: sortDesc(byMethod),
    // Sorted by VISIT COUNT, not total revenue — this breakdown answers "how many patients", not "how much money".
    byUnionCouncil: Object.values(byUnionCouncil).sort((a, b) => b.count - a.count),
    emergency, series,
  };
}

module.exports = { buildDay, getDay, invalidateDay, getRange, localDay, eachDay, ROLLUP_VERSION };
