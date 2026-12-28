const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const { shared, makeKey, makeRelease, tempDir, sha512 } = require("./helpers");
const { createController, installKind } = shared("controller");
const { createProviderClass } = shared("provider");
const { replaceAppImage, debProblem, appImageProblem } = shared("linux");
const { registerStationUpdates } = shared("station");

const key = makeKey();

// ---- how was this copy installed? ------------------------------------------------------------------------------------
const kindOf = (o) => installKind({ packaged: true, env: {}, resourcesPath: "/r", execPath: "C:\\App\\app.exe", ...o }).kind;

test("install kind: only installed copies update themselves", () => {
  assert.equal(kindOf({ platform: "win32", readdir: () => ["app.exe", "Uninstall Hospital Laboratory.exe"] }), "nsis");
  assert.equal(kindOf({ platform: "win32", readdir: () => ["app.exe"] }), "", "a zip copy");
  assert.equal(kindOf({ platform: "linux", env: { APPIMAGE: "/home/u/HRMS-Client.AppImage" }, read: () => "deb" }), "appimage");
  assert.equal(kindOf({ platform: "linux", read: () => "deb\n" }), "deb");
  assert.equal(kindOf({ platform: "linux", read: () => { throw new Error("none"); } }), "", "an unpacked copy");
  assert.equal(kindOf({ platform: "win32", packaged: false }), "", "a development run");
});

// ---- the provider the library uses -----------------------------------------------------------------------------------
test("the provider hands the library one signed file for this computer", async () => {
  const release = makeRelease("1.2.0", key);
  let asked;
  class Base { httpRequest(url) { asked = url; return Promise.resolve(release.text); } }
  const Provider = createProviderClass(Base);
  const provider = new Provider({ url: "http://192.168.1.10:8100/updates", app: "client", kind: "nsis", keys: [key] }, null, {});
  const info = await provider.getLatestVersion();
  assert.equal(String(asked), "http://192.168.1.10:8100/updates/release.json?app=client&kind=nsis");
  assert.equal(info.version, "1.2.0");
  assert.equal(info.files.length, 1);
  assert.equal(String(provider.resolveFiles(info)[0].url), "http://192.168.1.10:8100/updates/HRMS-Client-Setup-1.2.0.exe");
  const wrongKey = new Provider({ url: "http://x", app: "client", kind: "nsis", keys: [makeKey(key.id)] }, null, {});
  await assert.rejects(wrongKey.getLatestVersion(), /cannot be trusted/);
});

// ---- the controller, with a stand-in for the library -----------------------------------------------------------------
const content = Buffer.from("the new installer");

const fakeApp = () => {
  const events = [];
  return {
    events, isPackaged: true, getVersion: () => "1.1.0",
    releaseSingleInstanceLock: () => events.push("unlock"), relaunch: () => events.push("relaunch"),
    exit: () => events.push("exit"), quit: () => events.push("quit"),
  };
};

const rig = ({ platform = "win32", installFails = false, check = "newer", env = {} } = {}) => {
  const electronApp = fakeApp();
  const events = electronApp.events;
  const downloaded = path.join(tempDir(), "setup.bin");
  class Updater extends EventEmitter {
    setFeedURL(options) { this.feed = options; }
    async checkForUpdates() {
      if (check === "nothing") throw Object.assign(new Error("404"), { statusCode: 404 });
      return { isUpdateAvailable: true, updateInfo: { version: "1.2.0", files: [{ sha512: sha512(content) }] } };
    }
    async downloadUpdate() { fs.writeFileSync(downloaded, content); return [downloaded]; }
    quitAndInstall(...args) {
      events.push(`install ${args}`);
      if (installFails) this.emit("error", new Error("cancelled by the user"));
    }
  }
  const controller = createController({
    appName: "client", packageName: "x", electronApp, keys: [key], feedUrl: () => "http://server/updates", log: () => {},
    library: { NsisUpdater: Updater, AppImageUpdater: Updater, DebUpdater: Updater, Provider: class {} },
    beforeInstall: async () => events.push("shutdown"),
    platform, env, resourcesPath: tempDir(), execPath: path.join(tempDir(), "app.exe"),
  });
  return { controller, events, downloaded };
};

// A Windows rig needs an "Uninstall ….exe" beside the program.
const windowsRig = (options = {}) => {
  const real = fs.readdirSync;
  fs.readdirSync = () => ["Uninstall App.exe"];
  try { return rig(options); } finally { fs.readdirSync = real; }
};

