/**
 * The CNIC: 13 digits, written 99999-9999999-9. Dashes and spaces are ignored.
 * The screens' copy of server/utils/cnic.js (the server is the authority); a test keeps the two the same.
 */
export const cnicDigits = (value) => `${value ?? ""}`.replace(/\D/g, "");

export const isValidCnic = (value) => /^[\d\s-]*$/.test(`${value ?? ""}`) && cnicDigits(value).length === 13;

/** While typing: digits only, with the dashes put in. */
export const formatCnic = (raw) => {
  const d = cnicDigits(raw).slice(0, 13);
  if (d.length <= 5) return d;
  if (d.length <= 12) return `${d.slice(0, 5)}-${d.slice(5)}`;
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
};
