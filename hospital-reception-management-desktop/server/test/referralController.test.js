const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Laboratory "Referred by" at the fee desk: recorded exactly as entered, never invented, never priced.
 *
 *  - internal: only a doctor that is on THIS hospital's doctor list; the name on the order comes from that record.
 *  - external: free text (referral ID, hospital, doctor, each optional); nothing is created for them.
 *  - self: walk-in.
 *  - Nothing about a referral may change the bill, and a bad referral must not consume a receipt number.
 */

const SETTINGS = {
  _id: "set-1", createdBy: "admin-1", hospitalType: "government", opdFee: 20,
  specialtyTypes: [],
  labTests: [{ name: "CBC", price: 400 }],
  patientTypes: [{ name: "Civil" }],
};
const PATIENTS = [{ _id: "p-civil", patient_id: "P-000001", name: "Civil Person", patientType: "Civil", cnic: "12345-1234567-1" }];
const DOCTORS = [
  { _id: "doc-1", name: "Ali Khan", specialization: "Cardiology", status: "active", admin: "admin-1" },
  { _id: "doc-2", name: "Created By Admin", specialization: "ENT", status: "active", createdBy: "admin-1" },
  { _id: "doc-other", name: "Other Hospital Doctor", specialization: "ENT", status: "active", admin: "admin-2" },
];

const load = () => {
  const dbTransactions = new FakeDb({ "transactions/byPatient": () => [], "transactions/listByDate": () => [], "transactions/facets": () => [] });
  const dbSettings = new FakeDb({
    "settings/byUserId": (docs, opts) => docs.filter((d) => d.createdBy === opts.key).map((d) => ({ id: d._id, doc: { ...d } })),
  }).seed([SETTINGS]);
  const dbPatients = new FakeDb({
    "patients/byUserIdAndId": (docs, opts) => {
      const [, id] = opts.key || [];
      return docs.filter((d) => d._id === id).map((d) => ({ id: d._id, doc: { ...d } }));
    },
  }).seed(PATIENTS);
  const dbDoctors = new FakeDb({
    "doctors/byUserIdAndId": (docs, opts) => {
      const [tenant, id] = opts.key || [];
      return docs.filter((d) => d._id === id && (d.admin || d.createdBy) === tenant).map((d) => ({ id: d._id, doc: { ...d } }));
    },
  }).seed(DOCTORS);
  const dbTransactionsRef = new FakeDb({ "transaction_ref/latestTransactionRef": () => [] });
  mockDbConfig({
    dbTransactions, dbSettings, dbPatients, dbDoctors, dbTransactionsRef,
    dbProducts: new FakeDb(), dbStock: new FakeDb(), dbExpenses: new FakeDb(), dbRefund: new FakeDb(),
    dbAppointments: new FakeDb(), dbRollups: new FakeDb(), dbStaff: new FakeDb(), dbPatientsId: new FakeDb(),
  });
  freshRequire("utils/helpers");
  freshRequire("utils/rollup");
  freshRequire("controllers/settings.controller");
  const controller = freshRequire("controllers/transaction.controller");
  return { dbTransactions, dbDoctors, controller };
};

const admin = { role: "admin", _id: "admin-1", name: "Super Admin" };
const receptionist = { _id: "r-1", adminId: "admin-1", role: "staff", staffRole: "receptionist", name: "Reception" };
const labBody = (over = {}) => ({
  patient_id: "p-civil",
  category: { code: "laboratory", name: "Laboratory" },
  fee: { base: 0, tests: [{ name: "CBC" }], discount: 0, total: 0 },
  ...over,
});
const record = async (body, user = admin) => {
  const { dbTransactions, dbDoctors, controller } = load();
  const res = mockRes();
  await controller.createTransaction({ user, body }, res);
  return { res, saved: dbTransactions.all()[0], dbTransactions, dbDoctors };
};

test("internal referral: the doctor's name and specialty come from the hospital's own record, not from the request", async () => {
  const { res, saved } = await record(labBody({ referredBy: { type: "internal", doctorId: "doc-1", doctorName: "Somebody Else", specialization: "Fake" } }));
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(saved.referredBy, { type: "internal", doctorId: "doc-1", doctorName: "Ali Khan", specialization: "Cardiology", hospitalName: null });
});

test("internal referral works for a receptionist and for a doctor created by the admin account", async () => {
  const a = await record(labBody({ referredBy: { type: "internal", doctorId: "doc-1" } }), receptionist);
  assert.equal(a.res.statusCode, 201, JSON.stringify(a.res.body));
  assert.equal(a.saved.referredBy.doctorName, "Ali Khan");
  const b = await record(labBody({ referredBy: { type: "internal", doctorId: "doc-2" } }));
  assert.equal(b.saved.referredBy.doctorName, "Created By Admin");
});

