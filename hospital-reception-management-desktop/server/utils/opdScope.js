// OPD desk scoping (government-hospital model).
//
// A receptionist is meant to work only the OPD desk(s) they were assigned when their account was
// created. Everyone else is unrestricted:
//   - Super Admin        (req.user.role === "admin")
//   - Medical Supt. (MS) (staffRole === "admin")
//   - Accountant         (staffRole === "accountant")
//
// Assignment lives on the staff document as `allowedOpds`. TWO shapes exist and both are honoured:
//
//   • desk CODES — ["general", "laboratory"]. What the staff form produces, and what the reception
//     screen reads to decide which desk a user may open. This is the current model.
//   • legacy OPD DOCUMENTS — [{ id, name }], from before desks were typed. Matched by OPD id.
//
// A legacy single `department: { id, name }` is treated as an allow-list of one, and a receptionist
// with NOTHING assigned stays unrestricted (non-breaking) — the admin opts a desk into restriction by
// assigning its desk(s).
//
// Checking only the OPD id meant a code-based assignment enforced nothing at all: `o.id` is undefined
// for every entry of ["general", …], the id list came out empty, and the user fell through to
// "unrestricted". Multi-desk therefore looked configured while restricting nobody.

/** Is this user a front-desk receptionist (the only restricted role)? */
const isReceptionist = (user) =>
  user?.role !== "admin" && (user?.staffRole || "receptionist") === "receptionist";

const norm = (v) => `${v || ""}`.trim().toLowerCase();

/**
 * Split a user's assignment into the two vocabularies it can be expressed in.
 * @returns {{codes: string[], ids: string[]}|null} null means "no restriction".
 */
const resolveAllowedDesks = (user) => {
  if (!isReceptionist(user)) return null;

  const list = Array.isArray(user?.allowedOpds) ? user.allowedOpds : [];
  const codes = list.filter((x) => typeof x === "string" && x.trim()).map(norm);
  const ids = list.map((o) => (o && typeof o === "object" ? o.id : null)).filter(Boolean);

  // Single-desk accounts saved before multi-desk existed carry only `opdType`.
  if (!codes.length && !ids.length && user?.opdType) codes.push(norm(user.opdType));
  // Older still: a single `department` OPD document.
  if (!codes.length && !ids.length && user?.department?.id) ids.push(user.department.id);

  if (!codes.length && !ids.length) return null; // nothing assigned → unrestricted (back-compat)
  return { codes, ids };
};

/** Back-compat export: just the OPD ids, or null for "no restriction". */
const resolveAllowedOpdIds = (user) => {
  const allowed = resolveAllowedDesks(user);
  return allowed && allowed.ids.length ? allowed.ids : null;
};

/**
 * May this user record a collection at this desk?
 *
 * @param user      the signed-in staff member
 * @param opdId     the OPD document id on the transaction (legacy assignments match on this)
 * @param deskCode  the desk the fee was taken at — general | emergency | specialist | laboratory
 *                  (the transaction's `category.code`); what a modern assignment matches on.
 */
const isOpdAllowed = (user, opdId, deskCode) => {
  const allowed = resolveAllowedDesks(user);
  if (!allowed) return true;

  // A desk-code assignment is the authoritative one when present.
  if (allowed.codes.length) {
    if (!deskCode) return true; // non-desk collection (e.g. a pure lab fee carrying no category)
    return allowed.codes.includes(norm(deskCode));
  }

  if (!opdId) return true;
  return allowed.ids.includes(opdId);
};

module.exports = { isReceptionist, resolveAllowedDesks, resolveAllowedOpdIds, isOpdAllowed };
