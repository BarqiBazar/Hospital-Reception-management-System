const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { adoptSettings, envFiles, prepareSettings } = require("../utils/settingsFiles");

/** An update replaces the program folder. The hospital's settings must come through unchanged. */

const folder = (files = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hrms-settings-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
};
const read = (dir, name) => fs.readFileSync(path.join(dir, name), "utf8");

test("settings left in the program folder are copied to the data folder", () => {
  const program = folder({ ".env": "A=1", "system-config.json": "{}" });
  const data = folder();
  adoptSettings({ dataDir: data, sources: [program] });
  assert.equal(read(data, ".env"), "A=1");
  assert.equal(read(data, "system-config.json"), "{}");
});

test("a file already in the data folder is never overwritten", () => {
  const data = folder({ ".env": "MINE=1" });
  const copied = adoptSettings({ dataDir: data, sources: [folder({ ".env": "OLD=1" })] });
  assert.equal(read(data, ".env"), "MINE=1");
  assert.deepEqual(copied, []);
});

test("on Linux, the copy saved by the .deb is picked up; Windows ignores that folder", () => {
  const saved = folder({ ".env": "SAVED=1" });
  const program = folder();
  const linux = folder();
  prepareSettings({ dataDir: linux, programDir: program, packaged: true, platform: "linux", savedDir: saved, log: () => {} });
  assert.equal(read(linux, ".env"), "SAVED=1");
  const windows = folder();
  prepareSettings({ dataDir: windows, programDir: program, packaged: true, platform: "win32", savedDir: saved, log: () => {} });
  assert.equal(fs.existsSync(path.join(windows, ".env")), false);
  delete process.env.SAVED;
});

test("a development run copies nothing", () => {
  const data = folder();
  prepareSettings({ dataDir: data, programDir: folder({ ".env": "DEV_ONLY=1" }), packaged: false, log: () => {} });
  assert.deepEqual(fs.readdirSync(data), []);
  delete process.env.DEV_ONLY;
});

test("the data folder wins over the program folder; built-in defaults only when there is no settings file", () => {
  const data = folder({ ".env": "WHO=data" });
  const program = folder({ ".env": "WHO=program", "defaults.env": "HMS_ENV=local" });
  assert.deepEqual(envFiles({ dataDir: data, programDir: program }), [path.join(data, ".env"), path.join(program, ".env")]);
  delete process.env.WHO;
  prepareSettings({ dataDir: data, programDir: program, packaged: false, log: () => {} });
  assert.equal(process.env.WHO, "data");
  delete process.env.WHO;
  const fresh = folder({ "defaults.env": "HMS_ENV=local" });
  assert.deepEqual(envFiles({ dataDir: folder(), programDir: fresh }), [path.join(fresh, "defaults.env")]);
});

test("the built-in defaults carry no secret", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "defaults.env"), "utf8");
  const set = text.split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => l.split("=")[0]);
  assert.deepEqual(set.sort(), ["HMS_ENV", "PORT"]);
});
