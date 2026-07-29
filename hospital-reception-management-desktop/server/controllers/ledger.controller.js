const { dbLedger, dbClosings, dbStaff } = require("../db/config");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");
const rollup = require("../utils/rollup");
const { deltaFor, affectsBalance, handoversByStaff, handoversByStaffDay, rollUpDays, notSubmitted } = require("../utils/ledgerMath");

/**
 * Per-employee cash LEDGER (accountant). An append-style stream of entries per receptionist that yields
 * a running "outstanding" balance — how much the employee still owes the hospital (or is owed, if
 * negative). It is the memory the daily closing lacked: a shortfall that isn't recovered the same day
 * is carried forward until the accountant settles it.
 *
 * Each entry carries a signed `delta` (the single source of truth for the balance):
 *   • handover               delta = -amount   (cash physically received from the employee — ANY time)
 *   • shortfall (unsettled)  delta = +amount   (employee owes this)
 *   • shortfall (settled same day)  delta = 0   (recovered on the spot — kept for history)
 *   • excess                 delta = -amount   (over-remitted → credit)
 *   • settlement             delta = -amount   (employee paid back part/all of what they owed)
 *   • adjustment             delta = ±amount   (manual accountant correction)
 *
 * outstanding(staff) = Σ delta over that staff's entries.
 *
 * Closing-derived entries use a DETERMINISTIC id (`ledger:<admin>:dc:<date>:<staffId>`) so re-saving or
 * re-closing a day just updates the one entry instead of duplicating it. Manual entries get a unique id.
 */

const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);
const canManage = (req) =>
  req.user.role === "admin" ||
  req.user.staffRole === "accountant" ||
  req.user.staffRole === "admin";

const num = (n) => Number(n) || 0;
const isoDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null);

// Staff id -> display name from the staff DB (the source of truth for CURRENT employees). Used to label
// ledger rows even for open days that have no closing/ledger entry yet. Falls back to a full scan if the
// `staff/byAdminId` view isn't ready.
const staffNameMap = async (adminId) => {
  const map = {};
  try {
    const res = await dbStaff.query("staff/byAdminId", { key: adminId });
    for (const row of res.rows) { const s = row.value || {}; if (s._id) map[s._id] = s.name || s.username || ""; }
    if (Object.keys(map).length) return map;
  } catch (e) { /* view not ready — fall through to the scan */ }
  try {
    const res = await dbStaff.allDocs({ include_docs: true });
    for (const row of res.rows) {
      const s = row.doc || {};
      if (!s._id || `${s._id}`.startsWith("_design")) continue;
      if (s.adminId && s.adminId !== adminId) continue;
      map[s._id] = s.name || s.username || "";
    }
  } catch (e) { /* names will fall back to snapshots */ }
  return map;
};

// Load ledger entries for a hospital (optionally one staff member). A single-staff read uses the
// indexed `ledger/byStaff` view (a small key-range); the full read falls back to the _id prefix range.
const loadEntries = async (adminId, staffId) => {
  if (staffId) {
    try {
      const res = await dbLedger.query("ledger/byStaff", {
        startkey: [adminId, staffId],
        endkey: [adminId, staffId, "￰"],
      });
      return res.rows.map((r) => r.value).filter((d) => d && d.type === "ledgerEntry");
    } catch (e) { /* view not ready — fall back to the scan below */ }
  }
  const res = await dbLedger.allDocs({
    include_docs: true,
    startkey: `ledger:${adminId}:`,
    endkey: `ledger:${adminId}:￰`,
  });
  return res.rows
    .map((r) => r.doc)
    .filter((d) => d && d.type === "ledgerEntry" && (!staffId || d.staffId === staffId));
};

// Live CASH collected per receptionist per local date over [startDate, endDate], read from the DAILY
// ROLLUPS (`rollup:<admin>:<date>`, one cached doc per day, already maintained + invalidated on every
// write). Cash only — that is the physical money a desk hands over.
//
// This used to read every transaction in the period and aggregate in memory: a one-month view over a
// busy year meant ~11k full documents on EVERY call (measured ~1.5s, and it never got cheaper because
// nothing was cached). Now it is one small doc per day, so a month costs ~31 key lookups.
const cashByStaffDate = async (adminId, startDate, endDate) => {
  const map = {};
  const names = {}; // staff id -> name snapshotted on the transaction (survives staff deletion)
  for (const date of rollup.eachDay(startDate, endDate)) {
    let day = null;
    try { day = await rollup.getDay(adminId, date); } catch (e) { continue; }
    const byStaff = day?.byReceptionist || {};
    for (const staff of Object.keys(byStaff)) {
      const s = byStaff[staff] || {};
      if (s.name && s.name !== "Unknown" && !names[staff]) names[staff] = s.name;
      const amount = num(s.paidCash);
      if (!amount) continue;
      (map[staff] || (map[staff] = {}))[date] = num(map[staff][date]) + amount;
    }
  }
  return { cash: map, names };
};

