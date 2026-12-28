const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PouchDB = require("pouchdb");
const { PatientSearchIndex } = require("../utils/patientSearchIndex");

/**
 * The in-memory patient search list: finds patients by any word of name / father / ID / phone / CNIC / card,
 * finds by exact phone digits and by registration time, follows later edits and deletions, survives a restart
 * from its saved snapshot, and says "being prepared" instead of answering wrongly while it builds.
 */

const OWNER = "admin-1"; const OTHER = "admin-2";
let dir; let db; let n = 0;
const make = (over = {}) => ({
  _id: `p${++n}`, patient_id: `THQ-KH-AAA-${String(n).padStart(4, "0")}`, admin: OWNER, name: "Test Person", fatherHusbandName: "Father Khan",
  phone: "0300-1234567", cnic: "12345-1234567-1", cardNumber: "", location: { district: "Bagh" }, createdAt: "2026-01-10T08:00:00.000Z", ...over,
});
const quiet = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "psi-"));
  db = new PouchDB(path.join(dir, "patients"));
  await db.bulkDocs([
    make({ name: "Ahmed Ali", phone: "0300-1111111", createdAt: "2026-01-01T10:00:00.000Z" }),
    make({ name: "Hameed Shah", phone: "0311-2222222", cardNumber: "HC-1001", createdAt: "2026-02-01T10:00:00.000Z" }),
    make({ name: "Sara Bibi", fatherHusbandName: "Ahmed Ali", phone: "03001111111", createdAt: "2026-03-01T10:00:00.000Z" }),
    make({ name: "Other Hospital Patient Ahmed", admin: OTHER }),
    { _id: "_design/patients", views: {} },
  ]);
});
after(async () => { await db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test("finds a patient by a word of the name, in the middle of a word, by ID, CNIC digits and card", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  assert.ok(idx.isReady());
  const names = async (terms) => (await db.allDocs({ keys: idx.search(OWNER, terms).ids, include_docs: true })).rows.map((r) => r.doc.name).sort();
  assert.deepStrictEqual(await names(["ahmed"]), ["Ahmed Ali", "Sara Bibi"]);          // name OR father's name
  assert.deepStrictEqual(await names(["hmed"]), ["Ahmed Ali", "Sara Bibi"]);           // inside a word
  assert.deepStrictEqual(await names(["ahmed", "sara"]), ["Sara Bibi"]);               // every word must match
  assert.deepStrictEqual(await names(["hc-1001"]), ["Hameed Shah"]);                   // card number
  assert.deepStrictEqual(await names(["1234512345671"]).then((x) => x.length), 4 - 1); // CNIC typed as bare digits (3 patients of this owner)
  assert.deepStrictEqual(await names(["zzz"]), []);
  idx.stop();
});

test("the Patients screen can limit the search to name and patient ID only", async () => {
  const { FIELD } = require("../utils/patientSearchIndex");
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const byNameOrId = (terms) => idx.search(OWNER, terms, 200, [FIELD.name, FIELD.patientId]).ids.length;
  assert.ok(byNameOrId(["ahmed"]) >= 1);                       // a name
  assert.strictEqual(byNameOrId(["0300-1111111"]), 0);         // a phone number: not searched
  assert.strictEqual(byNameOrId(["12345-1234567-1"]), 0);      // a CNIC: not searched
  assert.strictEqual(byNameOrId(["hc-1001"]), 0);              // a card number: not searched
  assert.strictEqual(byNameOrId(["khan"]), 0);                 // the father's name: not searched
  assert.ok(byNameOrId(["thq-kh-aaa-0001"]) >= 1);             // a patient ID
  assert.ok(idx.search(OWNER, ["0300-1111111"]).ids.length >= 1);   // still found when every field is searched (phone check etc.)
  idx.stop();
});

test("never returns another hospital's patients", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const docs = (await db.allDocs({ keys: idx.search(OWNER, ["ahmed"]).ids, include_docs: true })).rows.map((r) => r.doc);
  assert.ok(docs.every((d) => d.admin === OWNER));
  assert.strictEqual(idx.search(OTHER, ["ahmed"]).ids.length, 1);
  idx.stop();
});

