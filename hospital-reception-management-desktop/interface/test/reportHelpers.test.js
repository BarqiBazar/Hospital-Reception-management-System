/**
 * Report screens: the pure logic behind them. Fixtures are fake; no medical values.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DESK_FILTERS, STAGES, WORK_TABS, approvalText, deskAction, nextStep, pdfName, tabOfStage } from "../src/features/lm/utils/reportHelpers.js";

const FULL = { approveReports: true, confirmReports: true };

test("every workflow stage has a plain label and no diagnostic wording", () => {
  for (const k of ["no_result", "awaiting_approval", "approved", "generated", "published", "viewed", "confirmed", "superseded"]) assert.ok(STAGES[k] && STAGES[k].label, k);
  for (const s of Object.values(STAGES)) assert.ok(!/(abnormal|critical|diagnos|disease)/i.test(s.label));
  assert.equal(STAGES.approved.label, "Manual approval completed");
  assert.deepEqual(WORK_TABS.map((t) => [t.label, t.stage]), [["Waiting approval", "awaiting_approval"], ["Approved", "approved_all"]], "the Reports page has exactly two tabs");
  assert.ok(DESK_FILTERS.some((f) => f.value === "pending"));
});

test("the next laboratory step follows the server flags and the technician's permission", () => {
  assert.equal(nextStep({ canApprove: true }, FULL).key, "release");
  assert.equal(nextStep({ canApprove: true }, FULL).label, "Approval done - release");
  assert.equal(nextStep({ canGenerate: true }, FULL).key, "finish", "a report left half-way is finished, not restarted");
  assert.equal(nextStep({ canPublish: true }, FULL).key, "finish");
  assert.equal(nextStep({}, FULL), null);
  for (const row of [{ canApprove: true }, { canGenerate: true }, { canPublish: true }]) assert.equal(nextStep(row, { approveReports: false }), null, "a view-only technician gets no action button");
  assert.equal(nextStep({ canApprove: true }, {}), null);
});

test("reception can open only current reports and confirm only after viewing, and only with the confirm permission", () => {
  assert.deepEqual(deskAction({ canDownload: true, stage: "published" }, FULL), { view: true, confirm: false }, "must open it first");
  assert.deepEqual(deskAction({ canDownload: true, stage: "viewed" }, FULL), { view: true, confirm: true });
  assert.deepEqual(deskAction({ canDownload: true, stage: "viewed" }, { confirmReports: false }), { view: true, confirm: false });
  assert.deepEqual(deskAction({ canDownload: true, stage: "confirmed" }, FULL), { view: true, confirm: false });
  assert.deepEqual(deskAction({ canDownload: false, stage: "superseded" }, FULL), { view: false, confirm: false }, "a replaced report cannot be opened");
});

test("file names are safe and stable", () => {
  assert.equal(pdfName({ orderNumber: "R-1001", lineNo: 2, reportNo: 3 }), "report-R-1001-2-3.pdf");
  assert.equal(pdfName({ orderNumber: "../x y", lineNo: 1 }, 5), "report-x-y".replace("x-y", "xy") + "-1-5.pdf");
  assert.equal(pdfName({ lineNo: 1 }), "report-order-1-1.pdf");
});

test("approval text names who recorded it, without claiming a signature", () => {
  assert.equal(approvalText(null), "");
  assert.equal(approvalText({ by: { name: "Tech One" } }), "Manual approval recorded by Tech One");
  assert.equal(approvalText({ by: {} }), "Manual approval recorded by staff");
  assert.ok(!/signature|signed/i.test(approvalText({ by: { name: "x" } })));
});

test("administrator report filter: every server status has an option and a label; counts group rows by status", async () => {
  const { ADMIN_STATUS_OPTIONS, ADMIN_STATUS_LABEL, countByStatus } = await import("../src/features/lm/utils/reportHelpers.js");
  const server = ["pending", "processing", "pending_approval", "approved", "delivered", "cancelled"];
  assert.deepEqual(ADMIN_STATUS_OPTIONS.filter((o) => o.value).map((o) => o.value), server);
  for (const k of server) assert.ok(ADMIN_STATUS_LABEL[k], `label for ${k}`);
  assert.equal(ADMIN_STATUS_OPTIONS[0].value, "", "the first option is 'All reports'");
  assert.deepEqual(countByStatus([{ status: "approved" }, { status: "approved" }, { status: "pending" }]), { approved: 2, pending: 1 });
  assert.deepEqual(countByStatus(null), {});
});

test("a report is in the first tab only until its approval is recorded; every later stage is in the second", () => {
  assert.equal(tabOfStage("awaiting_approval"), "waiting");
  for (const s of ["approved", "generated", "published", "viewed", "confirmed"]) assert.equal(tabOfStage(s), "approved", s);
});
