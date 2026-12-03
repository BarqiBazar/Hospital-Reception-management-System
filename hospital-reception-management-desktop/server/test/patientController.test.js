const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Patient create/update.
 *
 * The recurring defect here is FIELDS THAT VANISH: the record is written from an explicit list, and
 * anything not on that list is dropped with no error and no way to tell from the outside. It has
 * happened to CNIC + card-holder, then to the card details, then to the remembered payment method.
 * These tests assert that what is sent is what is stored.
 *
 * Also covered: a card number is an entitlement, so the same one must not end up on two patients.
 */

const patientViews = {
  "patients/search": (docs, opts) => {
    const [owner, token] = opts.startkey || [];
    return docs
      .filter((d) => (d.admin || d.createdBy) === owner || d._ownerOverride === owner)
      .filter((d) => `${d.cardNumber || ""}`.toLowerCase().startsWith(`${token}`))
      .map((d) => ({ id: d._id, key: [owner, token], doc: { ...d } }));
  },
  "patients/byUserIdAndId": (docs, opts) => {
    const [owner, id] = opts.key || [];
    return docs.filter((d) => d._id === id).map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "patients/byUserIdAndPhoneNumber": () => [],
  "patients/byPatientRef": (docs, opts) => {
    const [owner, ref] = opts.key || [];
    return docs.filter((d) => (d.admin || d.createdBy) === owner && d.patient_id === ref).map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "appointments/byUserIdAndPatientId": () => [],
};

const OWNER = "admin-1";
const load = (seed = [], settingsDoc = null) => {
  const dbPatients = new FakeDb(patientViews).seed(seed);
  // generatePatientId() keeps its counter in its own database, so that has to exist too.
  const dbPatientsId = new FakeDb();
  mockDbConfig({
    dbPatients,
    dbPatientsId,
    dbAppointments: new FakeDb({ "appointments/byUserIdAndPatientId": () => [] }),
    ...(settingsDoc ? { dbSettings: new FakeDb({ "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })) }).seed([settingsDoc]) } : {}),
  });
  // helpers caches its own db handles at require time — reload it against the fakes.
  freshRequire("utils/helpers");
  const controller = freshRequire("controllers/patient.controller");
  return { dbPatients, controller };
};
const admin = { role: "admin", _id: OWNER };

const basePatient = {
  patientName: "Test Patient", patientPhone: "0300-1234567", fatherHusbandName: "Father",
  cnic: "12345-1234567-1", gender: "male", age: 40, dob: "1986-01-01",
  location: { district: "Bagh" }, patientType: "Health Card",
  cardNumber: "HC-1001", cardHolderName: "Holder", cardHolderRelation: "Self",
  lastPaymentMethod: "card", lastPaymentRef: "4821",
};

test("every field sent on create is actually stored", async () => {
  const { dbPatients, controller } = load();
  const res = mockRes();
  await controller.createPatient({ user: admin, body: basePatient }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));

  const saved = dbPatients.all()[0];
  // The fields that have each been silently dropped at some point.
  assert.equal(saved.cnic, "12345-1234567-1");
  assert.equal(saved.cardNumber, "HC-1001");
  assert.equal(saved.cardHolderName, "Holder");
  assert.equal(saved.cardHolderRelation, "Self");
  assert.equal(saved.lastPaymentMethod, "card");
  assert.equal(saved.lastPaymentRef, "4821");
  assert.equal(saved.patientType, "Health Card");
  assert.equal(saved.location.district, "Bagh");
});

test("the same card number cannot be registered to a second patient", async () => {
  const { dbPatients, controller } = load([{
    _id: "p-1", patient_id: "P-000001", name: "First Holder", cardNumber: "HC-1001",
    patientType: "Health Card", createdBy: OWNER,
  }]);
  const res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, patientName: "Second Person" } }, res);

  assert.equal(res.statusCode, 409, `a duplicate card must be refused, got ${res.statusCode}`);
  assert.match(res.body.message, /already registered/i);
  assert.equal(res.body.conflict.patient_id, "P-000001", "the response should name who holds it");
  assert.equal(dbPatients.all().length, 1, "the second patient must not have been created");
});

test("a patient without a card is unaffected by the card check", async () => {
  const { dbPatients, controller } = load([{
    _id: "p-1", patient_id: "P-000001", name: "First", cardNumber: "HC-1001", createdBy: OWNER,
  }]);
  const res = mockRes();
  await controller.createPatient({
    user: admin,
    body: { ...basePatient, patientName: "Civil Person", patientType: "Civil", cardNumber: "" },
  }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(dbPatients.all().length, 2);
});

test("updating a patient keeps their remembered payment method and card details", async () => {
  const { dbPatients, controller } = load([{
    _id: "p-1", _rev: "1-x", patient_id: "P-000001", name: "Existing", createdBy: OWNER,
    patientType: "Health Card", cardNumber: "HC-1001", cardHolderName: "Holder",
    lastPaymentMethod: "cash", lastPaymentRef: "",
  }]);
  const res = mockRes();
  await controller.updatePatient({
    user: admin,
    body: { id: "p-1", patientName: "Existing", lastPaymentMethod: "bank_transfer", lastPaymentRef: "TRX-99" },
  }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));

  const saved = dbPatients.docs.get("p-1");
  assert.equal(saved.lastPaymentMethod, "bank_transfer");
  assert.equal(saved.lastPaymentRef, "TRX-99");
  // Untouched fields survive an update that did not mention them.
  assert.equal(saved.cardNumber, "HC-1001");
  assert.equal(saved.cardHolderName, "Holder");
});

test("a patient may keep their own card number when edited", async () => {
  const { controller } = load([{
    _id: "p-1", _rev: "1-x", patient_id: "P-000001", name: "Existing", createdBy: OWNER,
    cardNumber: "HC-1001", patientType: "Health Card",
  }]);
  const res = mockRes();
  await controller.updatePatient({
    user: admin,
    body: { id: "p-1", patientName: "Existing Renamed", cardNumber: "HC-1001" },
  }, res);
  assert.equal(res.statusCode, 200, "keeping your own card is not a clash");
});

test("moving another patient's card onto this one is refused", async () => {
  const { controller } = load([
    { _id: "p-1", _rev: "1-x", patient_id: "P-000001", name: "A", createdBy: OWNER, cardNumber: "HC-1001" },
    { _id: "p-2", _rev: "1-x", patient_id: "P-000002", name: "B", createdBy: OWNER, cardNumber: "HC-2002" },
  ]);
  const res = mockRes();
  await controller.updatePatient({
    user: admin, body: { id: "p-2", patientName: "B", cardNumber: "HC-1001" },
  }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /already registered/i);
});

test("two desks registering the same card at once — only one wins", async () => {
  // The index check is check-then-write: both requests can look, both see nothing, both proceed.
  // The claim document is what actually decides it, because an _id can only exist once.
  const { dbPatients, controller } = load();
  const res1 = mockRes();
  const res2 = mockRes();

  await Promise.all([
    controller.createPatient({ user: admin, body: { ...basePatient, patientName: "Desk One" } }, res1),
    controller.createPatient({ user: admin, body: { ...basePatient, patientName: "Desk Two" } }, res2),
  ]);

  const created = dbPatients.all().filter((d) => d.cardNumber === "HC-1001");
  assert.equal(created.length, 1, "the same card must not end up on two patients");

  const codes = [res1.statusCode, res2.statusCode].sort();
  assert.deepEqual(codes, [201, 409], `one create, one refusal — got ${codes.join(" and ")}`);
});

test("the optional e-mail address is stored lower-cased, kept when an update does not mention it, changed or cleared on request, and a bad one is refused", async () => {
  const { dbPatients, controller } = load();
  let res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, cardNumber: "", patientType: "Civil", email: "  Ali.Khan@Example.COM " } }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const id = dbPatients.all()[0]._id;
  assert.equal(dbPatients.docs.get(id).email, "ali.khan@example.com");

  res = mockRes();                                                  // an update that does not mention the e-mail keeps it
  await controller.updatePatient({ user: admin, body: { id, patientName: "Renamed" } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(dbPatients.docs.get(id).email, "ali.khan@example.com");

  res = mockRes();
  await controller.updatePatient({ user: admin, body: { id, email: "new@mail.example.org" } }, res);
  assert.equal(dbPatients.docs.get(id).email, "new@mail.example.org");

  res = mockRes();
  await controller.updatePatient({ user: admin, body: { id, email: "not an email" } }, res);
  assert.equal(res.statusCode, 400); assert.equal(res.body.field, "email");
  assert.equal(dbPatients.docs.get(id).email, "new@mail.example.org", "a refused update changes nothing");

  res = mockRes();
  await controller.updatePatient({ user: admin, body: { id, email: "" } }, res);
  assert.equal(dbPatients.docs.get(id).email, "", "an empty value clears it");

  res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, cardNumber: "", patientType: "Civil", patientName: "No Mail" } }, res);
  assert.equal(res.statusCode, 201); assert.equal(dbPatients.all().find((p) => p.name === "No Mail").email, "", "no e-mail is fine");
  res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, cardNumber: "", patientType: "Civil", patientName: "Bad Mail", email: "x@y" } }, res);
  assert.equal(res.statusCode, 400);
});
test("new patients get HOSPITAL-LOCATION-AAA-0001 IDs built from the hospital name and location", async () => {
  const { dbPatients, controller } = load([], { _id: "s1", createdBy: OWNER, clinicName: "District Head Quater", clinicLocation: "Khuirrata" });
  for (let i = 1; i <= 3; i += 1) {
    const res = mockRes();
    await controller.createPatient({ user: admin, body: { ...basePatient, patientName: `Patient ${i}`, cardNumber: "", patientType: "Civil", cnic: "" } }, res);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  }
  assert.deepEqual(dbPatients.all().map((p) => p.patient_id).sort(), ["DHQ-KH-AAA-0001", "DHQ-KH-AAA-0002", "DHQ-KH-AAA-0003"]);
});

