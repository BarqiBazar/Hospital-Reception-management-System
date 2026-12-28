/**
 * @module LM/Errors
 * Typed errors for the LM module. `status` is the HTTP status the route layer answers with; HMS
 * convention is `{ message }`, and `code` is an extra machine-readable field the UI may use.
 */
class LmError extends Error {
  constructor(code, message, status = 400, details) {
    super(message);
    this.name = "LmError";
    this.code = code;
    this.status = status;
    if (details !== undefined) this.details = details;
  }
}

const isConflict = (e) => !!e && (e.status === 409 || e.statusCode === 409 || e.name === "conflict");
const isNotFound = (e) => !!e && (e.status === 404 || e.statusCode === 404 || e.name === "not_found");

module.exports = { LmError, isConflict, isNotFound };
