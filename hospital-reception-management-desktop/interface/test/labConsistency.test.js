/**
 * Technician-UI consistency: one order status vocabulary (the Samples page's words) and one date format.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { LINE_STATUS, SAMPLE_STATUS, orderStatusInfo } from "../src/features/lm/utils/templateHelpers.js";
import { fmtDateTime } from "../src/features/lm/utils/labFormat.js";
import { fmtTime } from "../src/features/lm/utils/resultHelpers.js";
import { formatTime } from "../src/features/lm/utils/dashboardHelpers.js";

const order = (status, ...lineStatuses) => ({ status, tests: lineStatuses.map((lineStatus, i) => ({ lineNo: i + 1, lineStatus })) });

test("an order with no sample says 'Awaiting sample', never the sample word 'Received'", () => {
  assert.equal(orderStatusInfo(order("received", "awaiting_sample")).label, LINE_STATUS.awaiting_sample.label);
  assert.equal(orderStatusInfo(order("received", "awaiting_sample", "awaiting_sample")).label, "Awaiting sample");
});

test("an order shows the same word as its sample on the Samples page", () => {
  for (const s of ["collected", "received", "processing", "completed"]) assert.equal(orderStatusInfo(order("in_progress", s)).label, SAMPLE_STATUS[s].label);
});

test("several tests: the least advanced one decides; a test without a sample makes it 'Partly sampled'", () => {
  assert.equal(orderStatusInfo(order("in_progress", "processing", "collected")).label, "Collected");
  assert.equal(orderStatusInfo(order("in_progress", "processing", "awaiting_sample")).label, "Partly sampled");
  assert.equal(orderStatusInfo(order("in_progress", "processing", "partial_samples")).label, "Partly sampled");
});

test("cancelled in HMS wins; results-search orders (lines) work too; no lines falls back to the stored status", () => {
  assert.deepEqual(orderStatusInfo(order("cancelled", "processing")), { label: "Cancelled in HMS", severity: "danger" });
  assert.equal(orderStatusInfo({ status: "in_progress", lines: [{ lineStatus: "received" }] }).label, "Received");
  assert.equal(orderStatusInfo({ status: "in_progress", tests: [] }).label, "In progress");
  assert.equal(orderStatusInfo({ status: "received" }).label, "Awaiting sample");
  assert.equal(orderStatusInfo(null).label, "-");
});

test("every date on the laboratory screens uses one format and the same fallbacks", () => {
  const iso = "2026-11-22T04:58:23.000Z";
  assert.equal(fmtTime(iso), fmtDateTime(iso, ""));
  assert.equal(formatTime(iso), fmtDateTime(iso, "never"));
  assert.match(fmtDateTime(iso), /^\d{2} [A-Z][a-z]{2} 2026, \d{2}:\d{2} (am|pm)$/i);
  assert.equal(fmtDateTime(null), "-");
  assert.equal(fmtDateTime("not a date"), "-");
  assert.equal(fmtTime(null), "");
  assert.equal(formatTime(null), "never");
});
