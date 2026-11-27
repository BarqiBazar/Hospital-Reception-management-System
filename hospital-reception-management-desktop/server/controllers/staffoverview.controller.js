const { dbStaff, dbTransactions } = require("../db/config");
const { logError } = require("../utils/logger");
const { startOfDay, endOfDay, parseISO } = require("date-fns");
const { hasBalance, reportAmountOf } = require("../utils/balance");
const { readCollections, collectorIdOf } = require("../utils/collections");

/**
 * Medical Superintendent hospital overview (staff workflow + presence). For a chosen day it joins every
 * staff member with that day's activity, so the MS sees — at a glance — who is present/absent, who is
 * carrying the workload (visits + cash handled), and how the OPDs are performing. All derived from data
 * the system already captures (staff `lastLogin` + fee transactions); no manual attendance entry needed.
 *
 * Presence rule: PRESENT if the member logged in on the selected day (only meaningful for "today", since
 * lastLogin holds just the latest login) OR handled at least one collection that day; otherwise ABSENT.
 */

const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);
// Super Admin (admin) and the Medical Superintendent (staffRole "admin") get the hospital overview.
const canView = (req) => req.user.role === "admin" || req.user.staffRole === "admin";

const isoDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null);
const localISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const getStaffOverview = async (req, res) => {
  try {
    if (!canView(req)) return res.status(403).json({ message: "Not allowed" });
    const adminId = scopeKey(req);

    const dayStr = isoDay(req.query.date) || localISODate(new Date());
    const isToday = dayStr === localISODate(new Date());
    const start = startOfDay(parseISO(dayStr)).getTime();
    const end = endOfDay(parseISO(dayStr)).getTime();

    // --- staff roster
    const staffRes = await dbStaff.query("staff/byAdminId", { key: adminId, include_docs: true });
    const roster = (staffRes.rows || []).map((r) => r.doc).filter(Boolean);

    // --- the day's fee transactions — DATE-SCOPED via the [adminId, createdAt] index (listByDate).
    // A one-day pad on each side (plain YYYY-MM-DD keys) absorbs any UTC/local boundary difference; the
    // exact millisecond window is then applied in memory over that small slice — never a full scan.
    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const loKey = dayKey(start - 86400000);
    const hiKey = dayKey(end + 86400000);
    const txRes = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, loKey],
      endkey: [adminId, hiKey + "￿"],
      reduce: false,
    });
    const txns = txRes.rows
      .map((r) => r.value)
      .filter((t) => t && t.category && t.status !== "delete" && t.status !== "void")
      .filter((t) => { const ts = new Date(t.createdAt || 0).getTime(); return ts >= start && ts <= end; });

    // --- aggregate activity per staff member + per OPD
    const byStaff = {};
    const byOpd = {};
    let revenue = 0, cash = 0, digital = 0, program = 0;
    const activeOpdIds = new Set();

    for (const t of txns) {
      const billed = Number(t.grandTotal ?? t.fee?.total) || 0;
      const method = t.paymentMethod || "cash";
      const ts = new Date(t.createdAt || 0).getTime();

      // A bill can be part scheme-billed and part collected, so read the split off the transaction;
      // older rows have no split and fall back to the method they were recorded under.
      const programAmt = t.fee?.programme != null ? Number(t.fee.programme) || 0 : (method === "health_card" ? billed : 0);
      const collected = t.fee?.collected != null ? Number(t.fee.collected) || 0 : Math.max(0, billed - programAmt);
      // An unpaid or part-paid visit counts only what has been received on it that day.
      const amount = reportAmountOf(t, billed, programAmt, collected);

      program += programAmt;
      if (collected > 0) { if (method === "cash") cash += collected; else digital += collected; }
      revenue += collected;

      const uid = t.createdByUser?._id || t.createdBy || "unknown";
      const s = byStaff[uid] || { visits: 0, cash: 0, digital: 0, program: 0, total: 0, first: null, last: null };
      s.visits += 1; s.total += amount;
      s.program += programAmt;
      if (collected > 0) { if (method === "cash") s.cash += collected; else s.digital += collected; }
      s.first = s.first == null ? ts : Math.min(s.first, ts);
      s.last = s.last == null ? ts : Math.max(s.last, ts);
      byStaff[uid] = s;

      const oid = t.opd?.id || "none";
      if (t.opd?.id) activeOpdIds.add(t.opd.id);
      const o = byOpd[oid] || { key: oid, name: t.opd?.name || "Unassigned", visits: 0, total: 0, cash: 0 };
      o.visits += 1; o.total += amount; if (method === "cash") o.cash += hasBalance(t) ? collected : amount;
      byOpd[oid] = o;
    }

    // --- balances received that day: credited to whoever RECEIVED them (it also shows they were at work)
    for (const c of await readCollections(adminId, start, end)) {
      const amount = Number(c.amount) || 0;
      const method = c.method || "cash";
      const ts = new Date(c.receivedAt).getTime();
      if (method === "cash") cash += amount; else digital += amount;
      revenue += amount;

      const uid = collectorIdOf(c);
      const s = byStaff[uid] || { visits: 0, cash: 0, digital: 0, program: 0, total: 0, first: null, last: null };
      s.total += amount;
      if (method === "cash") s.cash += amount; else s.digital += amount;
      s.first = s.first == null ? ts : Math.min(s.first, ts);
      s.last = s.last == null ? ts : Math.max(s.last, ts);
      byStaff[uid] = s;

      const oid = c.opd?.id || "none";
      const o = byOpd[oid] || { key: oid, name: c.opd?.name || "Unassigned", visits: 0, total: 0, cash: 0 };
      o.total += amount; if (method === "cash") o.cash += amount;
      byOpd[oid] = o;
    }

    // --- join roster with activity + derive presence
    let presentCount = 0;
    const staff = roster.map((m) => {
      const a = byStaff[m._id] || { visits: 0, cash: 0, digital: 0, program: 0, total: 0, first: null, last: null };
      const loginTs = m.lastLogin && m.lastLogin !== "N/A" ? new Date(m.lastLogin).getTime() : null;
      const loggedInOnDay = isToday && loginTs != null && loginTs >= start && loginTs <= end;
      const present = loggedInOnDay || a.visits > 0 || a.last != null;
      if (present) presentCount += 1;
      return {
        id: m._id,
        name: m.name || m.username || "Unknown",
        username: m.username || "",
        role: m.staffRole || "receptionist",
        department: m.department?.name || "",
        lastLogin: m.lastLogin && m.lastLogin !== "N/A" ? m.lastLogin : null,
        present,
        loggedInOnDay,
        visits: a.visits,
        cash: a.cash,
        digital: a.digital,
        program: a.program,
        total: a.total,
        firstActivity: a.first ? new Date(a.first).toISOString() : null,
        lastActivity: a.last ? new Date(a.last).toISOString() : null,
      };
    }).sort((x, y) => y.total - x.total || (y.present - x.present));

    const sortDesc = (o) => Object.values(o).sort((a, b) => b.total - a.total);

    res.status(200).json({
      date: dayStr,
      isToday,
      snapshot: {
        staffTotal: roster.length,
        presentCount,
        absentCount: roster.length - presentCount,
        visits: txns.length,
        revenue, cash, digital, program,
        activeOpds: activeOpdIds.size,
      },
      staff,
      byOpd: sortDesc(byOpd),
    });
  } catch (err) {
    logError("STAFF OVERVIEW CONTROLLER: ", err.message);
    console.error(err);
    res.status(500).json({ message: "Error building staff overview", error: err.message });
  }
};

module.exports = { getStaffOverview };
