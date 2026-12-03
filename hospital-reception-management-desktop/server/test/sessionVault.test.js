const { test } = require("node:test");
const assert = require("node:assert");
const { seal, open, canSeal, keepOnExit, isSealed, upsertLogin, forgetLogin, matchLogins, passwordFor } = require("../../../shared/updater/sessionVault");

// A stand-in for Electron's safeStorage: reversible, and unreadable as plain text.
const fake = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (s) => Buffer.from(`X${Buffer.from(s, "utf8").toString("hex")}`, "utf8"),
  decryptString: (b) => { const t = b.toString("utf8"); if (!t.startsWith("X")) throw new Error("bad"); return Buffer.from(t.slice(1), "hex").toString("utf8"); },
});
const session = { token: "abc.def.ghi", role: "staff", username: "reception_general" };

test("a session is stored sealed, and the token is not readable in what is written", () => {
  const stored = seal(fake(), session);
  assert.ok(isSealed(stored));
  assert.ok(!JSON.stringify(stored).includes("abc.def.ghi"));
  assert.ok(!JSON.stringify(stored).includes("reception_general"));
});

test("a sealed session opens back to exactly what was saved", () => {
  const { value, upgrade } = open(fake(), seal(fake(), session));
  assert.deepStrictEqual(value, session);
  assert.equal(upgrade, false);
});

test("an older plain-text session still opens and is flagged to be re-saved sealed", () => {
  const { value, upgrade } = open(fake(), session);
  assert.deepStrictEqual(value, session);
  assert.equal(upgrade, true);
});

test("a copy that cannot be decrypted (other user or PC, or damaged) gives no session", () => {
  const broken = { __sealed: 1, data: Buffer.from("not-encrypted").toString("base64") };
  assert.deepStrictEqual(open(fake(), broken), { value: null, upgrade: false });
  assert.deepStrictEqual(open(fake(false), seal(fake(), session)), { value: null, upgrade: false });
});

test("where encryption is unavailable the session is kept as before and nothing breaks", () => {
  const stored = seal(fake(false), session);
  assert.deepStrictEqual(stored, session);
  assert.deepStrictEqual(open(fake(false), stored), { value: session, upgrade: false });
  assert.deepStrictEqual(seal(null, session), session);
});

test("no session in, no session out", () => {
  assert.strictEqual(seal(fake(), null), null);
  assert.deepStrictEqual(open(fake(), null), { value: null, upgrade: false });
  assert.deepStrictEqual(open(fake(), undefined), { value: null, upgrade: false });
});

test("the app opens at sign-in every time: a session is kept after closing only when it was explicitly marked to be kept", () => {
  assert.equal(keepOnExit({ token: "t" }), false);
  assert.equal(keepOnExit({ token: "t", remember: false }), false);
  assert.equal(keepOnExit({ token: "t", remember: true }), true);
  assert.equal(keepOnExit(null), false);
});

test("canSeal says whether passwords may be saved on this PC", () => {
  assert.equal(canSeal(fake(true)), true);
  assert.equal(canSeal(fake(false)), false);
  assert.equal(canSeal(null), false);
});

const saved = () => upsertLogin(upsertLogin(upsertLogin([], { username: "reception_general", password: "pw1" }), { username: "reception_lab", password: "pw2" }), { username: "accountant", password: "pw3" });

test("typing two letters offers the matching saved usernames, and fewer than two offers nothing", () => {
  assert.deepStrictEqual(matchLogins(saved(), "re"), ["reception_lab", "reception_general"]);
  assert.deepStrictEqual(matchLogins(saved(), "r"), []);
  assert.deepStrictEqual(matchLogins(saved(), "  "), []);
  assert.deepStrictEqual(matchLogins(saved(), "ACC"), ["accountant"]);
  assert.deepStrictEqual(matchLogins(saved(), "xyz"), []);
  assert.deepStrictEqual(matchLogins(saved(), "ept"), ["reception_lab", "reception_general"]);   // names that merely contain it come after names that start with it
});

test("the suggestions never contain a password", () => {
  const names = matchLogins(saved(), "re");
  assert.ok(names.every((n) => typeof n === "string"));
  assert.ok(!JSON.stringify(names).includes("pw"));
});

test("a saved password comes back only for the username that was picked, whatever its letter case", () => {
  assert.equal(passwordFor(saved(), "reception_lab"), "pw2");
  assert.equal(passwordFor(saved(), "RECEPTION_LAB"), "pw2");
  assert.equal(passwordFor(saved(), "nobody"), null);
});

test("saving the same user again replaces the old password instead of adding a second entry", () => {
  const list = upsertLogin(saved(), { username: "Reception_Lab", password: "new" });
  assert.equal(list.filter((x) => x.username.toLowerCase() === "reception_lab").length, 1);
  assert.equal(passwordFor(list, "reception_lab"), "new");
  assert.equal(list.length, 3);
});

test("a login with no username or no password is not saved", () => {
  assert.deepStrictEqual(upsertLogin([], { username: "", password: "x" }), []);
  assert.deepStrictEqual(upsertLogin([], { username: "a", password: "" }), []);
});

test("forgetting a login removes only that user", () => {
  const list = forgetLogin(saved(), "RECEPTION_GENERAL");
  assert.deepStrictEqual(list.map((x) => x.username).sort(), ["accountant", "reception_lab"]);
});

test("at most 20 logins are kept, newest first", () => {
  let list = [];
  for (let n = 0; n < 25; n += 1) list = upsertLogin(list, { username: "user" + n, password: "p" });
  assert.equal(list.length, 20);
  assert.equal(list[0].username, "user24");
});

test("saved logins are stored sealed, so no username or password is readable on disk", () => {
  const stored = seal(fake(), saved());
  assert.ok(isSealed(stored));
  const text = JSON.stringify(stored);
  assert.ok(!text.includes("pw1") && !text.includes("reception_general"));
  assert.deepStrictEqual(open(fake(), stored).value, saved());
});
