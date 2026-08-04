const bcrypt = require("bcryptjs");
const { logInfo, logWarning } = require("./logger");

/**
 * Bring the SEEDED accounts on an EXISTING install up to the current defaults.
 *
 * Why this exists: `seedBaseAccountsIfEmpty` only runs when the accounts database is empty. Any
 * machine that has ever synced from the production CouchDB already has an admin, so it skips — which
 * means changing a default username or password in build-base.js has no effect whatsoever on a real
 * hospital. The credentials in the release notes then do not match the credentials in the system,
 * which is exactly what happened: the documented reception logins simply did not exist.
 *
 * The rules that make this safe to run on a live system:
 *
 *   1. It only touches the SEEDED accounts, addressed by their deterministic `_id`. An account the
 *      hospital created itself is never considered.
 *   2. A password is only reset if it STILL MATCHES a known old default — i.e. nobody has changed it.
 *      A hospital that has already set a real password keeps it, and this is checked with bcrypt
 *      rather than assumed.
 *   3. A username is only renamed if it still holds its old seeded value.
 *
 * So it converges a fresh-but-synced install onto the documented defaults, and leaves a hospital that
 * has started using the system alone.
 */

/**
 * The documented credentials, per seeded account.
 *
 *   `id`          the deterministic seed id — only these documents are ever considered
 *   `username`    what the account should be called
 *   `wasUsername` names an earlier build may have left behind, renamed back if still in place
 *   `password`    the documented starter password
 *   `otherPws`    starter passwords other builds used; matching one means nobody has changed it
 *
 * One build briefly renamed the reception desks to `receptiongeneral` (etc.) and set every password
 * to `Admin@123`. Those are listed here so any machine that ran it is brought back to the documented
 * logins rather than being stranded on credentials no release note describes.
 */
const SEEDED = [
  { id: "staff-ms", username: "ms", wasUsername: [], password: "Ms@12345", otherPws: ["Admin@123"] },
  { id: "staff-accountant", username: "accountant", wasUsername: [], password: "Accounts@123", otherPws: ["Admin@123"] },
  { id: "staff-reception-general", username: "reception_general", wasUsername: ["receptiongeneral"], password: "Reception@123", otherPws: ["Admin@123"] },
  { id: "staff-reception-emergency", username: "reception_emergency", wasUsername: ["receptionemergency"], password: "Reception@123", otherPws: ["Admin@123"] },
  { id: "staff-reception-specialist", username: "reception_specialist", wasUsername: ["receptionspecialist"], password: "Reception@123", otherPws: ["Admin@123"] },
  { id: "staff-reception-laboratory", username: "reception_laboratory", wasUsername: ["receptionlaboratory"], password: "Reception@123", otherPws: ["Admin@123"] },
];

const matchesAny = async (hash, candidates) => {
  for (const c of candidates) {
    try { if (await bcrypt.compare(c, hash)) return true; } catch (e) { /* malformed hash - treat as changed */ }
  }
  return false;
};

/**
 * @returns {Promise<{renamed: string[], reset: string[], skipped: string[]}>}
 */
async function reconcileSeededAccounts() {
  const db = require("../db/config");
  const renamed = [];
  const reset = [];
  const skipped = [];

  for (const spec of SEEDED) {
    let doc;
    try { doc = await db.dbStaff.get(spec.id); }
    catch (e) { continue; }                       // not a seeded install, or the account was deleted
    if (!doc || doc.type === "_design") continue;

    let touched = false;

    // Rename only if it still carries a name some build left behind. A hospital that renamed the
    // account chose that name deliberately and keeps it.
    if (spec.wasUsername.includes(doc.username) && doc.username !== spec.username) {
      renamed.push(`${doc.username} -> ${spec.username}`);
      doc.username = spec.username;
      touched = true;
    }

    // Restore the documented password only if the current one is a starter from some build — i.e.
    // nobody has set a real one. Verified with bcrypt, never assumed.
    if (doc.password && await matchesAny(doc.password, spec.otherPws)) {
      doc.password = await bcrypt.hash(spec.password, 10);
      reset.push(doc.username);
      touched = true;
    } else if (doc.password && !(await matchesAny(doc.password, [spec.password]))) {
      skipped.push(doc.username);                 // a real password is in use - left alone
    }

    // Older seeds stored an invented salary; the field no longer exists in the system.
    if (doc.salary !== undefined) { delete doc.salary; touched = true; }

    if (touched) {
      doc.updatedAt = new Date().toISOString();
      await db.dbStaff.put(doc);
    }
  }

  if (renamed.length || reset.length) {
    logWarning("=".repeat(70));
    if (renamed.length) logWarning(`[Accounts] Renamed to the documented logins: ${renamed.join(", ")}`);
    if (reset.length) logWarning(`[Accounts] Starter password restored to the documented default for: ${reset.join(", ")}`);
    if (skipped.length) logInfo(`[Accounts] Left alone (a real password is set): ${skipped.join(", ")}`);
    logWarning("[Accounts] Change these after signing in (account menu -> Change password).");
    logWarning("=".repeat(70));
  }
  return { renamed, reset, skipped };
}

module.exports = { reconcileSeededAccounts, SEEDED };
