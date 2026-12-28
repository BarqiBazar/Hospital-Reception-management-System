const { test } = require("node:test");
const assert = require("node:assert");
const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");

/**
 * Ambulance module: vehicles, drivers and trips share one database, distinguished by `doc.type`
 * (see designDocs/ambulance.design.js). These tests pin down the workflow rules that matter for a
 * real dispatch log: a vehicle/driver already out cannot be dispatched again, the return odometer can
 * never read less than the departure odometer, and closing a trip frees the vehicle and driver and
 * carries the new reading forward onto the vehicle.
 */
const ambulanceViews = {
  "ambulance/byAdminAndType": (docs, opts) => {
    const [owner, type] = opts.key || [];
    return docs
      .filter((d) => (d.admin || d.createdBy) === owner && d.type === type)
      .map((d) => ({ id: d._id, doc: { ...d } }));
  },
  "ambulance/byAdminTypeAndId": (docs, opts) => {
    const [owner, type, id] = opts.key || [];
    return docs
      .filter((d) => d._id === id && (d.admin || d.createdBy) === owner && d.type === type)
      .map((d) => ({ id: d._id, doc: { ...d } }));
  },
};

const setup = () => {
  const dbAmbulance = new FakeDb(ambulanceViews);
  mockDbConfig({ dbAmbulance });
  // Load the vehicle/driver controller FIRST and cache it, so ambulanceTrip.controller's own
  // `require("./ambulance.controller")` (done while IT is being freshly loaded next) resolves to
  // this same fresh instance rather than a stale one from an earlier test.
  const vehicleDriverController = freshRequire("controllers/ambulance.controller");
  const tripController = freshRequire("controllers/ambulanceTrip.controller");
  return { dbAmbulance, vehicleDriverController, tripController };
};

const admin = { _id: "admin-1", role: "admin" };

const addVehicle = async (controller, overrides = {}) => {
  const res = mockRes();
  await controller.createVehicle(
    { user: admin, body: { vehicleNumber: "AJK-101", model: "Hiace", capacity: 2, ...overrides } },
    res
  );
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return res.body.vehicle;
};

const addDriver = async (controller, overrides = {}) => {
  const res = mockRes();
  await controller.createDriver(
    { user: admin, body: { name: "Imran Khan", phone: "0300-1111111", ...overrides } },
    res
  );
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return res.body.driver;
};

test("createVehicle rejects a duplicate vehicle number for the same admin", async () => {
  const { vehicleDriverController } = setup();
  await addVehicle(vehicleDriverController);
  const res = mockRes();
  await vehicleDriverController.createVehicle(
    { user: admin, body: { vehicleNumber: "ajk-101", model: "Other" } }, // case-insensitive clash
    res
  );
  assert.equal(res.statusCode, 409);
});

test("issueTrip dispatches a token and marks the vehicle and driver busy", async () => {
  const { vehicleDriverController, tripController, dbAmbulance } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 1000 });
  const driver = await addDriver(vehicleDriverController);

  const res = mockRes();
  await tripController.issueTrip(
    {
      user: admin,
      body: {
        vehicleId: vehicle._id, driverId: driver._id, startOdometer: 1000,
        purpose: "Emergency transfer", patientName: "Ali Raza",
        callerName: "Ali Raza", callerPhone: "0300-2222222",
      },
    },
    res
  );

  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const trip = res.body.trip;
  assert.equal(trip.status, "out");
  assert.equal(trip.tokenNumber, 1);

  const storedVehicle = await dbAmbulance.get(vehicle._id);
  const storedDriver = await dbAmbulance.get(driver._id);
  assert.equal(storedVehicle.currentTripId, trip._id);
  assert.equal(storedDriver.currentTripId, trip._id);
});

test("issueTrip refuses to dispatch a vehicle that is already out", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 0 });
  const driver1 = await addDriver(vehicleDriverController, { name: "Driver One" });
  const driver2 = await addDriver(vehicleDriverController, { name: "Driver Two", phone: "0300-3333333" });

  const first = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver1._id, startOdometer: 0, purpose: "Referral", patientName: "Patient A" } },
    first
  );
  assert.equal(first.statusCode, 201);

  const second = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver2._id, startOdometer: 0, purpose: "Referral", patientName: "Patient B" } },
    second
  );
  assert.equal(second.statusCode, 400);
  assert.match(second.body.message, /already out on a trip/);
});

test("issueTrip rejects a starting odometer below the vehicle's last recorded reading", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 5000 });
  const driver = await addDriver(vehicleDriverController);

  const res = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 4000, purpose: "Transfer", patientName: "Patient" } },
    res
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /cannot be less than/);
});

