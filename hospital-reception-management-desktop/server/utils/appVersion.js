/**
 * What GET /version answers (before sign-in): the server's version, and the oldest desk app it still works with.
 */

// Raise this when a change stops older desks working correctly with this server (a new payment rule, a changed API).
const MIN_DESK_VERSION = "1.1.0";

// server/package.json is kept at the app's version by scripts/set-version.js.
const SERVER_VERSION = require("../package.json").version;

const versionInfo = () => ({ app: "hrms-server", version: SERVER_VERSION, minDeskVersion: MIN_DESK_VERSION });

module.exports = { versionInfo, SERVER_VERSION, MIN_DESK_VERSION };
