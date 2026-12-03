/**
 * Publishing a report hands it to the patient portal (a callback), the delivery facts land on the report (`reportPortal`) and show in the
 * report rows, and a problem in the portal never undoes the publication. Uses the real report service and a real database.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const { setup, recep, H, GOOD } = require("./phase5Env");

const calls = []; let boom = false;
let s;
before(async () => {
  s = await setup({ onPublished: (a) => { calls.push(a); if (boom) throw new Error("portal down"); } });
  await s.sample("tx-1", [1, 2], "received");
  await s.draft(GOOD, "tx-1", 1);
  const d = (await s.results.getResult(s.r())).result;
  await s.results.submit({ ...s.r(), expectedRev: d.rev });
  await s.reports.approve({ ...s.r(), expectedVersion: 1 });
  await s.reports.generate(s.r());
});
after(async () => { await s.cleanup(); });

test("nothing is handed to the portal before the report is published", async () => {
  assert.equal(calls.length, 0);
  await assert.rejects(s.reports.portalInfo({ hospitalId: H, txId: "tx-1", lineNo: 1 }), (e) => e.code === "LMS_NOT_PUBLISHED");
});

test("publishing hands the report to the portal once, even if the portal callback throws; publication still succeeds", async () => {
  boom = true;
  const p = await s.reports.publish(s.r());
  assert.equal(p.report.stage, "published");
  assert.deepEqual(calls, [{ hospitalId: H, txId: "tx-1", lineNo: 1 }]);
});

test("portalInfo describes the current report; setPortal merges delivery facts that show in the report rows", async () => {
  const info = await s.reports.portalInfo({ hospitalId: H, txId: "tx-1", lineNo: 1 });
  assert.equal(info.reportId, "RPT-R-1001-1-1"); assert.match(info.reportId, /^[A-Za-z0-9._:-]{1,64}$/);
  assert.equal(info.patient.patientRef.length > 0, true); assert.ok(info.file.id); assert.equal(info.portal, null);
  await s.reports.setPortal({ txId: "tx-1", lineNo: 1, patch: { state: "uploaded", uniqueId: "U1", url: "https://h.example.org/U1", emailStatus: "pending" } });
  await s.reports.setPortal({ txId: "tx-1", lineNo: 1, patch: { emailStatus: "sent", emailSentAt: "2026-12-03T08:00:00.000Z" } });
  const head = await s.store.get("lms:report:tx-1:1");
  assert.deepEqual({ u: head.reportPortal.uniqueId, e: head.reportPortal.emailStatus, url: head.reportPortal.url }, { u: "U1", e: "sent", url: "https://h.example.org/U1" });
  const row = (await s.reports.getReport(s.r())).report;
  assert.equal(row.portal.emailStatus, "sent");
  const desk = await s.reports.deskSearch({ hospitalId: H, user: recep, orderNumber: "R-1001" });
  assert.equal(desk[0].portal.url, "https://h.example.org/U1", "reception sees the status and the link");
});

test("reception may only resend for an order it created", async () => {
  const other = { ...recep, _id: "someone-else", name: "Other" };
  await assert.rejects(s.reports.portalInfo({ hospitalId: H, user: other, txId: "tx-1", lineNo: 1 }), (e) => e.code === "LMS_NOT_FOUND" || e.status === 404 || e.status === 403);
  assert.ok((await s.reports.portalInfo({ hospitalId: H, user: recep, txId: "tx-1", lineNo: 1 })).reportId);
});

test("the patient's e-mail travels with the order (copied from the HMS transaction) and reaches the portal; orders without one are unchanged", async () => {
  const { labTx } = require("./helpers");
  await s.orders.syncFromTransaction(labTx({ _id: "tx-mail", orderNumber: "R-2001", patient_email: "Fatima@Example.com", createdAt: new Date(2026, 10, 12, 9, 0, 0).toISOString() }));
  const withMail = await s.store.get("lms:order:tx-mail");
  assert.equal(withMail.patient.email, "Fatima@Example.com".slice(0, 120), "stored as given; the portal lower-cases and validates it");
  const plain = await s.store.get("lms:order:tx-1");
  assert.ok(!("email" in plain.patient), "an order whose patient has no e-mail gets no e-mail key (existing orders and fingerprints are unchanged)");
});