/**
 * The CNIC: 13 digits, usually written 99999-9999999-9. Dashes and spaces are ignored.
 * Pure functions only. interface/src/utils/cnic.js is the screens' copy and a test keeps the two the same.
 */
const cnicDigits = (value) => `${value ?? ""}`.replace(/\D/g, "");

const isValidCnic = (value) => /^[\d\s-]*$/.test(`${value ?? ""}`) && cnicDigits(value).length === 13;

/** The answer when a registration arrives without one. Every patient has to have it (a child: the parent's). */
const CNIC_REQUIRED = Object.freeze({ code: "CNIC_REQUIRED", message: "The patient's 13-digit CNIC is required (for a child, the parent's CNIC)." });

module.exports = { cnicDigits, isValidCnic, CNIC_REQUIRED };
