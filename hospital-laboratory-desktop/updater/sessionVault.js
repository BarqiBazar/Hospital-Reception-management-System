"use strict";
/**
 * Keeps the signed-in session (the login token) encrypted on disk.
 *
 * Lives in shared/updater only because that folder is already copied into all three apps (server app, reception
 * desk, laboratory desk) and packed into every build; it has nothing to do with updating.
 *
 * The session used to be saved as plain text in the app's data folder. Now it is sealed with Electron's
 * `safeStorage` (Windows DPAPI / macOS Keychain / Linux keyring): only the same Windows user on the same PC can read
 * it back. A copied file is useless elsewhere. The PASSWORD is never stored by any app, only the login token.
 *
 *   seal(safeStorage, session)  ->  what to write to disk
 *   open(safeStorage, stored)   ->  { value, upgrade }   value = the session or null; upgrade = a plain-text copy
 *                                                        was found and should be rewritten sealed
 *   keepOnExit(session)         ->  false when the user left "Stay signed in" unticked
 *
 * Where encryption is not available (a Linux PC with no keyring) the session is stored as before, so sign-in keeps
 * working; nothing is lost, it is simply not encrypted there.
 */

const canSeal = (safeStorage) => !!safeStorage && typeof safeStorage.isEncryptionAvailable === "function" && safeStorage.isEncryptionAvailable();
const isSealed = (v) => !!v && typeof v === "object" && v.__sealed === 1 && typeof v.data === "string";

const seal = (safeStorage, session) => {
  if (session === null || session === undefined) return null;
  if (!canSeal(safeStorage)) return session;
  try {
    return { __sealed: 1, data: safeStorage.encryptString(JSON.stringify(session)).toString("base64") };
  } catch (e) {
    return session;
  }
};

const open = (safeStorage, stored) => {
  if (stored === null || stored === undefined) return { value: null, upgrade: false };
  if (isSealed(stored)) {
    if (!canSeal(safeStorage)) return { value: null, upgrade: false };
    try {
      return { value: JSON.parse(safeStorage.decryptString(Buffer.from(stored.data, "base64"))), upgrade: false };
    } catch (e) {
      return { value: null, upgrade: false };            // another Windows user / PC, or damaged: sign in again
    }
  }
  return { value: stored, upgrade: canSeal(safeStorage) };  // an older plain-text session: still valid, re-save it sealed
};

/**
 * The app opens at the sign-in screen every time. A session is kept after the app closes ONLY when it was explicitly
 * marked `remember: true` (an older build did that by default; those are now ended at exit too, except when marked).
 */
const keepOnExit = (session) => !!session && session.remember === true;

// ---- Saved logins (staff only) ---------------------------------------------------------------------------------------
// "Save this login on this PC": the username AND password are kept, sealed as one list. At the sign-in screen, typing two
// or three letters offers the matching saved usernames; picking one fills in the username and password. The password is
// only ever returned for the ONE username the user picked, never in the list of suggestions.
const MAX_SAVED = 20;
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

const upsertLogin = (list, { username, password } = {}) => {
  const u = String(username || "").trim();
  if (!u || !password) return Array.isArray(list) ? list : [];
  const rest = (Array.isArray(list) ? list : []).filter((x) => !same(x.username, u));
  return [{ username: u, password: String(password) }, ...rest].slice(0, MAX_SAVED);
};
const forgetLogin = (list, username) => (Array.isArray(list) ? list : []).filter((x) => !same(x.username, username));
/** Usernames (only) that contain what was typed, once at least `min` letters are typed. Names starting with it come first. */
const matchLogins = (list, text, min = 2) => {
  const q = String(text || "").trim().toLowerCase();
  if (q.length < min) return [];
  const names = (Array.isArray(list) ? list : []).map((x) => x.username).filter((n) => n.toLowerCase().includes(q));
  return [...names.filter((n) => n.toLowerCase().startsWith(q)), ...names.filter((n) => !n.toLowerCase().startsWith(q))];
};
const passwordFor = (list, username) => { const hit = (Array.isArray(list) ? list : []).find((x) => same(x.username, username)); return hit ? hit.password : null; };

module.exports = { seal, open, canSeal, keepOnExit, isSealed, upsertLogin, forgetLogin, matchLogins, passwordFor };
