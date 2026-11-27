const { test } = require("node:test");
const assert = require("node:assert");
const { shared, makeKey, makeRelease } = require("./helpers");
const { verifyRelease, signRelease, selectFile, compareVersions } = shared("release");
const { websiteUrl } = shared("config");

/** The signed release file is the only thing that decides what an app may install. */

const key = makeKey();
const release = makeRelease("1.2.0", key);

test("a release signed with a key the app carries is accepted", () => {
  const payload = verifyRelease(release.text, [makeKey("other"), key]);
  assert.equal(payload.version, "1.2.0");
  assert.equal(selectFile(payload, { app: "client", kind: "deb" }).name, "HRMS-Client-1.2.0.deb");
  assert.equal(selectFile(payload, { app: "lab", kind: "deb" }), null);
});

test("changed content is refused", () => {
  const envelope = JSON.parse(release.text);
  const payload = JSON.parse(Buffer.from(envelope.payload, "base64").toString());
  payload.files[0].sha512 = payload.files[1].sha512;
  envelope.payload = Buffer.from(JSON.stringify(payload)).toString("base64");
  assert.throws(() => verifyRelease(JSON.stringify(envelope), [key]), /signature does not match/);
});

test("another key is refused, even under the same key name", () => {
  const forged = makeRelease("1.2.0", makeKey(key.id));
  assert.throws(() => verifyRelease(forged.text, [key]), /signature does not match/);
  assert.throws(() => verifyRelease(makeRelease("1.2.0", makeKey("stranger")).text, [key]), /unknown key/);
});

test("an app without a key trusts nothing", () => {
  assert.throws(() => verifyRelease(release.text, []), /no update key/);
});

test("rubbish and oversized answers are refused", () => {
  for (const text of ["", "<html>login</html>", "{}", "x".repeat(2 * 1024 * 1024)]) {
    assert.throws(() => verifyRelease(text, [key]), /cannot be trusted/);
  }
});

test("unsafe contents cannot even be signed", () => {
  const sign = (change) => () => signRelease(change(structuredClone(release.payload)), { privateKey: key.privateKey, keyId: key.id });
  assert.throws(sign((p) => { p.files[0].name = "..\\evil.exe"; return p; }), /file name/);
  assert.throws(sign((p) => { p.files[0].name = "../evil.exe"; return p; }), /file name/);
  assert.throws(sign((p) => { p.files[0].name = "release.json"; return p; }), /file name/);
  assert.throws(sign((p) => { p.files[1].app = p.files[0].app; return p; }), /two files/);
  assert.throws(sign((p) => { p.product = "clinic"; return p; }), /not for this system/);
  assert.throws(sign((p) => { p.version = "1.2"; return p; }), /version/);
});

test("version numbers compare as numbers", () => {
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
  assert.equal(compareVersions("1.1.9", "1.2.0"), -1);
  assert.throws(() => compareVersions("latest", "1.0.0"));
});

test("the website must be https; plain http only on this computer", () => {
  const at = (url) => websiteUrl({ HMS_UPDATE_WEBSITE: url });
  assert.equal(at("https://example.com/hrms/"), "https://example.com/hrms");
  assert.equal(at("http://127.0.0.1:18080"), "http://127.0.0.1:18080");
  assert.equal(at("http://example.com/hrms"), "");
  assert.equal(at("http://127.0.0.1.example.com"), "");
  assert.equal(at("file:///c:/releases"), "");
});
