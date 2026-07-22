/**
 * HRMS demo seed → CouchDB (the hrms_-prefixed databases). Use this when sync is enabled
 * (COUCH_DB_URI set + CouchDB/Docker running). For the standalone, no-Docker install use
 * `node scripts/seed-local.js` instead, which seeds the local PouchDB directly.
 *
 * Design docs are NOT seeded here — the app's setupDesignDocs owns them on first boot.
 * Run:  node scripts/seed-demo.js
 */
require("dotenv").config();
const nano = require("nano")(process.env.COUCH_DB_URI);
const bcrypt = require("bcryptjs");
const { v4: uuid } = require("uuid");
const { buildSeed } = require("./build-seed");

const PREFIX = "hrms_";
const nowIso = new Date().toISOString();

const ensureDb = async (name) => {
  try {
    await nano.db.get(name);
  } catch (e) {
    if (e.statusCode === 404) await nano.db.create(name);
    else throw e;
  }
};

const upsert = async (dbName, doc) => {
  const db = nano.db.use(dbName);
  try {
    const existing = await db.get(doc._id);
    doc._rev = existing._rev;
  } catch (e) {
    if (e.statusCode !== 404) throw e;
  }
  await db.insert(doc);
};

(async () => {
  try {
    if (!process.env.COUCH_DB_URI) {
      console.error("COUCH_DB_URI is not set. For a no-Docker install run: node scripts/seed-local.js");
      process.exit(1);
    }

    const { records, locCount } = await buildSeed((pw) => bcrypt.hash(pw, 10), uuid, nowIso);

    // ensure every target DB exists, then upsert
    const bases = [...new Set(records.map((r) => r.base))];
    for (const b of bases) await ensureDb(PREFIX + b);
    const counts = {};
    for (const { base, doc } of records) {
      await upsert(PREFIX + base, doc);
      counts[base] = (counts[base] || 0) + 1;
    }

    const summary = Object.entries(counts).map(([b, n]) => `${b}:${n}`).join(", ");
    console.log(`SEED OK (CouchDB). Records written — ${summary} (${locCount} locations).`);
    process.exit(0);
  } catch (err) {
    console.error("SEED FAILED:", err.message);
    process.exit(1);
  }
})();