// Per-staff per-day cash view for a window: CLOSED days come from the authoritative closing (collected =
// systemCash, handedOver = countedCash, plus the recorded variance); OPEN days show live collected cash.
const perStaffDayData = async (adminId, startDate, endDate) => {
  const closings = await loadClosings(adminId, startDate, endDate);
  const data = {}; // staffId -> date -> { collected, handedOver, variance, closed }
  const names = {}; // staffId -> display name, from whatever source snapshotted it
  const put = (staff, date) => { const s = data[staff] || (data[staff] = {}); return (s[date] || (s[date] = { collected: 0, handedOver: 0, variance: 0, closed: false })); };
  for (const c of closings) {
    for (const l of Array.isArray(c.lines) ? c.lines : []) {
      const staff = `${l.key || "unknown"}`;
      if (l.name && l.name !== "Unknown" && !names[staff]) names[staff] = l.name;
      const row = put(staff, c.date);
      row.collected += num(l.systemCash);
      row.handedOver += num(l.countedCash);
      row.variance += num(l.variance) || (num(l.countedCash) - num(l.systemCash));
      row.closed = true;
    }
  }
  const { cash, names: cashNames } = await cashByStaffDate(adminId, startDate, endDate);
  for (const staff of Object.keys(cashNames)) if (cashNames[staff] && !names[staff]) names[staff] = cashNames[staff];
  for (const staff of Object.keys(cash)) {
    for (const date of Object.keys(cash[staff])) {
      if (data[staff]?.[date]?.closed) continue; // closing is authoritative for a closed day
      const row = put(staff, date);
      row.collected = cash[staff][date];
    }
  }
  return { data, names };
};

// Fold entries into a per-staff summary { staffId, staffName, outstanding, entries, lastEntryAt }.
const summarise = (entries) => {
  const map = {};
  for (const e of entries) {
    const id = e.staffId || "unknown";
    if (!map[id]) map[id] = { staffId: id, staffName: e.staffName || "Unknown", outstanding: 0, entries: 0, lastEntryAt: "" };
    const row = map[id];
    // Handovers never move the balance — and the check is on the KIND, so entries written before that
    // rule existed (which carry a negative delta on disk) do not revive the phantom credit.
    if (affectsBalance(e)) row.outstanding += num(e.delta);
    row.entries += 1;
    if (e.staffName) row.staffName = e.staffName;
    if ((e.createdAt || "") > row.lastEntryAt) row.lastEntryAt = e.createdAt || "";
  }
  return Object.values(map).map((r) => ({ ...r, outstanding: Math.round(r.outstanding * 100) / 100 }));
};

/**
 * Reconcile the closing-derived ledger entries for one day. Called from saveClosing whenever a closing
 * is (re)saved. For each CONFIRMED desk line it upserts (or removes) that desk's deterministic entry so
 * the ledger always mirrors the current closing. Unconfirmed / balanced desks carry no entry.
 * Exported so the closing controller can keep the two in step.
 */
