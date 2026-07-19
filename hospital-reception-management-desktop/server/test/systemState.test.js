const { test } = require("node:test");
const assert = require("node:assert");
const systemState = require("../utils/systemState");

test("recordDevice tracks MULTIPLE users on one IP (client + server on same machine)", () => {
  const ip = "192.168.50.77";
  systemState.recordDevice(ip, { authenticated: true, user: "reception", role: "receptionist" });
  systemState.recordDevice(ip, { authenticated: true, user: "admin@hospital.test", role: "superadmin" });

  const dev = systemState.listDevices().find((d) => d.ip === ip);
  assert.ok(dev, "device should be listed");
  assert.equal(dev.users.length, 2, "both users tracked on the one device");
  assert.equal(dev.loggedInCount, 2, "both counted as logged in");
  const names = dev.users.map((u) => u.user).sort();
  assert.deepEqual(names, ["admin@hospital.test", "reception"]);
  const rec = dev.users.find((u) => u.user === "reception");
  assert.equal(rec.role, "receptionist");
  assert.ok(rec.online && rec.loggedIn, "freshly recorded user is online + logged in");
});

test("per-user request counts accumulate", () => {
  const ip = "192.168.50.88";
  systemState.recordDevice(ip, { authenticated: true, user: "acc", role: "accountant" });
  systemState.recordDevice(ip, { authenticated: true, user: "acc", role: "accountant" });
  const dev = systemState.listDevices().find((d) => d.ip === ip);
  const acc = dev.users.find((u) => u.user === "acc");
  assert.ok(acc.requests >= 2, "requests counted per user");
});

test("loopback / server IPs are protected from being restricted", () => {
  assert.equal(systemState.isProtectedIp("127.0.0.1"), true);
  assert.equal(systemState.isBlocked("127.0.0.1"), false);
  assert.equal(systemState.blockDevice("127.0.0.1"), false); // refuses to block the server host
});
