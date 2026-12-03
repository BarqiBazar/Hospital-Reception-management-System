const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { setup, tx, H, GOOD } = require("./phase5Env");
const { cleanPrefix } = require("../../lm/portal/portalSettings");

/**
 * The ONLINE report link: prefix (Configuration > Patient e-mail) + a random number made here, printed in the report's QR
 * code and saved in `labtests` (head `publicLink` + `lms:publink:<number>`) for the online server, which serves the
 * RELEASED file only.
 */
const PREFIX = "https://thq-khuiratta.sehatsys.com/report/";
let s; let prefix = PREFIX; const codes = [];
before(async () => {
  s = await setup({ publicPrefix: () => prefix, randomCode: () => (codes.length ? codes.shift() : require("crypto").randomInt(0, 1e12).toString().padStart(24, "7")) });
});
after(async () => { await s.cleanup(); });

const release = async (lineNo, txId = "tx-1", version = 1) => {
  await s.reports.approve({ ...s.r(txId, lineNo), expectedVersion: version });
  await s.reports.generate(s.r(txId, lineNo));
  await s.reports.publish(s.r(txId, lineNo));
};
const headOf = (txId, lineNo) => s.store.get(s.reports.headId(txId, lineNo));
const linkDoc = (code) => s.store.get(`lms:publink:${code}`);

test("the prefix: https only, may carry a path, no spaces or #; empty turns it off", () => {
  assert.equal(cleanPrefix(""), "");
  assert.equal(cleanPrefix(" https://x.example.org/report/ "), "https://x.example.org/report/");
  assert.equal(cleanPrefix("https://x.example.org/r?id="), "https://x.example.org/r?id=");
  for (const bad of ["http://x.example.org/", "x.example.org", "https://x.example.org/a b", "https://x.example.org/#a", `https://x.example.org/${"a".repeat(150)}`]) assert.throws(() => cleanPrefix(bad), /prefix/, bad);
});

test("generate makes the link once (prefix + 24 random digits), saves it for sync and keeps it hidden until published", async () => {
  codes.push("111111111111111111111111", "111111111111111111111111", "222222222222222222222222");    // a repeated number is drawn again
  await s.submitted("tx-1", 1);
  await s.submitted("tx-1", 2);
  // line 2 takes 111..., line 1 then meets the duplicate and takes 222...
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 }); await s.reports.generate(s.r("tx-1", 2));
  await s.reports.approve({ ...s.r("tx-1", 1), expectedVersion: 1 }); await s.reports.generate(s.r("tx-1", 1));
  const h1 = await headOf("tx-1", 1); const h2 = await headOf("tx-1", 2);
  assert.equal(h2.publicLink.url, `${PREFIX}111111111111111111111111`);
  assert.equal(h1.publicLink.url, `${PREFIX}222222222222222222222222`, "a number already used is never given twice");
  const v1 = await s.store.get(s.reports.verId("tx-1", 1, 1));
  assert.equal(v1.publicLink, h1.publicLink.url, "the version records the link printed in its QR code");
  const d = await linkDoc(h1.publicLink.code);
  assert.equal(d.type, "lms_public_link"); assert.equal(d.hospitalId, H); assert.equal(d.txId, "tx-1"); assert.equal(d.lineNo, 1);
  assert.equal(d.url, h1.publicLink.url); assert.equal(d.fileId, v1.file.id); assert.equal(d.reportNo, 1);
  assert.equal(d.released, false); assert.equal(d.releasedFileId, null, "not published yet: the online server must not show it");
  assert.equal(typeof d.patient.name, "string");
});

test("publish releases it online; a correction keeps the SAME printed link and shows the new file only once published", async () => {
  await s.reports.publish(s.r("tx-1", 1));
  const h = await headOf("tx-1", 1);
  let d = await linkDoc(h.publicLink.code);
  const v1 = await s.store.get(s.reports.verId("tx-1", 1, 1));
  assert.equal(d.released, true); assert.equal(d.releasedFileId, v1.file.id); assert.equal(d.releasedReportNo, 1);

  const head = (await s.results.getResult(s.r())).result;
  const st = (await s.results.startCorrection({ ...s.r(), reason: "typing mistake", expectedRev: head.rev })).result;
  const dr = (await s.results.saveDraft({ ...s.r(), values: { ...GOOD, N: "6" }, expectedRev: st.rev, correction: true })).result;
  await s.results.submitCorrection({ ...s.r(), expectedRev: dr.rev });
  await s.reports.approve({ ...s.r("tx-1", 1), expectedVersion: 2 });
  await s.reports.generate(s.r("tx-1", 1));
  const v2 = await s.store.get(s.reports.verId("tx-1", 1, 2));
  assert.equal(v2.publicLink, h.publicLink.url, "the corrected report prints the same link");
  assert.equal((await headOf("tx-1", 1)).publicLink.url, h.publicLink.url);
  d = await linkDoc(h.publicLink.code);
  assert.equal(d.fileId, v2.file.id); assert.equal(d.releasedFileId, v1.file.id, "until it is published the online copy is the earlier released one");
  await s.reports.publish(s.r("tx-1", 1));
  d = await linkDoc(h.publicLink.code);
  assert.equal(d.releasedFileId, v2.file.id); assert.equal(d.releasedReportNo, 2);
});

test("no prefix: no online link, the report is generated as before", async () => {
  prefix = "";
  const nine = tx({ _id: "tx-9", orderNumber: "R-1009", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } });
  await s.orders.syncFromTransaction(nine);
  await s.sample("tx-9", [1], "received");
  await s.submitted("tx-9", 1);
  await release(1, "tx-9");
  assert.equal((await headOf("tx-9", 1)).publicLink, undefined);
  assert.equal((await s.store.get(s.reports.verId("tx-9", 1, 1))).publicLink, undefined);
  prefix = PREFIX;
});
