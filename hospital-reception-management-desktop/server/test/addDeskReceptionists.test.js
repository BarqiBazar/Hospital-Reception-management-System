const { test } = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { addDeskReceptionists } = require("../scripts/add-desk-receptionists");

const fakeDb = (docs = []) => ({
  docs: [...docs],
  async allDocs() {
    return { rows: this.docs.map((doc) => ({ doc })) };
  },
  async put(doc) {
    this.docs.push({ ...doc });
    return { ok: true, id: doc._id };
  },
});

const adminDb = () => fakeDb([{ _id: "superadmin", role: "admin" }]);
const existingReceptionists = () => [
  { _id: "general", username: "reception" },
  { _id: "emergency", username: "reception_emergency" },
  { _id: "specialist", username: "reception_specialist" },
];

test("adds the missing laboratory receptionist with the documented starter password", async () => {
  const staff = fakeDb(existingReceptionists());
  const result = await addDeskReceptionists(adminDb(), staff, { log: () => {} });

  assert.equal(result.added, 1);
  assert.equal(result.reset, false);
  const lab = staff.docs.find((doc) => doc.username === "reception_laboratory");
  assert.ok(lab);
  assert.equal(lab.staffRole, "receptionist");
  assert.equal(lab.opdType, "laboratory");
  assert.equal(await bcrypt.compare("Reception@123", lab.password), true);
});

test("does not alter an existing laboratory receptionist password", async () => {
  const password = await bcrypt.hash("A custom password", 10);
  const staff = fakeDb([
    ...existingReceptionists(),
    { _id: "laboratory", username: "reception_laboratory", password },
  ]);
  const result = await addDeskReceptionists(adminDb(), staff, { log: () => {} });

  assert.equal(result.added, 0);
  assert.equal(result.reset, false);
  const lab = staff.docs.find((doc) => doc.username === "reception_laboratory");
  assert.equal(lab.password, password);
});

test("explicit reset changes only the laboratory receptionist password", async () => {
  const password = await bcrypt.hash("A custom password", 10);
  const staff = fakeDb([
    ...existingReceptionists(),
    { _id: "laboratory", username: "reception_laboratory", password },
  ]);
  const result = await addDeskReceptionists(adminDb(), staff, {
    resetLaboratoryPassword: true,
    log: () => {},
  });

  assert.equal(result.added, 0);
  assert.equal(result.reset, true);
  const lab = staff.docs.find((doc) => doc.username === "reception_laboratory");
  assert.notEqual(lab.password, password);
  assert.equal(await bcrypt.compare("Reception@123", lab.password), true);
  assert.deepEqual(staff.docs.filter((doc) => doc.username !== "reception_laboratory"), existingReceptionists());
});
