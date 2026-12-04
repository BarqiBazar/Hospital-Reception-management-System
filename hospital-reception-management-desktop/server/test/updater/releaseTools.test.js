const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { shared, tempDir } = require("./helpers");

const scripts = path.resolve(__dirname, "..", "..", "..", "..", "scripts");
const { releasePayload, findSecrets, unwantedInApp, expectedFiles, wslPath } = require(path.join(scripts, "release.js"));
const { makeKeys } = require(path.join(scripts, "update-keys.js"));
const { currentVersions } = require(path.join(scripts, "set-version.js"));
const { signRelease, verifyRelease } = shared("release");

test("earlier build output and settings inside a packed app are found", () => {
  const inside = [
    "\\main.js", "\\interface\\dist\\index.html", "\\server\\defaults.env", "\\node_modules\\x\\dist\\a.zip",
    "\\dist", "\\dist-AppImage", "\\dist\\old.zip", "\\server\\.env",
  ];
  assert.deepEqual(unwantedInApp(inside), ["/dist", "/dist-AppImage", "/dist/old.zip", "/server/.env"]);
});

test("new keys: encrypted private keys, public keys the apps can verify with, never replaced", () => {
  const keyDir = path.join(tempDir(), "keys");
  const publicFile = path.join(tempDir(), "keys.js");
  fs.writeFileSync(publicFile, "/** keys */\nmodule.exports = [];\n");
  assert.throws(() => makeKeys({ keyDir, publicFile, secret: "short" }), /at least/);
  const { files } = makeKeys({ keyDir, publicFile, secret: "a long passphrase", year: 2026 });
  assert.equal(files.length, 2);
  assert.match(fs.readFileSync(files[0], "utf8"), /ENCRYPTED PRIVATE KEY/);
  const keys = require(publicFile);
  assert.deepEqual(keys.map((k) => k.id), ["hrms-2026-a", "hrms-2026-b"]);
  assert.doesNotMatch(fs.readFileSync(publicFile, "utf8"), /PRIVATE/);

  const installers = tempDir();
  const wanted = expectedFiles("1.2.0");
  for (const f of wanted) fs.writeFileSync(path.join(installers, f.name), f.name);
  const text = signRelease(releasePayload(installers, "1.2.0"), {
    privateKey: fs.readFileSync(files[1], "utf8"), passphrase: "a long passphrase", keyId: "hrms-2026-b",
  });
  // One Windows + two Linux installers per app (nsis/appimage/deb) — however many apps release.js lists.
  assert.equal(verifyRelease(text, keys).files.length, wanted.length);
  assert.throws(() => makeKeys({ keyDir, publicFile, secret: "another passphrase" }), /already exist/);
});

test("a missing installer stops the release", () => {
  assert.throws(() => releasePayload(tempDir(), "1.2.0"), /Missing installer/);
});

test("settings files, keys and secret values are found", () => {
  const dir = tempDir();
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
  write("app/server/defaults.env", "PORT=8100\n# JWT_SECRET=example\n");
  write("app/server/.env.example", "JWT_SECRET=\n");
  write("app/server/node_modules/pkg/test.pem", "ignored: a dependency's own file");
  assert.deepEqual(findSecrets(dir), []);
  write("app/server/.env", "A=1");
  write("app/server/system-config.json", "{}");
  write("app/old.pem", "key");
  write("app/other.env", "COUCH_DB_URI_PROD=http://user:pass@host:5984");
  assert.equal(findSecrets(dir).length, 4);
});

test("Windows paths become WSL paths", () => {
  assert.equal(wslPath("D:\\Projects\\App"), "/mnt/d/Projects/App");
});

test("every package carries the same version number", () => {
  assert.equal(new Set(currentVersions().map((v) => v.version)).size, 1, JSON.stringify(currentVersions()));
});