test("phone lookup is on digits only and exact", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const found = idx.byPhone(OWNER, "0300-1111111");
  assert.strictEqual(found.length, 2);                       // "0300-1111111" and "03001111111" are the same number
  assert.strictEqual(idx.byPhone(OWNER, "0300111111").length, 0);   // a fragment is not a match
  idx.stop();
});

test("date window returns the patients registered in it, oldest first", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const r = idx.byCreated(OWNER, Date.parse("2026-01-15T00:00:00Z"), Date.parse("2026-03-15T00:00:00Z"));
  const names = (await db.allDocs({ keys: r.ids, include_docs: true })).rows.map((x) => x.doc.name);
  assert.deepStrictEqual(names.slice(0, 2), ["Hameed Shah", "Sara Bibi"]);
  idx.stop();
});

test("follows edits, new patients and deletions made after the list was built", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const added = make({ name: "Zainab Latecomer" });
  await db.put(added);
  const edit = await db.get("p1"); edit.name = "Ahmed Renamed"; await db.put(edit);
  const gone = await db.get("p2"); await db.remove(gone);
  await wait(300);                                            // the change feed delivers asynchronously
  const nameOf = async (terms) => (await db.allDocs({ keys: idx.search(OWNER, terms).ids, include_docs: true })).rows.filter((r) => r.doc).map((r) => r.doc.name);
  assert.deepStrictEqual(await nameOf(["zainab"]), ["Zainab Latecomer"]);
  assert.deepStrictEqual(await nameOf(["renamed"]), ["Ahmed Renamed"]);
  assert.deepStrictEqual((await nameOf(["hameed"])).length, 0);       // deleted
  assert.deepStrictEqual((await nameOf(["ahmed", "ali"])).includes("Ahmed Ali"), false);   // the old name is gone after the edit
  idx.stop();
});

test("merging the changes into the main list keeps every answer the same", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const before = (await Promise.all([["ahmed"], ["zainab"], ["father"]].map(async (t) => idx.search(OWNER, t).ids.slice().sort())));
  idx._merge();
  assert.strictEqual(idx.changed.size, 0);
  const after = (await Promise.all([["ahmed"], ["zainab"], ["father"]].map(async (t) => idx.search(OWNER, t).ids.slice().sort())));
  assert.deepStrictEqual(after, before);
  idx.stop();
});

test("a saved snapshot is loaded after a restart and then catches up on later changes", async () => {
  const file = path.join(dir, "snapshot.idx");
  const first = new PatientSearchIndex({ db, file, log: quiet }); await first.start(); await first._saveSnapshot(); first.stop();
  assert.ok(fs.existsSync(file));
  await db.put(make({ name: "Written While Server Was Off" }));
  const second = new PatientSearchIndex({ db, file, log: quiet }); await second.start();
  assert.ok(second.isReady());
  assert.strictEqual(second.search(OWNER, ["while", "server"]).ids.length, 1);
  assert.strictEqual(second.search(OWNER, ["zainab"]).ids.length, 1);        // came from the snapshot
  second.stop();
});

test("a damaged snapshot is ignored and the list is rebuilt", async () => {
  const file = path.join(dir, "broken.idx"); fs.writeFileSync(file, "not a snapshot");
  const idx = new PatientSearchIndex({ db, file, log: quiet }); await idx.start();
  assert.ok(idx.isReady()); assert.ok(idx.search(OWNER, ["zainab"]).ids.length >= 1);
  idx.stop();
});

test("until it is ready a search says 'being prepared' (503) instead of answering", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet });
  assert.throws(() => idx.search(OWNER, ["ahmed"]), (e) => e.code === "SEARCH_INDEX_BUILDING" && e.statusCode === 503);
});

