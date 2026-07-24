const { dbClosings } = require("../db/config");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");
const { reconcileClosingLedger } = require("./ledger.controller");

/**
 * Daily cash closing (accountant day-end reconciliation). Persists ONE record per day per hospital:
 * the counted cash the accountant entered against the system cash, per receptionist, plus the variance
 * and an optional note. Stored in the local `closings` DB (syncs to CouchDB when sync is enabled).
 *
 * _id is deterministic — `closing:<adminId>:<YYYY-MM-DD>` — so saving the same day just updates it.
 */

const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);
// Staff token validation strips `permissions` from req.user, so gate on role/staffRole instead:
// Super Admin (admin), Medical Superintendent (staffRole "admin") and the Accountant may close the day.
const canReconcile = (req) =>
  req.user.role === "admin" ||
  req.user.staffRole === "accountant" ||
  req.user.staffRole === "admin";

const isoDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null);
const num = (n) => Number(n) || 0;

const getClosing = async (req, res) => {
  try {
    const adminId = scopeKey(req);
    const date = isoDate(req.query.date);
    if (!date) return res.status(400).json({ message: "A valid date (YYYY-MM-DD) is required" });
    const _id = `closing:${adminId}:${date}`;
    try {
      const doc = await dbClosings.get(_id);
      return res.status(200).json({ closing: doc });
    } catch (e) {
      if (e.status === 404 || e.statusCode === 404) return res.status(200).json({ closing: null });
      throw e;
    }
  } catch (err) {
    logError("CLOSING CONTROLLER - GET: ", err.message);
    res.status(500).json({ message: "Error loading closing", error: err.message });
  }
};

const saveClosing = async (req, res) => {
  try {
    if (!canReconcile(req)) return res.status(403).json({ message: "Not allowed to save a closing" });
    const adminId = scopeKey(req);
    const date = isoDate(req.body?.date);
    if (!date) return res.status(400).json({ message: "A valid date (YYYY-MM-DD) is required" });

    // Normalise the per-receptionist lines the client sends. Each line may carry a
    // discrepancy explanation (reasonCode + free-text note + whether it is settled)
    // so a variance in the desk cash is always accounted for.
    const lines = Array.isArray(req.body?.lines)
      ? req.body.lines.map((l) => {
          const systemCash = num(l.systemCash);
          const countedCash = num(l.countedCash);
          const variance = countedCash - systemCash;
          const hasVariance = Math.abs(variance) >= 0.5;
          return {
            key: `${l.key || ""}`,
            name: `${l.name || "Unknown"}`,
            visits: num(l.visits),
            systemCash,
            countedCash,
            variance,
            reasonCode: hasVariance ? `${l.reasonCode || ""}` : "",
            reasonNote: `${l.reasonNote || ""}`.slice(0, 500),
            // A balanced line is always "settled"; a variance is settled only when the
            // accountant marks it resolved (recovered / deposited / accounted for).
            settled: hasVariance ? !!l.settled : true,
            // One-by-one flow: each desk is confirmed individually before the day is closed.
            confirmed: !!l.confirmed,
          };
        })
      : [];

    const systemCash = lines.reduce((s, l) => s + l.systemCash, 0);
    const countedCash = lines.reduce((s, l) => s + l.countedCash, 0);

    // Discrepancy roll-up for day-end management / reporting.
    const shortTotal = lines.reduce((s, l) => s + (l.variance < 0 ? -l.variance : 0), 0);
    const excessTotal = lines.reduce((s, l) => s + (l.variance > 0 ? l.variance : 0), 0);
    const unresolvedTotal = lines.reduce(
      (s, l) => s + (Math.abs(l.variance) >= 0.5 && !l.settled ? Math.abs(l.variance) : 0),
      0
    );
    const unexplained = lines.some((l) => Math.abs(l.variance) >= 0.5 && !l.reasonCode);

    const _id = `closing:${adminId}:${date}`;
    const now = new Date().toISOString();
    const savedBy = { id: req.user._id || req.user.id || "", name: req.user.name || req.user.username || "" };

    // Whether this call finalises (closes) the day. Otherwise the day stays open for one-by-one saving.
    const closing = !!req.body?.close;
    const reopening = !!req.body?.reopen;
    const confirmedCount = lines.filter((l) => l.confirmed).length;

    const doc = {
      _id,
      type: "closing",
      adminId,
      date,
      lines,
      systemCash,
      countedCash,
      variance: countedCash - systemCash,
      shortTotal,
      excessTotal,
      unresolvedTotal,
      unexplained,
      confirmedCount,
      status: closing ? "closed" : "open",
      digital: num(req.body?.digital),
      program: num(req.body?.program),
      visits: num(req.body?.visits),
      notes: `${req.body?.notes || ""}`.slice(0, 1000),
      savedBy,
      savedAt: now,
      updatedAt: now,
    };

    // Closing-specific stamp (who closed it, when, and whether it was before the official time).
    if (closing) {
      doc.closedAt = now;
      doc.closedBy = savedBy;
      doc.closingTime = `${req.body?.closingTime || ""}`;
      doc.earlyClose = !!req.body?.earlyClose;
      doc.earlyReason = `${req.body?.earlyReason || ""}`.slice(0, 500);
    }

    // Upsert: preserve _rev + the original savedAt/creator if it already exists.
    try {
      const existing = await dbClosings.get(_id);
      doc._rev = existing._rev;
      doc.savedAt = existing.savedAt || now;
      doc.createdBy = existing.savedBy || savedBy;
      // Keep the original close stamp if the day was already closed and we're just re-saving
      // (unless the accountant is explicitly reopening the day).
      if (!closing && !reopening && existing.status === "closed") {
        doc.status = "closed";
        doc.closedAt = existing.closedAt;
        doc.closedBy = existing.closedBy;
        doc.closingTime = existing.closingTime;
        doc.earlyClose = existing.earlyClose;
        doc.earlyReason = existing.earlyReason;
      }
    } catch (e) {
      if (e.status !== 404 && e.statusCode !== 404) throw e;
    }

    await dbClosings.put(doc);

    // Keep each receptionist's running ledger in step with this closing: a confirmed desk with an
    // unrecovered shortfall carries forward as an amount owed; recovered/balanced desks clear it.
    try {
      await reconcileClosingLedger(adminId, date, lines, savedBy);
      eventBus.broadcast("ledger");
    } catch (e) {
      logError("CLOSING CONTROLLER - LEDGER SYNC: ", e.message);
    }

    eventBus.broadcast("closings");
    res.status(200).json({
      message: closing ? `Day ${date} closed` : `Daily closing for ${date} saved`,
      closing: doc,
    });
  } catch (err) {
    logError("CLOSING CONTROLLER - SAVE: ", err.message);
    res.status(500).json({ message: "Error saving closing", error: err.message });
  }
};

module.exports = { getClosing, saveClosing };
