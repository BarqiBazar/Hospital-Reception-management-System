const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Weekly doctor roster: a doctor may have MULTIPLE shifts on the same day (e.g. a Monday morning
 * shift and a separate Monday evening shift). sanitizeSchedule already allowed several entries for
 * one day at the storage layer; these tests pin down the two rules added on top of that: same-day
 * shifts must not overlap, and each shift may carry an optional descriptive label.
 */
const setup = () => {
  const dbDoctors = new FakeDb({
    "doctors/byUserIdAndId": (docs, opts) => {
      const [tenant, id] = opts.key || [];
      return docs.filter((d) => d._id === id && (d.admin || d.createdBy) === tenant).map((d) => ({ id: d._id, doc: { ...d } }));
    },
  });
  mockDbConfig({ dbDoctors });
  return { dbDoctors, controller: freshRequire("controllers/doctor.controller") };
};

const admin = { _id: "admin-1", role: "admin" };

test("sanitizeSchedule keeps non-overlapping multi-shift days, with their labels", () => {
  const { controller } = setup();
  const clean = controller.sanitizeSchedule([
    { day: "Monday", startTime: "09:00", endTime: "13:00", slotLength: 15, label: "Morning" },
    { day: "Monday", startTime: "17:00", endTime: "21:00", slotLength: 15, label: "Evening" },
  ]);
  assert.equal(clean.length, 2);
  assert.equal(clean[0].label, "Morning");
  assert.equal(clean[1].label, "Evening");
});

test("sanitizeSchedule still drops malformed entries (bad day, bad range)", () => {
  const { controller } = setup();
  const clean = controller.sanitizeSchedule([
    { day: "Monday", startTime: "09:00", endTime: "08:00" }, // start >= end
    { day: "NotADay", startTime: "09:00", endTime: "10:00" },
    { day: "Tuesday", startTime: "09:00", endTime: "10:00" },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].day, "Tuesday");
});

test("findScheduleOverlap reports two shifts on the same day that overlap", () => {
  const { controller } = setup();
  const clean = controller.sanitizeSchedule([
    { day: "Monday", startTime: "09:00", endTime: "14:00" },
    { day: "Monday", startTime: "13:00", endTime: "18:00" },
  ]);
  const conflict = controller.findScheduleOverlap(clean);
  assert.ok(conflict, "expected an overlap to be reported");
  assert.match(conflict, /Monday/);
});

test("findScheduleOverlap allows back-to-back (non-overlapping) shifts", () => {
  const { controller } = setup();
  const clean = controller.sanitizeSchedule([
    { day: "Monday", startTime: "09:00", endTime: "14:00" },
    { day: "Monday", startTime: "14:00", endTime: "18:00" }, // touches, does not overlap
    { day: "Tuesday", startTime: "09:00", endTime: "12:00" },
  ]);
  assert.equal(controller.findScheduleOverlap(clean), null);
});

test("createDoctor rejects overlapping shifts on the same day with a 400", async () => {
  const { controller } = setup();
  const res = mockRes();
  await controller.createDoctor({
    user: admin,
    body: {
      doctorName: "Dr. A",
      specialization: "ENT",
      schedule: [
        { day: "Monday", startTime: "09:00", endTime: "14:00" },
        { day: "Monday", startTime: "13:00", endTime: "18:00" },
      ],
    },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /overlap/i);
});

test("createDoctor accepts and stores a non-overlapping multi-shift schedule", async () => {
  const { controller, dbDoctors } = setup();
  const res = mockRes();
  await controller.createDoctor({
    user: admin,
    body: {
      doctorName: "Dr. B",
      specialization: "Cardiology",
      schedule: [
        { day: "Monday", startTime: "09:00", endTime: "13:00", label: "Morning" },
        { day: "Monday", startTime: "17:00", endTime: "21:00", label: "Evening" },
      ],
    },
  }, res);
  assert.equal(res.statusCode, 201);
  const saved = dbDoctors.all()[0];
  assert.equal(saved.schedule.length, 2);
  assert.equal(saved.schedule[1].label, "Evening");
});

test("editDoctor rejects overlapping shifts on the same day with a 400", async () => {
  const { controller, dbDoctors } = setup();
  dbDoctors.seed([{ _id: "doc-1", name: "Dr. C", specialization: "ENT", createdBy: "admin-1", schedule: [] }]);
  const res = mockRes();
  await controller.editDoctor({
    user: admin,
    params: { id: "doc-1" },
    body: {
      schedule: [
        { day: "Friday", startTime: "10:00", endTime: "15:00" },
        { day: "Friday", startTime: "14:00", endTime: "19:00" },
      ],
    },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /overlap/i);
});
