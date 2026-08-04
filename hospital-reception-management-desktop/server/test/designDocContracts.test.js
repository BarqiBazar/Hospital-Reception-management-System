const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

/**
 * EVERY VIEW A CONTROLLER QUERIES MUST EXIST.
 *
 * `updateStaffMember` queried "staff/byUsernameCnicAndContactNumber", which was never defined in
 * designDocs/staff.design.js. PouchDB throws on a missing named view, the controller's catch-all turned
 * that into a blanket 500 ("Error editing staff details"), and so editing a username, CNIC or contact
 * number failed EVERY time — while editing any other field worked, because the broken query only ran
 * when one of those three changed. It stayed invisible for as long as nobody read the server log.
 *
 * The design docs are REQUIRED rather than parsed, so this compares against what the database will
 * actually be given. It needs no database, runs in milliseconds, and fails the moment a view is
 * renamed or invented.
 */

const SERVER = path.resolve(__dirname, "..");

/** Every view defined across the design docs, as a set of "doc/view". */
const definedViews = () => {
  const out = new Set();
  const dir = path.join(SERVER, "designDocs");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".design.js"))) {
    const mod = require(path.join(dir, file));
    for (const exported of Object.values(mod)) {
      const docs = Array.isArray(exported) ? exported : [exported];
      for (const doc of docs) {
        const id = doc && doc._id;
        if (typeof id !== "string" || !id.startsWith("_design/")) continue;
        const name = id.slice("_design/".length);
        for (const view of Object.keys(doc.views || {})) out.add(`${name}/${view}`);
      }
    }
  }
  return out;
};

/** Every view the server actually asks for, with where it was asked. */
const queriedViews = () => {
  const hits = [];
  for (const dir of ["controllers", "utils"]) {
    const full = path.join(SERVER, dir);
    if (!fs.existsSync(full)) continue;
    for (const file of fs.readdirSync(full).filter((f) => f.endsWith(".js"))) {
      const text = fs.readFileSync(path.join(full, file), "utf8");
      for (const m of text.matchAll(/\.query\(\s*["'`]([A-Za-z0-9_-]+\/[A-Za-z0-9_]+)["'`]/g)) {
        hits.push({ view: m[1], where: `${dir}/${file}` });
      }
    }
  }
  return hits;
};

test("every design-doc view the server queries actually exists", () => {
  const defined = definedViews();
  assert.ok(defined.size > 20, `expected the design docs to define many views, found ${defined.size}`);

  // No exemptions: every view referenced anywhere in the server resolves today, so the bar stays
  // "all of them" rather than a list that quietly grows.
  const missing = queriedViews().filter((h) => !defined.has(h.view));

  const detail = missing.map((m) => `  ${m.view}  ← ${m.where}`).join("\n");
  assert.equal(missing.length, 0, `These views are queried but never defined:\n${detail}`);
});

test("the index staff editing depends on exists, and the broken name is gone", () => {
  const defined = definedViews();
  assert.ok(
    defined.has("staff/byAdminIdUsernameCnicAndContactNumber"),
    "the admin-scoped uniqueness index that staff editing depends on has gone missing"
  );
  const regressed = queriedViews().filter((h) => h.view === "staff/byUsernameCnicAndContactNumber");
  assert.deepEqual(regressed, [], "the non-existent view that broke staff editing is being queried again");
});

test("the indexes the money paths depend on all exist", () => {
  const defined = definedViews();
  for (const view of [
    "transactions/listByDate",        // ledger paging + rollups
    "transactions/facets",            // own-collections / status / handover ranges
    "transactions/byCategoryDate",    // desk filter
    "transactions/byPatientTypeDate", // patient-category filter
    "transactions/byPatient",         // visit history + first-visit check
    "patients/search",                // patient lookup + card-number uniqueness
    "settings/byUserId",              // pricing reads this on every fee
  ]) {
    assert.ok(defined.has(view), `${view} is missing — a money path depends on it`);
  }
});
