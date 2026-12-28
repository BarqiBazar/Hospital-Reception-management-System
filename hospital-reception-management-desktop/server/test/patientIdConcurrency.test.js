const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire } = require("./helpers/fakeDb");

/**
 * generatePatientId() keeps one shared counter doc ("id_counter"): read, increment in memory, write
 * back. Two concurrent registrations can both read the same revision before either writes — the
 * second write then conflicts (409). Stress testing found this failed 20.6% of concurrent patient
 * creations outright (a generic "Unable to generate patient ID" error, no automatic recovery).
 * The fix retries on a fresh copy of the doc, same pattern already used by generateTransactionRef/
 * generateTokenNumber elsewhere in this file.
 */
test("generatePatientId retries on a write conflict instead of failing, so concurrent registrations never collide or get lost", async () => {
  const dbPatientsId = new FakeDb();
  mockDbConfig({ dbPatientsId, dbSettings: null });
  const { generatePatientId } = freshRequire("utils/helpers.js");

  const ids = await Promise.all([
    generatePatientId("owner-1"),
    generatePatientId("owner-1"),
    generatePatientId("owner-1"),
  ]);

  assert.strictEqual(new Set(ids).size, 3, `expected 3 distinct ids, got ${JSON.stringify(ids)}`);
  const doc = await dbPatientsId.get("id_counter");
  assert.strictEqual(doc.last_patient_id, 3); // every increment landed; none silently dropped
});

test("generatePatientId still surfaces a real (non-conflict) error instead of retrying forever", async () => {
  const dbPatientsId = new FakeDb();
  dbPatientsId.get = async () => { throw new Error("disk on fire"); };
  mockDbConfig({ dbPatientsId, dbSettings: null });
  const { generatePatientId } = freshRequire("utils/helpers.js");

  await assert.rejects(() => generatePatientId("owner-1"), /Unable to generate patient ID/);
});