test("internal referral to an unknown doctor, or another hospital's doctor, is refused and nothing is recorded", async () => {
  for (const doctorId of ["does-not-exist", "doc-other", ""]) {
    const { res, saved } = await record(labBody({ referredBy: { type: "internal", doctorId } }));
    assert.equal(res.statusCode, 400, `doctorId "${doctorId}"`);
    assert.equal(saved, undefined, "no transaction written");
  }
});

test("external referral: hospital and doctor are kept exactly as typed (only the ends trimmed), with no HMS account needed", async () => {
  const { res, saved, dbDoctors } = await record(labBody({ referredBy: { type: "external", referralId: " ref/2026-07 ", hospitalName: "  dhq HOSPITAL  Rawalakot ", doctorName: " dr. m. Sara-Ahmed " } }));
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(saved.referredBy, { type: "external", doctorId: null, doctorName: "dr. m. Sara-Ahmed", specialization: null, hospitalName: "dhq HOSPITAL  Rawalakot", referralId: "ref/2026-07" });
  assert.equal(dbDoctors.all().length, DOCTORS.length, "no doctor record is created for an outside doctor");
});

test("external referral with only a hospital, or only a doctor, is accepted; the other stays null", async () => {
  const h = await record(labBody({ referredBy: { type: "external", hospitalName: "City Hospital", doctorName: "   " } }));
  assert.equal(h.res.statusCode, 201);
  assert.equal(h.saved.referredBy.hospitalName, "City Hospital");
  assert.equal(h.saved.referredBy.doctorName, null);
  const d = await record(labBody({ referredBy: { type: "external", doctorName: "Dr Sara" } }));
  assert.equal(d.res.statusCode, 201);
  assert.equal(d.saved.referredBy.hospitalName, null);
  assert.equal(d.saved.referredBy.doctorName, "Dr Sara");
});

test("external referral with only a referral ID is accepted", async () => {
  const { res, saved } = await record(labBody({ referredBy: { type: "external", referralId: "REF-7" } }));
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(saved.referredBy, { type: "external", doctorId: null, doctorName: null, specialization: null, hospitalName: null, referralId: "REF-7" });
});

test("external referral with all three fields blank or absent is accepted and stored as nulls", async () => {
  for (const referredBy of [{ type: "external", referralId: "  ", hospitalName: " ", doctorName: "" }, { type: "external" }]) {
    const { res, saved } = await record(labBody({ referredBy }));
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.deepEqual(saved.referredBy, { type: "external", doctorId: null, doctorName: null, specialization: null, hospitalName: null, referralId: null });
  }
});

test("walk-in / self referral stores the type only", async () => {
  const { saved } = await record(labBody({ referredBy: { type: "self", referralId: "ignored", hospitalName: "ignored", doctorName: "ignored", doctorId: "doc-1" } }));
  assert.deepEqual(saved.referredBy, { type: "self", doctorId: null, doctorName: null, specialization: null, hospitalName: null });
});

test("no referral sent (older client): nothing is recorded and it is never defaulted to self", async () => {
  const { res, saved } = await record(labBody());
  assert.equal(res.statusCode, 201);
  assert.equal("referredBy" in saved, false);
});

test("an unknown referral type, or a non-object value, is refused", async () => {
  for (const referredBy of [{ type: "friend" }, { hospitalName: "X" }, "internal", ["internal"]]) {
    const { res, saved } = await record(labBody({ referredBy }));
    assert.equal(res.statusCode, 400, JSON.stringify(referredBy));
    assert.equal(saved, undefined);
  }
});

test("a referral never changes the bill", async () => {
  const none = await record(labBody());
  const internal = await record(labBody({ referredBy: { type: "internal", doctorId: "doc-1" } }));
  const external = await record(labBody({ referredBy: { type: "external", hospitalName: "City Hospital" } }));
  for (const r of [internal, external]) {
    assert.equal(r.saved.grandTotal, none.saved.grandTotal);
    assert.equal(r.saved.paidAmount, none.saved.paidAmount);
    assert.equal(r.saved.paymentStatus, none.saved.paymentStatus);
    assert.deepEqual(r.saved.fee, none.saved.fee);
  }
});

test("other desks ignore a referral entirely (it is a laboratory field)", async () => {
  const { res, saved } = await record({
    patient_id: "p-civil",
    category: { code: "general", name: "General OPD" },
    fee: { base: 0, tests: [], discount: 0, total: 0 },
    referredBy: { type: "external", hospitalName: "City Hospital" },
  });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal("referredBy" in saved, false);
});

test("an over-long referral ID, hospital or doctor name is capped, not rejected", async () => {
  const { res, saved } = await record(labBody({ referredBy: { type: "external", referralId: "R".repeat(500), hospitalName: "H".repeat(500), doctorName: "D".repeat(500) } }));
  assert.equal(res.statusCode, 201);
  assert.equal(saved.referredBy.referralId.length, 60);
  assert.equal(saved.referredBy.hospitalName.length, 150);
  assert.equal(saved.referredBy.doctorName.length, 120);
});
