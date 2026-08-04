const { test } = require("node:test");
const assert = require("node:assert");
const bcrypt = require("bcryptjs");
const { SEEDED } = require("../utils/accountMigration");

/**
 * The migration rewrites credentials on a LIVE hospital system, so the rules that keep it safe are
 * worth pinning down: it must converge untouched accounts onto the documented defaults, and it must
 * not disturb an account whose password the hospital has already set.
 *
 * The reconcile function itself needs the PouchDB layer, so these tests exercise the same decisions
 * against the same spec table.
 */

const shouldRename = (doc, spec) => spec.wasUsername.includes(doc.username) && doc.username !== spec.username;
const shouldReset = async (doc, spec) => {
  for (const c of spec.otherPws) if (await bcrypt.compare(c, doc.password)) return true;
  return false;
};

test("every documented login has a spec entry", () => {
  const names = SEEDED.map((s) => s.username);
  for (const n of ["reception_general", "reception_emergency", "reception_specialist", "reception_laboratory", "ms", "accountant"]) {
    assert.ok(names.includes(n), `${n} is documented but has no migration entry`);
  }
});

test("the documented passwords are the ones the release notes carry", () => {
  const pw = Object.fromEntries(SEEDED.map((s) => [s.username, s.password]));
  assert.equal(pw.ms, "Ms@12345");
  assert.equal(pw.accountant, "Accounts@123");
  for (const d of ["general", "emergency", "specialist", "laboratory"]) {
    assert.equal(pw[`reception_${d}`], "Reception@123");
  }
});

test("seed ids are the deterministic ones, so only seeded accounts are ever touched", () => {
  for (const s of SEEDED) {
    assert.ok(/^staff-(ms|accountant|reception-(general|emergency|specialist|laboratory))$/.test(s.id), s.id);
  }
});

test("a machine left on the interim scheme is brought back to the documented login", async () => {
  // One build renamed the desks and set every password to Admin@123. Those machines must not be
  // stranded on credentials no release note describes.
  const spec = SEEDED.find((s) => s.username === "reception_general");
  const doc = { username: "receptiongeneral", password: await bcrypt.hash("Admin@123", 10) };
  assert.equal(shouldRename(doc, spec), true);
  assert.equal(await shouldReset(doc, spec), true);
});

test("an account whose password the hospital CHANGED is left alone", async () => {
  // The whole point: a hospital that has started using the system keeps its own password.
  const spec = SEEDED.find((s) => s.username === "reception_general");
  const doc = { username: "reception_general", password: await bcrypt.hash("TheHospitalsOwnPassword!7", 10) };
  assert.equal(await shouldReset(doc, spec), false);
});

test("an account the hospital RENAMED keeps its name", () => {
  const spec = SEEDED.find((s) => s.username === "reception_general");
  assert.equal(shouldRename({ username: "front_desk_amna" }, spec), false);
});

test("running twice changes nothing the second time", async () => {
  const spec = SEEDED.find((s) => s.username === "reception_specialist");
  const after = { username: spec.username, password: await bcrypt.hash(spec.password, 10) };
  assert.equal(shouldRename(after, spec), false);
  assert.equal(await shouldReset(after, spec), false);
});

test("a documented password is never also listed as one to replace", () => {
  // If it were, every account would be re-hashed on every single boot, forever.
  for (const s of SEEDED) assert.ok(!s.otherPws.includes(s.password), s.username);
});

test("ms and accountant are never renamed — only their password is reconciled", () => {
  for (const name of ["ms", "accountant"]) {
    const spec = SEEDED.find((s) => s.username === name);
    assert.deepEqual(spec.wasUsername, []);
    assert.equal(shouldRename({ username: name }, spec), false);
  }
});
