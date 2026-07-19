const { dbClosings } = require("../db/config");
const { logError } = require("../utils/logger");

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

    // Normalise the per-receptionist lines the client sends.
    const lines = Array.isArray(req.body?.lines)
      ? req.body.lines.map((l) => {
          const systemCash = num(l.systemCash);
          const countedCash = num(l.countedCash);
          return {
            key: `${l.key || ""}`,
            name: `${l.name || "Unknown"}`,
            visits: num(l.visits),
            systemCash,
            countedCash,
            variance: countedCash - systemCash,
          };
        })
      : [];

    const systemCash = lines.reduce((s, l) => s + l.systemCash, 0);
    const countedCash = lines.reduce((s, l) => s + l.countedCash, 0);

    const _id = `closing:${adminId}:${date}`;
    const now = new Date().toISOString();
    const savedBy = { id: req.user._id || req.user.id || "", name: req.user.name || req.user.username || "" };

    const doc = {
      _id,
      type: "closing",
      adminId,
      date,
      lines,
      systemCash,
      countedCash,
      variance: countedCash - systemCash,
      digital: num(req.body?.digital),
      program: num(req.body?.program),
      visits: num(req.body?.visits),
      notes: `${req.body?.notes || ""}`.slice(0, 1000),
      savedBy,
      savedAt: now,
      updatedAt: now,
    };

    // Upsert: preserve _rev + the original savedAt/creator if it already exists.
    try {
      const existing = await dbClosings.get(_id);
      doc._rev = existing._rev;
      doc.savedAt = existing.savedAt || now;
      doc.createdBy = existing.savedBy || savedBy;
    } catch (e) {
      if (e.status !== 404 && e.statusCode !== 404) throw e;
    }

    await dbClosings.put(doc);
    res.status(200).json({ message: `Daily closing for ${date} saved`, closing: doc });
  } catch (err) {
    logError("CLOSING CONTROLLER - SAVE: ", err.message);
    res.status(500).json({ message: "Error saving closing", error: err.message });
  }
};

module.exports = { getClosing, saveClosing };