test("without hospital settings the ID still works, with a default prefix", async () => {
  const { dbPatients, controller } = load();
  const res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, cardNumber: "", patientType: "Civil", cnic: "" } }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(dbPatients.all()[0].patient_id, "HMS-XX-AAA-0001");
});

test("a patient is found by the new ID in any shape, and old P- patients are still found", async () => {
  const { controller } = load([
    { _id: "p-old", patient_id: "P-000007", name: "Old Patient", createdBy: OWNER },
    { _id: "p-new", patient_id: "THQ-KH-AAA-0012", name: "New Patient", createdBy: OWNER },
  ], { _id: "s1", createdBy: OWNER, clinicName: "THQ Hospital", clinicLocation: "Khuirrata" });
  const find = async (ref) => { const res = mockRes(); await controller.getPatientByRef({ user: admin, params: { ref } }, res); return res; };
  for (const typed of ["THQ-KH-AAA-0012", "thq-kh-aaa-0012", "aaa12", "AAA-0012", "12"]) {
    const r = await find(typed);
    assert.equal(r.statusCode, 200, typed);
    assert.equal(r.body.name, "New Patient", typed);
  }
  for (const typed of ["P-000007", "p-7", "p7"]) {
    const r = await find(typed);
    assert.equal(r.statusCode, 200, typed);
    assert.equal(r.body.name, "Old Patient", typed);
  }
  assert.equal((await find("THQ-KH-AAA-0099")).statusCode, 404);
});
