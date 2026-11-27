const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { backupOnVersionChange, readVersion } = require("../utils/preUpdateBackup");

/** The data is copied before a new version opens it, and a good copy is never replaced. */

const quiet = { log: () => {} };
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const read = (file) => fs.readFileSync(file, "utf8");

const dataFolder = (content = "ledger-v1") => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hrms-backup-"));
  write(path.join(base, "databases", "production", "transactions", "000005.ldb"), content);
  write(path.join(base, "databases", "production", "transactions", "LOCK"), "");
  write(path.join(base, "jwt.secret"), "s3cret");
  return base;
};
const copyOf = (folder) => path.join(folder, "databases", "production", "transactions", "000005.ldb");

test("a new installation has nothing to copy", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hrms-new-"));
  assert.deepEqual(backupOnVersionChange({ base, version: "1.1.0", ...quiet }), { taken: false });
  assert.equal(readVersion(base), "1.1.0");
});

test("the first run of a new version copies the databases and settings", () => {
  const base = dataFolder();
  const { taken, folder } = backupOnVersionChange({ base, version: "1.1.0", ...quiet });
  assert.equal(taken, true);
  assert.equal(path.basename(folder), "from-unknown-to-1.1.0");
  assert.equal(read(copyOf(folder)), "ledger-v1");
  assert.equal(read(path.join(folder, "jwt.secret")), "s3cret");
  assert.equal(fs.existsSync(path.join(folder, "databases", "production", "transactions", "LOCK")), false);
});

test("the same version takes no further copy", () => {
  const base = dataFolder();
  backupOnVersionChange({ base, version: "1.1.0", ...quiet });
  assert.deepEqual(backupOnVersionChange({ base, version: "1.1.0", ...quiet }), { taken: false });
});

test("an existing copy is never overwritten with later, possibly damaged, data", () => {
  const base = dataFolder("good");
  const first = backupOnVersionChange({ base, version: "1.1.0", ...quiet });
  fs.rmSync(path.join(base, "app-version.json"));          // as if the first start died before it finished
  write(copyOf(base), "damaged");
  const again = backupOnVersionChange({ base, version: "1.1.0", ...quiet });
  assert.equal(again.taken, false);
  assert.equal(read(copyOf(first.folder)), "good");
});

test("a half-written copy from an interrupted run is redone, not trusted", () => {
  const base = dataFolder("real");
  write(path.join(base, "backups", "pre-update", "from-unknown-to-1.1.0.partial", "databases", "junk"), "half");
  const { taken, folder } = backupOnVersionChange({ base, version: "1.1.0", ...quiet });
  assert.equal(taken, true);
  assert.equal(read(copyOf(folder)), "real");
  assert.equal(fs.existsSync(path.join(folder, "databases", "junk")), false);
});

test("not enough disk space stops the update and leaves no marker, so the next start tries again", () => {
  const base = dataFolder();
  assert.throws(() => backupOnVersionChange({ base, version: "1.1.0", freeBytes: () => 1024, ...quiet }), /Not enough free disk space/);
  assert.equal(readVersion(base), "");
  assert.equal(fs.existsSync(path.join(base, "backups")), false);
});

test("only the newest few copies are kept", () => {
  const base = dataFolder();
  for (const version of ["1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.5.0"]) backupOnVersionChange({ base, version, keep: 3, ...quiet });
  const kept = fs.readdirSync(path.join(base, "backups", "pre-update")).sort();
  assert.equal(kept.length, 3);
  assert.ok(kept.includes("from-1.4.0-to-1.5.0"), kept.join(", "));
});
