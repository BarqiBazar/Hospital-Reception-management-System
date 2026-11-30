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
  "appointments/byUserIdAndPatientId": () => [],
  // [owner, patient_id]: one exact key (scan), or a key range read from either end (newest ID of the series).
  "patients/byPatientRef": (docs, opts) => {
    const rows = docs
      .filter((d) => d.patient_id)
      .map((d) => ({ id: d._id, key: [d.admin || d.createdBy, d.patient_id], doc: { ...d } }))
      .sort((a, b) => `${a.key}`.localeCompare(`${b.key}`));
    if (opts.key) return rows.filter((r) => r.key[0] === opts.key[0] && r.key[1] === opts.key[1]);
    const [lo, hi] = opts.descending ? [opts.endkey, opts.startkey] : [opts.startkey, opts.endkey];
    const inRange = rows.filter((r) => r.key[0] === lo[0] && (lo[1] === undefined || r.key[1] >= lo[1]) && (typeof hi[1] !== "string" || r.key[1] <= hi[1]));
    return (opts.descending ? inRange.reverse() : inRange).slice(0, opts.limit || inRange.length);
  },
  "patients/byIdNumber": (docs, opts) => {
    const [owner, number] = opts.key;
    return docs
      .filter((d) => (d.admin || d.createdBy) === owner && Number((/^THQ-KH-[A-Z]{3}-(\d{4})$/.exec(d.patient_id || "") || [])[1]) === number)
      .map((d) => ({ id: d._id, doc: { ...d } }));
  },
};