const reconcileClosingLedger = async (adminId, date, lines, actor) => {
  const now = new Date().toISOString();
  for (const l of Array.isArray(lines) ? lines : []) {
    const staffId = `${l.key || "unknown"}`;
    const _id = `ledger:${adminId}:dc:${date}:${staffId}`;
    let existing = null;
    try { existing = await dbLedger.get(_id); }
    catch (e) { if (e.status !== 404 && e.statusCode !== 404) throw e; }

    const variance = num(l.variance);
    const isShort = variance <= -0.5;
    const isExcess = variance >= 0.5;

    // Only confirmed desks with a real variance produce a carried entry. Anything else clears a stale one.
    if (!l.confirmed || (!isShort && !isExcess)) {
      if (existing) { try { await dbLedger.remove(existing); } catch (_) { /* ignore */ } }
      continue;
    }

    const amount = Math.round(Math.abs(variance) * 100) / 100;
    const settled = isShort ? !!l.settled : true;
    const kind = isShort ? "shortfall" : "excess";
    const delta = isShort ? (settled ? 0 : amount) : -amount;

    const doc = {
      _id,
      type: "ledgerEntry",
      adminId,
      staffId,
      staffName: `${l.name || "Unknown"}`,
      date,
      kind,
      amount,
      delta,
      settled,
      reasonCode: `${l.reasonCode || ""}`,
      note: `${l.reasonNote || ""}`.slice(0, 500),
      source: "closing",
      closingDate: date,
      createdBy: actor,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    if (existing) doc._rev = existing._rev;
    await dbLedger.put(doc);
  }
};

/**
 * GET /reports/ledger/handovers?date=
 *
 * Cash each employee handed in DIRECTLY on a given day, keyed by staff id.
 *
 * The daily closing needs this. A desk that handed Rs 8,960 to the accountant at lunchtime is not
 * holding it at 6pm — counting the till against everything they collected would report them Rs 8,960
 * short and write that fiction into their ledger as a debt.
 */
const getHandovers = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const date = isoDate(req.query.date) || new Date().toISOString().slice(0, 10);
    const byStaff = handoversByStaff(await loadEntries(adminId), date, date);
    res.status(200).json({ date, byStaff });
  } catch (err) {
    logError("LEDGER CONTROLLER - HANDOVERS: ", err.message);
    res.status(500).json({ message: "Error reading handovers", error: err.message });
  }
};

// GET /reports/ledger?staff=&startDate=&endDate=
// Returns the staff's entries (or all), the per-staff summary, and (when a staff is given) their balance.
const getLedger = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const staffId = req.query.staff || "";
    const startDate = isoDate(req.query.startDate);
    const endDate = isoDate(req.query.endDate);

    // A receptionist may only read their OWN ledger; accountant / admin / MS may read anyone's.
    const self = `${req.user._id || req.user.id || ""}`;
    if (!canManage(req) && staffId && staffId !== self) {
      return res.status(403).json({ message: "You can only view your own ledger" });
    }
    const effectiveStaff = canManage(req) ? staffId : self;

    // One read of the hospital's entries serves both the summary and this staff member's slice — the
    // staff-scoped read was previously a second pass over the same data.
    const everyEntry = await loadEntries(adminId);
    const summary = summarise(everyEntry); // full-hospital summary (for the overview table)
    const all = effectiveStaff ? everyEntry.filter((e) => e.staffId === effectiveStaff) : everyEntry;

    let entries = all;
    if (startDate) entries = entries.filter((e) => (e.date || "") >= startDate);
    if (endDate) entries = entries.filter((e) => (e.date || "") <= endDate);
    entries.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));

    const balance = effectiveStaff
      ? summary.find((s) => s.staffId === effectiveStaff)?.outstanding || 0
      : summary.reduce((s, r) => s + r.outstanding, 0);

    res.status(200).json({ entries, summary, balance, staffId: effectiveStaff || null });
  } catch (err) {
    logError("LEDGER CONTROLLER - GET: ", err.message);
    res.status(500).json({ message: "Error loading ledger", error: err.message });
  }
};

// Load the saved day-closings whose date falls inside [startDate, endDate] via the id prefix range.
const loadClosings = async (adminId, startDate, endDate) => {
  const res = await dbClosings.allDocs({
    include_docs: true,
    startkey: `closing:${adminId}:${startDate}`,
    endkey: `closing:${adminId}:${endDate}￰`,
  });
  return res.rows.map((r) => r.doc).filter((d) => d && d.type === "closing");
};

