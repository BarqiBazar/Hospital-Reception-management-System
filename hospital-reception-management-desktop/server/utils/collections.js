const { dbTransactions } = require("../db/config");

/**
 * Money received after billing, within an exact time window (by the time it was RECEIVED).
 * Errors are not swallowed: a report built without this money would be wrong, and a rollup would cache it that way.
 */
const readCollections = async (adminId, startMs, endMs) => {
  const resp = await dbTransactions.query("collections/byDate", {
    startkey: [adminId, new Date(startMs).toISOString()],
    endkey: [adminId, new Date(endMs).toISOString()],
  });
  return resp.rows
    .map((r) => r.value)
    .filter((c) => {
      if (!c) return false;
      const ms = new Date(c.receivedAt || 0).getTime();
      return ms >= startMs && ms <= endMs;
    });
};

const collectorIdOf = (c) => (c && c.receivedBy && c.receivedBy._id) || "unknown";
const collectorNameOf = (c) => (c && c.receivedBy && c.receivedBy.name) || "Unknown";

module.exports = { readCollections, collectorIdOf, collectorNameOf };