const OWNER = "admin-1";
const load = (seed = []) => {
  const dbPatients = new FakeDb(patientViews).seed(seed);
  // generatePatientId() keeps its counter in its own database, so that has to exist too.
  const dbPatientsId = new FakeDb();
  mockDbConfig({
    dbPatients,
    dbPatientsId,
    dbAppointments: new FakeDb({ "appointments/byUserIdAndPatientId": () => [] }),
  });
  // helpers caches its own db handles at require time — reload it against the fakes.
  freshRequire("utils/helpers");
  const controller = freshRequire("controllers/patient.controller");
  return { dbPatients, dbPatientsId, controller };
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

/* ------------------------------------------------------------------ the THQ-KH-AAA-0001 patient ID */

const old = (n, over = {}) => ({ _id: `old-${n}`, patient_id: `P-${`${n}`.padStart(6, "0")}`, name: `Old ${n}`, createdBy: OWNER, ...over });
const civil = (name) => ({ ...basePatient, patientName: name, patientType: "Civil", cardNumber: "" });
const register = async (controller, name) => {
  const res = mockRes();
  await controller.createPatient({ user: admin, body: civil(name) }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return res.body.patient.patient_id;
};
const byRef = async (controller, ref) => {
  const res = mockRes();
  await controller.getPatientByRef({ user: admin, params: { ref } }, res);
  return res;
};

test("new patients start at THQ-KH-AAA-0001 and the old counter is left as it was", async () => {
  const { dbPatientsId, controller } = load([old(1), old(2)]);
  await dbPatientsId.put({ _id: "id_counter", last_patient_id: 500 });
  assert.equal(await register(controller, "First"), "THQ-KH-AAA-0001");
  assert.equal(await register(controller, "Second"), "THQ-KH-AAA-0002");
  assert.equal((await dbPatientsId.get("id_counter")).last_patient_id, 500);
  assert.equal((await dbPatientsId.get("series_counter:THQ-KH")).last_seq, 2);
});

test("after AAA-9999 the letters move on to AAB-0001", async () => {
  const { dbPatientsId, controller } = load();
  await dbPatientsId.put({ _id: "series_counter:THQ-KH", last_seq: 9998 });
  assert.equal(await register(controller, "Last of AAA"), "THQ-KH-AAA-9999");
  assert.equal(await register(controller, "First of AAB"), "THQ-KH-AAB-0001");
});

test("desks registering at the same moment each get their own ID", async () => {
  const { controller } = load();
  const ids = await Promise.all(Array.from({ length: 20 }, (_, i) => register(controller, `Desk ${i}`)));
  assert.equal(new Set(ids).size, 20);
  assert.deepEqual([...ids].sort(), Array.from({ length: 20 }, (_, i) => `THQ-KH-AAA-${`${i + 1}`.padStart(4, "0")}`));
});

test("an ID already on a patient is never issued again, even when the counter is behind", async () => {
  const { controller } = load([{ _id: "n-7", patient_id: "THQ-KH-AAA-0007", name: "Restored", createdBy: OWNER }]);
  assert.equal(await register(controller, "Next"), "THQ-KH-AAA-0008");
});

test("a card claimed for a registration that then fails can be used again", async () => {
  const { dbPatients, controller } = load();
  const realPut = dbPatients.put.bind(dbPatients);
  dbPatients.put = async () => { throw new Error("disk full"); };
  const failed = mockRes();
  await controller.createPatient({ user: admin, body: basePatient }, failed);
  assert.equal(failed.statusCode, 400);
  dbPatients.put = realPut;
  const retry = mockRes();
  await controller.createPatient({ user: admin, body: basePatient }, retry);
  assert.equal(retry.statusCode, 201, JSON.stringify(retry.body));
});

test("scan and typed lookup: every written form of a new and an old ID", async () => {
  const { controller } = load([old(5), old(123), { _id: "n-1", patient_id: "THQ-KH-AAA-0001", name: "New One", createdBy: OWNER }]);
  for (const ref of ["THQ-KH-AAA-0001", "thq-kh-aaa-0001", "THQKHAAA0001", "AAA-0001", "AAA0001", "AAA1", "aaa-1"]) {
    const res = await byRef(controller, ref);
    assert.equal(res.body?.patient_id, "THQ-KH-AAA-0001", ref);
  }
  for (const ref of ["P-000123", "p-123", "P123", "123", "000123"]) assert.equal((await byRef(controller, ref)).body?.patient_id, "P-000123", ref);
  for (const ref of ["THQ", "KH", "THQ-KH", "AAA", "AAB-0001"]) assert.equal((await byRef(controller, ref)).statusCode, 404, ref);
});

test("a bare number loads a patient only when exactly one has it", async () => {
  const { controller } = load([
    old(5),
    { _id: "n-5", patient_id: "THQ-KH-AAA-0005", name: "New Five", createdBy: OWNER },
    { _id: "n-6", patient_id: "THQ-KH-AAA-0006", name: "New Six", createdBy: OWNER },
    { _id: "n-7a", patient_id: "THQ-KH-AAA-0007", name: "Seven A", createdBy: OWNER },
    { _id: "n-7b", patient_id: "THQ-KH-AAB-0007", name: "Seven B", createdBy: OWNER },
  ]);
  const both = await byRef(controller, "5");
  assert.equal(both.statusCode, 404);
  assert.equal(both.body.ambiguous, true);
  assert.equal((await byRef(controller, "6")).body.patient_id, "THQ-KH-AAA-0006");
  assert.equal((await byRef(controller, "7")).body.ambiguous, true);
  assert.equal((await byRef(controller, "P5")).body.patient_id, "P-000005");
  assert.equal((await byRef(controller, "AAA5")).body.patient_id, "THQ-KH-AAA-0005");
});

test("the list sorts old IDs before new ones, and the new series by its letters then number", async () => {
  const ids = ["THQ-KH-AAB-0001", "P-000010", "THQ-KH-AAA-9999", "P-000002", "THQ-KH-AAP-0001", "THQ-KH-AAA-0001"];
  const { controller } = load(ids.map((patient_id, i) => ({ _id: `s-${i}`, patient_id, name: `Sort ${i}`, createdBy: OWNER, gender: "male" })));
  const res = mockRes();
  await controller.getAllPatients({ user: admin, query: { gender: "male", sortField: "patient_id", sortOrder: "1" } }, res);
  assert.deepEqual(res.body.patients.map((p) => p.patient_id),
    ["P-000002", "P-000010", "THQ-KH-AAA-0001", "THQ-KH-AAA-9999", "THQ-KH-AAB-0001", "THQ-KH-AAP-0001"]);
});

/* ------------------------------------------------------------------ the CNIC is required of every patient */

test("no registration without a 13-digit CNIC, and a refusal uses up no patient ID or card", async () => {
  const { dbPatients, dbPatientsId, controller } = load();
  for (const cnic of [undefined, null, "", "12345-1234567", "12345-1234567-12", "abc12345-1234567-1"]) {
    const res = mockRes();
    await controller.createPatient({ user: admin, body: { ...basePatient, cnic } }, res);
    assert.equal(res.statusCode, 400, `${cnic}`);
    assert.equal(res.body.code, "CNIC_REQUIRED", `${cnic}`);
    assert.match(res.body.message, /13-digit CNIC/);
  }
  assert.equal(dbPatients.all().length, 0);
  assert.equal(dbPatientsId.all().length, 0, "no counter moved and no card was claimed");
  const res = mockRes();
  await controller.createPatient({ user: admin, body: { ...basePatient, cnic: "1234512345671" } }, res);
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.patient.patient_id, "THQ-KH-AAA-0001");
});

test("an update never removes or half writes a CNIC; an older record without one can still be saved", async () => {
  const { dbPatients, controller } = load([
    { _id: "has", patient_id: "P-000001", name: "Has One", cnic: "12345-1234567-1", createdBy: OWNER },
    { _id: "none", patient_id: "P-000002", name: "Old Without", createdBy: OWNER },
    { _id: "half", patient_id: "P-000003", name: "Old Half", cnic: "12345", createdBy: OWNER },
  ]);
  const update = async (id, body) => { const res = mockRes(); await controller.updatePatient({ user: admin, body: { id, ...body } }, res); return res; };
  const cnicOf = async (id) => (await dbPatients.get(id)).cnic || "";

  for (const cnic of ["", null, "12345", "12345-1234567"]) {
    const res = await update("has", { cnic });
    assert.equal(res.statusCode, 400, `${cnic}`); assert.equal(res.body.code, "CNIC_REQUIRED");
  }
  assert.equal(await cnicOf("has"), "12345-1234567-1");
  assert.equal((await update("has", { cnic: "22222-2222222-2" })).statusCode, 200);
  assert.equal((await update("has", { patientName: "Renamed" })).statusCode, 200, "no CNIC in the request leaves it alone");
  assert.equal(await cnicOf("has"), "22222-2222222-2");

  assert.equal((await update("none", { cnic: "", patientName: "Still Without" })).statusCode, 200);
  assert.equal((await update("half", { cnic: "12345", patientName: "Still Half" })).statusCode, 200);
  assert.equal((await update("half", { cnic: "123456" })).statusCode, 400);
  assert.equal((await update("none", { cnic: "33333-3333333-3" })).statusCode, 200);
  assert.equal(await cnicOf("none"), "33333-3333333-3");
});