// GET /reports/ledger/statement?staff=&startDate=&endDate=
// A cash statement per receptionist over a period: how much they COLLECTED (system cash), how much they
// HANDED OVER (counted cash at closing), the period variance, and their CURRENT outstanding balance.
const getStatement = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const startDate = isoDate(req.query.startDate) || new Date().toISOString().slice(0, 10);
    const endDate = isoDate(req.query.endDate) || startDate;

    const self = `${req.user._id || req.user.id || ""}`;
    const reqStaff = req.query.staff || "";
    if (!canManage(req) && reqStaff && reqStaff !== self) {
      return res.status(403).json({ message: "You can only view your own statement" });
    }
    const staffFilter = canManage(req) ? reqStaff : self;

    // COLLECTED is live cash (open days) or the closing snapshot (closed days); HANDED comes from the closing.
    const { data: dayData, names: snapNames } = await perStaffDayData(adminId, startDate, endDate);
    // Prefer the live staff record; fall back to the name snapshotted on the txn/closing (survives deletes).
    const dbNames = await staffNameMap(adminId);
    const nameOf = (staff) => dbNames[staff] || snapNames[staff] || "Unknown";

    // Cash handed in outside a closing counts as handed over too, and it must be matched DAY BY DAY:
    // a lump handed in on one date does not clear the cash sitting in every earlier day.
    const allEntries = await loadEntries(adminId);
    const handovers = handoversByStaff(allEntries, startDate, endDate);
    const handoverDays = handoversByStaffDay(allEntries, startDate, endDate);

    const map = {};
    const staffIds = new Set([...Object.keys(dayData), ...Object.keys(handoverDays)]);
    for (const staff of staffIds) {
      if (staffFilter && staff !== staffFilter) continue;
      const byDate = dayData[staff] || {};
      const hoByDate = handoverDays[staff] || {};
      // Union of the dates: a handover can land on a day with no collections of its own.
      const dates = new Set([...Object.keys(byDate), ...Object.keys(hoByDate)]);
      const days = [...dates].map((date) => {
        const d = byDate[date] || {};
        return { collected: num(d.collected), handedOver: num(d.handedOver) + num(hoByDate[date]) };
      });
      const totals = rollUpDays(days);
      map[staff] = {
        staffId: staff,
        staffName: nameOf(staff),
        collected: totals.collected,
        handedOver: totals.handedOver,
        notSubmitted: totals.notSubmitted,
        variance: [...dates].reduce((n, date) => n + num((byDate[date] || {}).variance), 0),
        days: dates.size,
        lastHandoverAt: handovers[staff]?.lastAt || "",
      };
    }

    // Merge each staff's CURRENT (cumulative) outstanding balance from the ledger. Only borrow the
    // ledger's name when we still don't have a better one (staff record / snapshot win).
    const balances = {};
    summarise(allEntries).forEach((s) => {
      balances[s.staffId] = s.outstanding;
      const row = map[s.staffId];
      if (row && (!row.staffName || row.staffName === "Unknown") && s.staffName && s.staffName !== "Unknown") row.staffName = s.staffName;
    });
    const rows = Object.values(map).map((r) => ({
      ...r,
      variance: Math.round(r.variance * 100) / 100,
      outstanding: Math.round((balances[r.staffId] || 0) * 100) / 100,
    })).sort((a, b) => b.notSubmitted - a.notSubmitted || b.collected - a.collected);

    const totals = rows.reduce((t, r) => ({
      collected: t.collected + r.collected,
      handedOver: t.handedOver + r.handedOver,
      notSubmitted: t.notSubmitted + r.notSubmitted,
      variance: t.variance + r.variance,
      outstanding: t.outstanding + r.outstanding,
    }), { collected: 0, handedOver: 0, notSubmitted: 0, variance: 0, outstanding: 0 });

    res.status(200).json({ window: { startDate, endDate }, rows, totals, staffId: staffFilter || null });
  } catch (err) {
    logError("LEDGER CONTROLLER - STATEMENT: ", err.message);
    res.status(500).json({ message: "Error building statement", error: err.message });
  }
};

