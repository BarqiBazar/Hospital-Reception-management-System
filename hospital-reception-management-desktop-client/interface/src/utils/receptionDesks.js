export const DESKS = ["general", "emergency", "specialist", "laboratory"];

/**
 * The account's own desk: its primary desk (`opdType`), else the first desk assigned to it, else null. Registration
 * starts here (the server records the same desk on its laboratory orders).
 */
export const homeDesk = ({ allowedOpds, opdType } = {}) => {
  if (DESKS.includes(opdType)) return opdType;
  return (Array.isArray(allowedOpds) ? allowedOpds : []).find((d) => DESKS.includes(d)) || null;
};

/**
 * The desk buttons of Registration: exactly the desks ticked for the account in User Management (OPD Desk Access), in
 * the fixed order; an older single-desk account has only `opdType`. With nothing ticked, a supervisor (Super Admin,
 * Medical Superintendent) may work every desk and anyone else General OPD. The server enforces the ticked desks.
 */
export const registrationDesks = ({ allowedOpds, opdType, supervisor } = {}) => {
  const list = Array.isArray(allowedOpds) ? allowedOpds : [];
  const ticked = DESKS.filter((d) => list.includes(d));
  if (ticked.length) return ticked;
  if (DESKS.includes(opdType)) return [opdType];
  return supervisor ? [...DESKS] : ["general"];
};

/** Is this a General OPD account (its own desk is General OPD, or it names none)? */
export const isGeneralAccount = (account) => (homeDesk(account) || "general") === "general";