test("the sliced phone lookup gives exactly the same answer as the plain one, and lets other work run while it scans", async () => {
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  for (const p of ["0300-1111111", "03001111111", "0300111111", "0999-0000000", "", "abc"]) {
    assert.deepStrictEqual((await idx.byPhoneAsync(OWNER, p)).sort(), idx.byPhone(OWNER, p).sort(), `same result for "${p}"`);
  }
  assert.strictEqual((await idx.byPhoneAsync(OTHER, "0300-1111111")).length, idx.byPhone(OTHER, "0300-1111111").length, "another hospital sees only its own");
  let ran = false; setImmediate(() => { ran = true; });
  await idx.byPhoneAsync(OWNER, "0999-0000000");
  assert.ok(ran, "a pending callback ran during the lookup");
  idx.stop();
});
// Each of these makes its own patient, so what earlier tests renamed or deleted cannot matter.
const withPatient = async (over, body) => {
  const doc = make({ _id: "dashcase", patient_id: "THQ-KH-QZX-4321", name: "Dash Case", cardNumber: "ZX-9001", phone: "0399-8887776", ...over });
  await db.put(doc);
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  try { await body(idx, doc); } finally { idx.stop(); await db.remove(await db.get("dashcase")); }
};

test("dashes never matter: an ID or card is found with its dashes typed, left out, or put somewhere else", async () => {
  await withPatient({}, async (idx, doc) => {
    const found = (terms) => idx.search(OWNER, terms, 200).ids;
    const flat = "thqkhqzx4321";
    const variants = ["THQ-KH-QZX-4321", "thq-kh-qzx-4321", flat, "qzx4321", "QZX-4321", "kh-qzx4321", "thq-khqzx-4321", flat.split("").join("-"), "zx4321"];
    for (const typed of variants) assert.ok(found([typed]).includes(doc._id), `"${typed}" should find the patient`);
    assert.ok(found(["zx9001"]).includes(doc._id));                       // card ZX-9001 typed without the dash
    assert.ok(found(["zx-9001"]).includes(doc._id));                      // and with it, as before
    assert.ok(found(["03998887776"]).includes(doc._id));                  // phone 0399-8887776 without the dash
    assert.ok(found(["0399-8887776"]).includes(doc._id));                 // and with it
    assert.ok(found(["qzx", "4321"]).includes(doc._id));                  // several words still all have to match
    assert.deepStrictEqual(found(["-"]), []);                             // only dashes: nothing to look for
    assert.deepStrictEqual(found(["---"]), []);
    assert.ok(!found(["thqkhqzx4322"]).includes(doc._id));                // a different number is still not found
  });
});

test("the name-and-ID search ignores dashes too, but still looks at those two fields only", async () => {
  await withPatient({}, async (idx, doc) => {
    const { FIELD } = require("../utils/patientSearchIndex");
    const nameOrId = (terms) => idx.search(OWNER, terms, 200, [FIELD.name, FIELD.patientId]).ids;
    assert.ok(nameOrId(["thqkhqzx4321"]).includes(doc._id));
    assert.ok(nameOrId(["qzx-4321"]).includes(doc._id));
    assert.ok(nameOrId(["dashcase"]).length === 0 && nameOrId(["dash", "case"]).includes(doc._id));   // the name, as before
    assert.ok(!nameOrId(["zx9001"]).includes(doc._id));                   // a card number is not part of this search
    assert.ok(!nameOrId(["03998887776"]).includes(doc._id));              // nor is a phone number
  });
});

test("a name with a dash is found with or without it", async () => {
  await db.put(make({ _id: "dashname", name: "Gul-e-Rana", createdAt: "2026-04-01T10:00:00.000Z" }));
  const idx = new PatientSearchIndex({ db, log: quiet }); await idx.start();
  const names = async (terms) => (await db.allDocs({ keys: idx.search(OWNER, terms).ids, include_docs: true })).rows.map((r) => r.doc.name).sort();
  assert.deepStrictEqual(await names(["gul-e-rana"]), ["Gul-e-Rana"]);
  assert.deepStrictEqual(await names(["gulerana"]), ["Gul-e-Rana"]);
  assert.deepStrictEqual(await names(["gul", "rana"]), ["Gul-e-Rana"]);
  idx.stop();
  await db.remove(await db.get("dashname"));
});