// GET /reports/ledger/daybook?staff=&startDate=&endDate=
// A passbook-style DAILY flow for ONE employee: one row per date with what they collected, handed over,
// the day's short/excess, and a RUNNING balance that carries the previous day's remaining into the next.
const getDaybook = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const startDate = isoDate(req.query.startDate) || new Date().toISOString().slice(0, 10);
    const endDate = isoDate(req.query.endDate) || startDate;

    const self = `${req.user._id || req.user.id || ""}`;
    const reqStaff = req.query.staff || "";
    if (!canManage(req) && reqStaff && reqStaff !== self) {
      return res.status(403).json({ message: "You can only view your own daybook" });
    }
    const staffId = canManage(req) ? (reqStaff || self) : self;
    if (!staffId) return res.status(400).json({ message: "staff is required" });

    const entries = await loadEntries(adminId, staffId);
    const { data: dayData, names: snapNames } = await perStaffDayData(adminId, startDate, endDate);
    const mine = dayData[staffId] || {};

    const dbNames = await staffNameMap(adminId);
    let staffName = dbNames[staffId] || snapNames[staffId] || "Employee";
    if (staffName === "Employee") entries.forEach((e) => { if (e.staffName && e.staffName !== "Unknown") staffName = e.staffName; });

    // Brought forward: the balance built up from entries dated BEFORE this window.
    const opening = entries.filter((e) => (e.date || "") < startDate && affectsBalance(e)).reduce((s, e) => s + num(e.delta), 0);

    // Build one bucket per active date inside the window.
    const days = {};
    const ensure = (d) => (days[d] || (days[d] = { date: d, collected: 0, handedOver: 0, handover: 0, variance: 0, shortfall: 0, excess: 0, settlement: 0, adjustment: 0, movement: 0, unsettled: false }));

    // Collected (live on open days / closing snapshot on closed days) + handed over + the day's variance.
    for (const date of Object.keys(mine)) {
      const src = mine[date];
      const d = ensure(date);
      d.collected += num(src.collected);
      d.handedOver += num(src.handedOver);
      d.variance += num(src.variance);
    }
    for (const e of entries) {
      const date = e.date || "";
      if (date < startDate || date > endDate) continue;
      const d = ensure(date);
      if (affectsBalance(e)) d.movement += num(e.delta);
      if (e.kind === "shortfall") { d.shortfall += num(e.amount); if (!e.settled) d.unsettled = true; }
      else if (e.kind === "excess") d.excess += num(e.amount);
      else if (e.kind === "settlement") d.settlement += num(e.amount);
      // A direct handover IS money handed over — it belongs in that column, not in a separate one, or
      // the day would read as though the desk never submitted the cash.
      else if (e.kind === "handover") { d.handedOver += num(e.amount); d.handover += num(e.amount); }
      else if (e.kind === "adjustment") d.adjustment += num(e.delta);
    }

    const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
    const statusOf = (d) => {
      if (d.variance <= -0.5 && d.unsettled) return "short";
      if (d.variance >= 0.5) return "excess";
      if (d.settlement > 0.5) return "settled";
      // A day whose cash is still in the desk is NOT "cleared" — it is pending collection, and saying
      // otherwise is what let a day sit unnoticed with money still in the drawer.
      if (notSubmitted(d.collected, d.handedOver) > 0.5) return "pending";
      if (d.collected > 0.5 || d.handedOver > 0.5) return "cleared";
      if (Math.abs(d.movement) >= 0.5) return "adjusted";
      return "none";
    };

    let bal = opening;
    const rows = Object.values(days)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((d) => {
        const openingBal = bal;
        bal += d.movement;
        return {
          date: d.date,
          collected: round(d.collected),
          handedOver: round(d.handedOver),
          // What is still in the desk FOR THAT DAY, so the accountant can collect one day at a time
          // instead of only a lump sum across the period.
          notSubmitted: notSubmitted(d.collected, d.handedOver),
          handover: round(d.handover),
          variance: round(d.variance),
          shortfall: round(d.shortfall),
          excess: round(d.excess),
          settlement: round(d.settlement),
          opening: round(openingBal),
          closing: round(bal),
          status: statusOf(d),
        };
      });

    res.status(200).json({
      staffId, staffName, window: { startDate, endDate },
      opening: round(opening),
      closing: round(bal),
      rows,
    });
  } catch (err) {
    logError("LEDGER CONTROLLER - DAYBOOK: ", err.message);
    res.status(500).json({ message: "Error building daybook", error: err.message });
  }
};

// GET /reports/ledger/summary — per-staff outstanding balances + aging for the whole hospital.
const getLedgerSummary = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const entries = await loadEntries(adminId);
    const summary = summarise(entries);

    // Prefer the current staff record for the display name (falls back to the entry snapshot).
    const dbNames = await staffNameMap(adminId);
    summary.forEach((s) => { if (dbNames[s.staffId]) s.staffName = dbNames[s.staffId]; });

    // Aging: for anyone still owing, how old is their earliest unrecovered shortfall.
    const oldestByStaff = {};
    for (const e of entries) {
      if (e.kind === "shortfall" && num(e.delta) > 0) {
        const d = e.date || (e.createdAt || "").slice(0, 10);
        if (d && (!oldestByStaff[e.staffId] || d < oldestByStaff[e.staffId])) oldestByStaff[e.staffId] = d;
      }
    }
    const todayMs = Date.now();
    const withAging = summary.map((s) => {
      const owes = s.outstanding > 0.5;
      const oldest = owes ? (oldestByStaff[s.staffId] || null) : null;
      const agingDays = oldest ? Math.max(0, Math.floor((todayMs - new Date(`${oldest}T00:00:00`).getTime()) / 86400000)) : 0;
      return { ...s, oldestDue: oldest, agingDays };
    }).sort((a, b) => b.outstanding - a.outstanding);

    const totalOutstanding = withAging.reduce((s, r) => s + Math.max(0, r.outstanding), 0);
    const owingCount = withAging.filter((r) => r.outstanding > 0.5).length;
    res.status(200).json({ summary: withAging, totalOutstanding, owingCount });
  } catch (err) {
    logError("LEDGER CONTROLLER - SUMMARY: ", err.message);
    res.status(500).json({ message: "Error loading ledger summary", error: err.message });
  }
};