const upToReady = async (controller) => {
  assert.equal((await controller.check()).phase, "available");
  assert.equal((await controller.download()).phase, "ready");
};

test("check, download, install: the app is shut down first, then the installer runs", async () => {
  const { controller, events } = windowsRig();
  await upToReady(controller);
  await controller.install();
  assert.deepEqual(events, ["shutdown", "unlock", "install true,true"]);
});

test("nothing is installed before it is downloaded", async () => {
  const { controller, events } = windowsRig();
  await controller.check();
  await controller.install();
  assert.deepEqual(events, []);
});

test("a server with nothing for this desk is not an error", async () => {
  const { controller } = windowsRig({ check: "nothing" });
  assert.equal((await controller.check()).phase, "current");
});

test("a file changed after download is refused, and the app keeps running", async () => {
  const { controller, events, downloaded } = windowsRig();
  await upToReady(controller);
  fs.writeFileSync(downloaded, "swapped");
  const state = await controller.install();
  assert.match(state.message, /changed after it was checked/);
  assert.deepEqual(events, []);
});

test("a failed or cancelled install reopens the current version", async () => {
  const { controller, events } = windowsRig({ installFails: true });
  await upToReady(controller);
  const state = await controller.install();
  assert.match(state.message, /cancelled/);
  assert.deepEqual(events.slice(-2), ["relaunch", "exit"]);
});

test("AppImage: a folder that cannot be written is reported before anything stops", async () => {
  const { controller, events } = rig({ platform: "linux", env: { APPIMAGE: path.join(tempDir(), "missing.AppImage") } });
  await upToReady(controller);
  const state = await controller.install();
  assert.match(state.message, /could not be found/);
  assert.deepEqual(events, []);
});

test("without an update key the controller does nothing", async () => {
  const controller = createController({ appName: "client", electronApp: fakeApp(), keys: [], feedUrl: () => "x", log: () => {}, platform: "win32" });
  assert.equal((await controller.check()).phase, "unsupported");
});

// ---- Linux details ---------------------------------------------------------------------------------------------------
test("AppImage: the new file replaces the old one and the old one is kept", () => {
  const dir = tempDir();
  const target = path.join(dir, "HRMS-Client.AppImage");
  const downloaded = path.join(tempDir(), "HRMS-Client.AppImage");
  fs.writeFileSync(target, "old");
  fs.writeFileSync(downloaded, "new");
  assert.equal(appImageProblem(target), "");
  replaceAppImage({ downloaded, target });
  assert.equal(fs.readFileSync(target, "utf8"), "new");
  assert.equal(fs.readFileSync(`${target}.previous`, "utf8"), "old");
  fs.writeFileSync(downloaded, "newer");
  replaceAppImage({ downloaded, target });
  assert.equal(fs.readFileSync(`${target}.previous`, "utf8"), "new");
});

test(".deb: installing is refused when apt would need to add or remove anything", () => {
  const answer = (stdout, status = 0) => debProblem({ file: "/tmp/x.deb", packageName: "hrms", exec: () => ({ status, stdout }) });
  assert.equal(answer("Inst hrms (1.2.0 local-deb)\nConf hrms (1.2.0)"), "");
  assert.match(answer("Inst libfoo (2.0)\nInst hrms (1.2.0)"), /libfoo/);
  assert.match(answer("Remv hrms [1.1.0]"), /missing something/);
  assert.match(answer("", 100), /missing something/);
});

// ---- the server PC's actions -----------------------------------------------------------------------------------------
const station = (isAdmin) => {
  const handlers = {};
  const calls = [];
  registerStationUpdates({
    packageName: "x", electronApp: fakeApp(), ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: () => {},
    dataDir: tempDir(), port: 1, releaseKeys: [key], website: "http://127.0.0.1:1",
    getBackend: () => ({ isAdminToken: async (t) => { calls.push(t); return isAdmin(t); } }),
    shutdownBackend: async () => {},
  });
  return { handlers, calls };
};

test("every update action on the server needs the administrator's sign-in", async () => {
  const { handlers } = station((token) => token === "admin");
  for (const channel of Object.keys(handlers).filter((c) => c.startsWith("updates:"))) {
    const refused = await handlers[channel](null, { token: "receptionist" });
    assert.equal(refused.denied, true, channel);
    assert.equal(refused.working, "", channel);
  }
  assert.equal((await handlers["updates:status"](null, { token: "admin" })).denied, undefined);
  assert.equal((await handlers["updates:status"](null)).denied, true);
});