test("closeTrip computes the distance, updates the vehicle's odometer, and frees both vehicle and driver", async () => {
  const { vehicleDriverController, tripController, dbAmbulance } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 1000 });
  const driver = await addDriver(vehicleDriverController);

  const issued = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 1000, purpose: "Emergency", patientName: "Patient" } },
    issued
  );
  const tripId = issued.body.trip._id;

  const closed = mockRes();
  await tripController.closeTrip(
    { user: admin, params: { id: tripId }, body: { endOdometer: 1042, charges: 500 } },
    closed
  );
  assert.equal(closed.statusCode, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.trip.status, "closed");
  assert.equal(closed.body.trip.distanceKm, 42);
  assert.equal(closed.body.trip.charges, 500);

  const storedVehicle = await dbAmbulance.get(vehicle._id);
  assert.equal(storedVehicle.currentOdometer, 1042);
  assert.equal(storedVehicle.currentTripId, null);
  const storedDriver = await dbAmbulance.get(driver._id);
  assert.equal(storedDriver.currentTripId, null);
});

test("closeTrip rejects a return odometer lower than the starting reading", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 1000 });
  const driver = await addDriver(vehicleDriverController);

  const issued = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 1000, purpose: "Emergency", patientName: "Patient" } },
    issued
  );
  const tripId = issued.body.trip._id;

  const closed = mockRes();
  await tripController.closeTrip({ user: admin, params: { id: tripId }, body: { endOdometer: 999 } }, closed);
  assert.equal(closed.statusCode, 400);
  assert.match(closed.body.message, /cannot be less than the starting reading/);
});

test("a closed vehicle/driver can be dispatched again on a new trip", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 0 });
  const driver = await addDriver(vehicleDriverController);

  const first = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 0, purpose: "Trip 1", patientName: "A" } },
    first
  );
  await tripController.closeTrip({ user: admin, params: { id: first.body.trip._id }, body: { endOdometer: 20 } }, mockRes());

  const second = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 20, purpose: "Trip 2", patientName: "B" } },
    second
  );
  assert.equal(second.statusCode, 201, JSON.stringify(second.body));
  assert.equal(second.body.trip.tokenNumber, 2);
});

test("deleteVehicle is refused while the ambulance is out on a trip", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 0 });
  const driver = await addDriver(vehicleDriverController);
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 0, purpose: "Trip", patientName: "A" } },
    mockRes()
  );

  const res = mockRes();
  await vehicleDriverController.deleteVehicle({ user: admin, params: { id: vehicle._id } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /out on a trip/);
});

test("cancelTrip frees the vehicle and driver without touching the odometer", async () => {
  const { vehicleDriverController, tripController, dbAmbulance } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 10 });
  const driver = await addDriver(vehicleDriverController);
  const issued = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 10, purpose: "Trip", patientName: "A" } },
    issued
  );

  const res = mockRes();
  await tripController.cancelTrip({ user: admin, params: { id: issued.body.trip._id } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.trip.status, "cancelled");

  const storedVehicle = await dbAmbulance.get(vehicle._id);
  assert.equal(storedVehicle.currentTripId, null);
  assert.equal(storedVehicle.currentOdometer, 10); // unchanged — the trip never actually traveled
});

test("getStats totals trips, kilometers and charges per vehicle and per driver", async () => {
  const { vehicleDriverController, tripController } = setup();
  const vehicle = await addVehicle(vehicleDriverController, { currentOdometer: 0 });
  const driver = await addDriver(vehicleDriverController);

  const issued1 = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 0, purpose: "Trip 1", patientName: "A" } },
    issued1
  );
  await tripController.closeTrip({ user: admin, params: { id: issued1.body.trip._id }, body: { endOdometer: 30, charges: 200 } }, mockRes());

  const issued2 = mockRes();
  await tripController.issueTrip(
    { user: admin, body: { vehicleId: vehicle._id, driverId: driver._id, startOdometer: 30, purpose: "Trip 2", patientName: "B" } },
    issued2
  );
  await tripController.closeTrip({ user: admin, params: { id: issued2.body.trip._id }, body: { endOdometer: 50, charges: 100 } }, mockRes());

  const res = mockRes();
  await tripController.getStats({ user: admin, query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.totals.trips, 2);
  assert.equal(res.body.totals.totalKm, 50);
  assert.equal(res.body.totals.totalCharges, 300);
  assert.equal(res.body.vehicles[0].totalKm, 50);
  assert.equal(res.body.drivers[0].trips, 2);
});
