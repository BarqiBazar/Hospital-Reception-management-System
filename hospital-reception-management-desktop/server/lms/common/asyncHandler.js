/**
 * @module LMS/AsyncHandler
 * Express 4 does not forward rejected promises from async handlers to the error middleware (Express 5
 * does). Every LMS route is wrapped so a thrown LmsError becomes a JSON answer instead of a hung request.
 */
const { logError } = require("../../utils/logger");
const { LmsError } = require("./errors");

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch((err) => {
    if (res.headersSent) return next(err);
    if (err instanceof LmsError) {
      return res.status(err.status).json({ message: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) });
    }
    // Never leak internals (paths, stack, database text) to the client.
    logError("LMS ROUTE ERROR: ", err && err.stack ? err.stack : err);
    return res.status(500).json({ message: "Internal server error", code: "LMS_INTERNAL" });
  });
};

module.exports = { asyncHandler };