// POST /reports/ledger/entry — record a manual settlement or adjustment against a staff member.
// Body: { staffId, staffName, kind: "settlement"|"adjustment", amount, direction?, note, date }
const postEntry = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: "Not allowed to post ledger entries" });
    const adminId = scopeKey(req);
    const staffId = `${req.body?.staffId || ""}`.trim();
    if (!staffId) return res.status(400).json({ message: "staffId is required" });

    // `handover` is cash taken off a receptionist DURING the day. The desk does not wait for a day-end
    // closing to hand money in, so the ledger must be able to record it whenever it actually happens.
    // shortfall / excess are here so the ledger can record a counted difference itself. Collecting a
    // day's cash asks the same questions the daily closing asks, and must produce the same entries.
    const KINDS = ["settlement", "adjustment", "handover", "shortfall", "excess"];
    const kind = KINDS.includes(req.body?.kind) ? req.body.kind : "settlement";
    // A shortfall the accountant settled on the spot is history, not a debt.
    const settled = kind === "shortfall" ? !!req.body?.settled : true;
    const amount = Math.round(Math.abs(num(req.body?.amount)) * 100) / 100;
    if (!(amount > 0)) return res.status(400).json({ message: "A positive amount is required" });

    const direction = req.body?.direction === "increase" ? "increase" : "decrease";
    const delta = deltaFor(kind, amount, direction, settled);

    const now = new Date().toISOString();
    const date = isoDate(req.body?.date) || now.slice(0, 10);
    const actor = { id: req.user._id || req.user.id || "", name: req.user.name || req.user.username || "" };
    const _id = `ledger:${adminId}:mn:${date}:${Date.now()}`;

    const doc = {
      _id,
      type: "ledgerEntry",
      adminId,
      staffId,
      staffName: `${req.body?.staffName || "Unknown"}`,
      date,
      kind,
      amount,
      delta,
      settled,
      reasonCode: `${req.body?.reasonCode || ""}`.slice(0, 40),
      note: `${req.body?.note || ""}`.slice(0, 500),
      source: "manual",
      createdBy: actor,
      createdAt: now,
      updatedAt: now,
    };
    await dbLedger.put(doc);
    eventBus.broadcast("ledger");
    res.status(200).json({ message: "Ledger entry recorded", entry: doc });
  } catch (err) {
    logError("LEDGER CONTROLLER - POST: ", err.message);
    res.status(500).json({ message: "Error recording ledger entry", error: err.message });
  }
};

// DELETE /reports/ledger/entry/:id — remove a manual entry (mistaken settlement/adjustment). Closing-
// derived entries are managed by the closing and cannot be deleted here.
const deleteEntry = async (req, res) => {
  try {
    if (!canManage(req)) return res.status(403).json({ message: "Not allowed" });
    const adminId = scopeKey(req);
    const id = `${req.params.id || ""}`;
    if (!id.startsWith(`ledger:${adminId}:mn:`)) {
      return res.status(400).json({ message: "Only manual ledger entries can be removed" });
    }
    const doc = await dbLedger.get(id);
    await dbLedger.remove(doc);
    eventBus.broadcast("ledger");
    res.status(200).json({ message: "Entry removed" });
  } catch (err) {
    if (err.status === 404 || err.statusCode === 404) return res.status(404).json({ message: "Entry not found" });
    logError("LEDGER CONTROLLER - DELETE: ", err.message);
    res.status(500).json({ message: "Error removing entry", error: err.message });
  }
};

module.exports = { getLedger, getLedgerSummary, getStatement, getDaybook, getHandovers, postEntry, deleteEntry, reconcileClosingLedger };
