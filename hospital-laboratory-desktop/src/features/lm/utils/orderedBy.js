/**
 * The HMS account that created a laboratory order (the receptionist at the fee desk, or the Super Admin), as stored by the
 * server on the order (`orderedBy`). Display only: ownership is decided on the server by the full account id.
 */

const ROLE_LABEL = { receptionist: "Receptionist", accountant: "Accountant", admin: "Medical Superintendent", lab_technician: "Laboratory Technician" };
const DESK_LABEL = { laboratory: "Laboratory", general: "General OPD", emergency: "Emergency OPD", specialist: "Specialist OPD" };

/** "Ordered from General OPD" for the desk stored on the order (`originDesk`); "" for older orders without one. */
export const originDeskText = (desk) => (DESK_LABEL[desk] ? `Ordered from ${DESK_LABEL[desk]}` : "");

/** Short account id shown next to the name (server-made; derived from the id for older payloads). */
export const accountCodeOf = (ob) => {
  if (!ob) return "";
  if (ob.accountCode) return String(ob.accountCode);
  return String(ob.accountId || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
};

/** The person's name, falling back to the username, then to "Unknown account". */
export const orderedByName = (ob) => {
  if (!ob || !ob.accountId) return "Not recorded";
  return String(ob.name || ob.username || "Unknown account");
};

/** "Receptionist", "Super Admin", ... or "" when the role was not recorded. */
export const orderedByRole = (ob) => {
  if (!ob || !ob.accountId) return "";
  if (ob.role === "admin") return "Super Admin";
  return ob.staffRole ? ROLE_LABEL[ob.staffRole] || String(ob.staffRole) : "";
};

/** One line: "Asma Khan (ID 1A2B3C4D)". */
export const orderedByText = (ob) => {
  if (!ob || !ob.accountId) return "Not recorded";
  return `${orderedByName(ob)} (ID ${accountCodeOf(ob)})`;
};

/** Tooltip with everything known: full account id, username and role. */
export const orderedByTitle = (ob) => {
  if (!ob || !ob.accountId) return "The creating account was not recorded for this order.";
  const parts = [`Account ID: ${ob.accountId}`];
  if (ob.username) parts.push(`Username: ${ob.username}`);
  const role = orderedByRole(ob);
  if (role) parts.push(`Role: ${role}`);
  return parts.join("\n");
};
