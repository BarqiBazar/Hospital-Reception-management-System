const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { createFileStore, MIRROR_PREFIX } = require("../../lm/files/fileStore");
const { makeTempDb, makeTempDir } = require("./helpers");

const settle = () => new Promise((r) => setTimeout(r, 300));

test("a stored report file is mirrored to the labfiles database with the exact bytes", async () => {
  const mirror = await makeTempDb("mirror", { withDesign: false });
  const dirs = makeTempDir("mirror");
  try {
    const fileStore = createFileStore({ dir: path.join(dirs.dir, "lms-files"), mirrorDb: mirror.db });
    const pdf = Buffer.from("%PDF-1.4 report");
    const saved = fileStore.put(pdf);
    await settle();
    const d = await mirror.db.get(MIRROR_PREFIX + saved.id, { attachments: true });
    assert.strictEqual(d.sha256, saved.sha256);
    assert.strictEqual(d.bytes, pdf.length);
    assert.ok(Buffer.from(d._attachments["file.pdf"].data, "base64").equals(pdf));
  } finally { await mirror.cleanup(); dirs.cleanup(); }
});

test("mirrorAll copies existing files once and is idempotent", async () => {
  const mirror = await makeTempDb("mirror2", { withDesign: false });
  const dirs = makeTempDir("mirror2");
  try {
    const dir = path.join(dirs.dir, "lms-files");
    const plain = createFileStore({ dir });                       // files that existed before mirroring was switched on
    const a = plain.put(Buffer.from("one")); const b = plain.put(Buffer.from("two"));
    const fileStore = createFileStore({ dir, mirrorDb: mirror.db });
    assert.deepStrictEqual(await fileStore.mirrorAll(), { copied: 2, total: 2 });
    assert.deepStrictEqual(await fileStore.mirrorAll(), { copied: 0, total: 2 });
    for (const x of [a, b]) assert.ok(await mirror.db.get(MIRROR_PREFIX + x.id));
  } finally { await mirror.cleanup(); dirs.cleanup(); }
});

test("a failing mirror never breaks the local write", async () => {
  const dirs = makeTempDir("mirror3");
  try {
    const errors = [];
    const broken = { get: async () => { const e = new Error("db down"); e.status = 500; throw e; }, put: async () => { throw new Error("db down"); } };
    const fileStore = createFileStore({ dir: path.join(dirs.dir, "lms-files"), mirrorDb: broken, onError: (m) => errors.push(m) });
    const saved = fileStore.put(Buffer.from("x"));
    await settle();
    assert.ok(fileStore.has(saved.id));
    assert.strictEqual(errors.length, 1);
  } finally { dirs.cleanup(); }
});
